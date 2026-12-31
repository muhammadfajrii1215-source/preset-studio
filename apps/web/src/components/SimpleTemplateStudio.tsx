import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { parseProject, serializeProject, type AmProject } from '@web-motion/am-core';
import {
  createRenderer,
  type AmSceneRenderer,
} from '@web-motion/am-render';
import { loadEffectCatalog } from '../catalogLoader.js';
import { LanguageToggle, useLang } from '../i18n.js';
import type { SharedStudioSession } from '../studioSession.js';
import {
  downloadProjectFromLink,
  fetchAlightLinkPreview,
  formatByteSize,
  getSavedCustomProxyUrl,
  isAlightShareUrl,
  parseProjectLink,
  resolveLinkProxyConfig,
  setSavedCustomProxyUrl,
} from '../import/projectLink.js';
import {
  unpackProjectPayload,
  type ResolvedPackageMedia,
  type UnpackedProjectPackage,
} from '../import/projectPackage.js';
import {
  extractCandidateLinks,
  isSocialVideoUrl,
  resolveBestPresetCandidate,
  type ExtractedLinkCandidate,
} from '../import/smartLinkResolver.js';
import {
  detectProjectMediaSlots,
  projectHasBundledAudio,
  type ProjectMediaSlotsSummary,
} from '../import/photoSlots.js';
import {
  applyLayerPatchesToProject,
  detectTextAndOverlaySlots,
  parseCustomBannedTerms,
  type GroupedTextOrOverlaySlot,
  type LayerPatch,
} from '../import/textAndOverlaySlots.js';
import {
  DEFAULT_CROP_TRANSFORM,
  detectSlotTargetAspect,
  formatAspectRatioLabel,
  measureImageBlobDimensions,
  renderCroppedImageBlob,
  type CropTransform,
} from '../import/imageCropper.js';
import {
  exportProjectToMp4,
  isWebCodecsMp4Supported,
  resolveProjectBaseDimensions,
  type Mp4ExportProgress,
} from '../export/mp4Exporter.js';
import { PhotoCropModal } from './PhotoCropModal.js';
import { PresetGalleryGrid } from './PresetGalleryGrid.js';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CloseIcon,
  CropIcon,
  DownloadIcon,
  HelpCircleIcon,
  LinkIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  StarIcon,
  UploadIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from './StudioIcons.js';
import {
  buildGalleryPresetId,
  deleteGalleryPreset,
  listGalleryPresets,
  toggleGalleryPresetFavorite,
  updateGalleryPresetPreviewVideo,
  upsertGalleryPreset,
  type GalleryPresetRecord,
} from '../storage/presetGalleryDb.js';
import {
  fetchServerCatalog,
  findCatalogPresetBySourceUrl,
  mergeWithCatalogPresets,
  setSavedLikedPresetId,
  toggleServerPresetLike,
} from '../storage/builtInPresets.js';
import { buildStudioHash, parseStudioHash } from '../routing/studioRoute.js';
import '../simple-studio.css';

export interface SimpleTemplateStudioProps {
  initialSession?: SharedStudioSession | null;
  onSwitchToFullEditor?: (session: SharedStudioSession) => void;
}

function detectWebGL2Support(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const probe = document.createElement('canvas');
    return Boolean(probe.getContext('webgl2'));
  } catch {
    return false;
  }
}

type PreviewQuality = 'ultra_lite' | 'lite' | 'normal';

function detectInitialAutoPreviewQuality(): PreviewQuality {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'lite';
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 4;
  const memGb = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 4;
  const isSmallOrTouch =
    window.innerWidth < 768 ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);

  let isSoftwareGpu = false;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const rendererStr = dbg
        ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
        : String(gl.getParameter(gl.RENDERER) || '');
      if (/swiftshader|llvmpipe|software|basic render/i.test(rendererStr)) {
        isSoftwareGpu = true;
      }
    }
  } catch {
    // ignore probe errors
  }

  if (isSoftwareGpu) {
    return 'ultra_lite';
  }
  if (isSmallOrTouch || cores <= 4 || memGb <= 4) {
    return 'lite';
  }
  return 'normal';
}

function getStillPreviewQuality(isSoftwareGpu?: boolean): PreviewQuality {
  return isSoftwareGpu ? 'lite' : 'normal';
}

function stepDownPreviewQuality(q: PreviewQuality): PreviewQuality | null {
  if (q === 'normal') return 'lite';
  if (q === 'lite') return 'ultra_lite';
  return null;
}

function formatUserFriendlyError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const msg = (err.message || '').trim();
  if (!msg) return fallback;
  if (/proxy_required|cors relay proxy|link proxy/i.test(msg)) {
    return 'Link preset memerlukan URL Link Proxy (Cloudflare Worker) saat dijalankan dari hosting statis. Atur URL Proxy di bawah atau upload file .amproj/.xml langsung.';
  }
  if (/webcodecs|videoencoder/i.test(msg)) {
    return 'Browser ini belum mendukung export MP4 WebCodecs. Gunakan Chrome/Edge terbaru atau export WebM fallback.';
  }
  if (/webgl\s*2|webgl2/i.test(msg)) {
    return 'Browser atau perangkat ini tidak mengaktifkan WebGL 2. Pastikan akselerasi perangkat keras (Hardware Acceleration) aktif.';
  }
  if (/cors|failed to fetch|networkerror/i.test(msg)) {
    return 'Gagal mengambil data dari server (diblokir jaringan/CORS). Periksa koneksi, atur URL Link Proxy, atau upload filenya langsung.';
  }
  if (/worker|vite|cloudflare|indexeddb/i.test(msg)) {
    return fallback;
  }
  return msg;
}

function formatTimeSec(ms: number): string {
  const sec = Math.max(0, ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

function computePreviewDimensions(
  project: AmProject,
  quality: PreviewQuality,
): { width: number; height: number } {
  const base = resolveProjectBaseDimensions(project.scene);
  const maxShort = quality === 'ultra_lite' ? 360 : quality === 'lite' ? 540 : 720;
  const shortSide = Math.min(base.width, base.height);
  if (shortSide <= maxShort) {
    return { width: base.width, height: base.height };
  }
  const scale = maxShort / shortSide;
  const w = Math.max(2, Math.round(base.width * scale) & ~1);
  const h = Math.max(2, Math.round(base.height * scale) & ~1);
  return { width: w, height: h };
}

async function createSmallThumbnailDataUrl(blob: Blob, maxDim = 220): Promise<string> {
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(bmp, 0, 0, w, h);
        bmp.close();
        return c.toDataURL('image/jpeg', 0.78);
      }
      bmp.close();
    }
  } catch {
    // Fallback below
  }
  return URL.createObjectURL(blob);
}

export function SimpleTemplateStudio({
  initialSession = null,
  onSwitchToFullEditor,
}: SimpleTemplateStudioProps) {
  const { t } = useLang();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<AmSceneRenderer | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const scrubberRef = useRef<HTMLInputElement | null>(null);
  const timeLabelRef = useRef<HTMLSpanElement | null>(null);

  const currentTimeRef = useRef<number>(0);
  const previewDimsRef = useRef<{ width: number; height: number } | null>(null);
  const playStartWallRef = useRef<number>(0);
  const playStartTimeMsRef = useRef<number>(0);
  const lastFrameRenderWallRef = useRef<number>(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const originalBlobsRef = useRef<Map<string, ResolvedPackageMedia>>(new Map());
  /** Tracks the currently active blob per URI (cropped/replaced/original) for lossless mode handoff */
  const effectiveMediaRef = useRef<Map<string, ResolvedPackageMedia>>(new Map());
  /** Stores the raw uncropped photo blob per slot URI so users can re-crop losslessly anytime */
  const rawUserBlobsRef = useRef<Map<string, { blob: Blob; fileName: string }>>(new Map());
  const createdObjectUrlsRef = useRef<string[]>([]);
  const pendingLoadRef = useRef<{ pkg: UnpackedProjectPackage; sceneIdx: number } | null>(null);
  const activeSourceRef = useRef<{ sourceUrl?: string; sourceName: string; rawBytes?: ArrayBuffer } | null>(null);
  const activeGalleryIdRef = useRef<string | null>(null);
  const consumedSessionRef = useRef<SharedStudioSession | null>(null);

  const webgl2Supported = useMemo(() => detectWebGL2Support(), []);
  const mp4Supported = useMemo(() => isWebCodecsMp4Supported(), []);

  // Input & smart link state
  const [linkText, setLinkText] = useState(initialSession?.linkText ?? '');
  const [manualSelectedUrl, setManualSelectedUrl] = useState<string | null>(null);
  const [resolvedSmartUrl, setResolvedSmartUrl] = useState<string | null>(
    initialSession?.resolvedUrl ?? null,
  );
  const [socialCandidates, setSocialCandidates] = useState<ExtractedLinkCandidate[]>([]);
  const [socialNote, setSocialNote] = useState('');
  const [resolvingLink, setResolvingLink] = useState(false);
  const [showProxyPanel, setShowProxyPanel] = useState(false);
  const [proxyUrlInput, setProxyUrlInput] = useState(() => getSavedCustomProxyUrl());
  const [proxyRevision, setProxyRevision] = useState(0);
  const [loadingProject, setLoadingProject] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Studio state (null = Landing screen, non-null = Studio workspace)
  const [unpackedPkg, setUnpackedPkg] = useState<UnpackedProjectPackage | null>(null);
  const unpackedPkgRef = useRef<UnpackedProjectPackage | null>(null);
  unpackedPkgRef.current = unpackedPkg;
  const activePresetSlugRef = useRef<string | null>(null);
  const handleOpenFromGalleryRef = useRef<((item: GalleryPresetRecord) => Promise<void>) | null>(null);
  const [activeSceneIdx, setActiveSceneIdx] = useState(0);
  const [project, setProject] = useState<AmProject | null>(null);
  const autoQualityRef = useRef<PreviewQuality>(detectInitialAutoPreviewQuality());
  const slowFrameStreakRef = useRef<number>(0);
  const [showTextPanel, setShowTextPanel] = useState(false);
  const [showGuideModal, setShowGuideModal] = useState(false);

  const [slotsSummary, setSlotsSummary] = useState<ProjectMediaSlotsSummary>({
    photoSlots: [],
    bundledMedia: [],
  });
  const [slotTargetAspects, setSlotTargetAspects] = useState<Record<string, number>>({});
  const [slotCrops, setSlotCrops] = useState<Record<string, CropTransform>>({});
  const [croppingSlotUri, setCroppingSlotUri] = useState<string | null>(null);

  const [linkedUris, setLinkedUris] = useState<Set<string>>(new Set());
  const [customSlotUris, setCustomSlotUris] = useState<Set<string>>(new Set());
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState(false);

  // Text & watermark detector state
  const [customBannedInput, setCustomBannedInput] = useState<string>(() => {
    try {
      return window.localStorage.getItem('sts_custom_banned_terms') ?? '';
    } catch {
      return '';
    }
  });
  const [autoHideInstructions, setAutoHideInstructions] = useState(true);

  // Export state (default 720p @ 30fps for fast local WebCodecs export; 1080p/60fps 1-click selectable)
  const [exportRes, setExportRes] = useState<'720' | '1080' | 'source'>('720');
  const [exportFps, setExportFps] = useState<'source' | '60' | '30'>('30');
  const [includeAudio, setIncludeAudio] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<Mp4ExportProgress | null>(null);
  const [exportDoneNote, setExportDoneNote] = useState('');
  const [galleryItems, setGalleryItems] = useState<GalleryPresetRecord[]>([]);
  const [catalogItems, setCatalogItems] = useState<GalleryPresetRecord[]>([]);
  const [catalogPage, setCatalogPage] = useState(1);
  const [catalogHasMore, setCatalogHasMore] = useState(false);
  const [catalogLoadingMore, setCatalogLoadingMore] = useState(false);
  const catalogItemsRef = useRef<GalleryPresetRecord[]>([]);
  catalogItemsRef.current = catalogItems;
  const likeReqSeqRef = useRef<Map<string, number>>(new Map());

  const customBannedTerms = useMemo(
    () => parseCustomBannedTerms(customBannedInput),
    [customBannedInput],
  );

  const photoSlotUris = useMemo(
    () => new Set(slotsSummary.photoSlots.map((s) => s.uri)),
    [slotsSummary.photoSlots],
  );

  const textOverlaySummary = useMemo(
    () =>
      project
        ? detectTextAndOverlaySlots(project, customBannedTerms, {
            photoSlotUris,
            linkedMedia: Array.from(originalBlobsRef.current.values()),
          })
        : {
            flaggedSlots: [],
            designTextSlots: [],
            allSlots: [],
            flaggedGroups: [],
            designTextGroups: [],
            allGroups: [],
          },
    [project, customBannedTerms, photoSlotUris],
  );

  const extractedCandidates = useMemo(
    () => extractCandidateLinks([{ source: 'direct_input', text: linkText }]),
    [linkText],
  );

  const directSelectableCandidates = useMemo<ExtractedLinkCandidate[]>(
    () =>
      extractedCandidates.filter(
        (c) =>
          (c.kind === 'alight_share' || c.kind === 'gdrive_file' || c.kind === 'direct_package') &&
          Boolean(c.normalizedUrl),
      ),
    [extractedCandidates],
  );

  const selectableCandidates = useMemo<ExtractedLinkCandidate[]>(
    () => (directSelectableCandidates.length > 0 ? directSelectableCandidates : socialCandidates),
    [directSelectableCandidates, socialCandidates],
  );

  const socialVideoCandidate = useMemo(
    () =>
      directSelectableCandidates.length === 0
        ? extractedCandidates.find(
            (c) => (c.kind === 'tiktok_video' || c.kind === 'youtube_video') && Boolean(c.normalizedUrl),
          ) ?? null
        : null,
    [directSelectableCandidates, extractedCandidates],
  );

  const socialOnlyDetected = Boolean(socialVideoCandidate);

  const activeTargetUrl = useMemo(() => {
    const raw = manualSelectedUrl ?? resolvedSmartUrl ?? selectableCandidates[0]?.normalizedUrl;
    if (!raw) return null;
    const p = parseProjectLink(raw);
    return p && !isSocialVideoUrl(p) ? p : null;
  }, [manualSelectedUrl, resolvedSmartUrl, selectableCandidates]);

  const revokeAllObjectUrls = useCallback(() => {
    for (const u of createdObjectUrlsRef.current) {
      if (u.startsWith('blob:')) URL.revokeObjectURL(u);
    }
    createdObjectUrlsRef.current = [];
  }, []);

  const updateDomTime = useCallback((ms: number, totalMs: number) => {
    currentTimeRef.current = ms;
    if (scrubberRef.current) {
      scrubberRef.current.value = String(Math.round(ms));
    }
    if (timeLabelRef.current) {
      timeLabelRef.current.textContent = `${formatTimeSec(ms)} / ${formatTimeSec(totalMs)}`;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    const wasPlaying = rafRef.current !== null;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsPlaying(false);
    const renderer = rendererRef.current;
    if (renderer) {
      renderer.syncAudio(currentTimeRef.current, false);
      const proj = renderer.getProject();
      if (wasPlaying && proj) {
        const stillDims = computePreviewDimensions(proj, getStillPreviewQuality(autoQualityRef.current === 'ultra_lite'));
        previewDimsRef.current = stillDims;
        renderer.setViewportSize(stillDims);
        renderer.resize(stillDims.width, stillDims.height);
        renderer.renderFrame(currentTimeRef.current, { width: stillDims.width, height: stillDims.height });
      }
    }
  }, []);

  const disposeRenderer = useCallback(() => {
    stopPlayback();
    if (rendererRef.current) {
      rendererRef.current.dispose();
      rendererRef.current = null;
    }
    revokeAllObjectUrls();
  }, [stopPlayback, revokeAllObjectUrls]);

  const refreshGallery = useCallback(async (overrideCatalog?: GalleryPresetRecord[]) => {
    const items = await listGalleryPresets();
    setGalleryItems(mergeWithCatalogPresets(overrideCatalog ?? catalogItemsRef.current, items));
  }, []);

  const loadMoreCatalog = useCallback(async () => {
    if (catalogLoadingMore || !catalogHasMore) return;
    setCatalogLoadingMore(true);
    try {
      const nextPage = catalogPage + 1;
      const res = await fetchServerCatalog({ page: nextPage, limit: 24 });
      if (res.items.length > 0) {
        const mergedCatalog = [...catalogItemsRef.current];
        const seen = new Set(mergedCatalog.map((c) => c.id));
        for (const item of res.items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            mergedCatalog.push(item);
          }
        }
        catalogItemsRef.current = mergedCatalog;
        setCatalogItems(mergedCatalog);
        setCatalogPage(nextPage);
        setCatalogHasMore(res.hasMore);
        await refreshGallery(mergedCatalog);
      } else {
        setCatalogHasMore(false);
      }
    } finally {
      setCatalogLoadingMore(false);
    }
  }, [catalogHasMore, catalogLoadingMore, catalogPage, refreshGallery]);

  useEffect(() => {
    document.documentElement.classList.add('sts-scroll-mode');
    void refreshGallery();
    const ctrl = new AbortController();
    void fetchServerCatalog({ page: 1, limit: 24 }, { signal: ctrl.signal }).then((res) => {
      if (ctrl.signal.aborted) return;
      catalogItemsRef.current = res.items;
      setCatalogItems(res.items);
      setCatalogPage(1);
      setCatalogHasMore(res.hasMore);
      void refreshGallery(res.items);

      // Deep-link hydration for shareable `#/p/<slug>` URLs
      const initialRoute = parseStudioHash(window.location.hash, window.location.search);
      if (initialRoute.kind === 'preset' && initialRoute.slug && !unpackedPkgRef.current) {
        const match = res.items.find(
          (c) => (c.slug || '').toLowerCase() === initialRoute.slug || c.id === `catalog::${initialRoute.slug}`,
        );
        if (match && handleOpenFromGalleryRef.current) {
          void handleOpenFromGalleryRef.current(match);
        }
      }
    });
    return () => {
      ctrl.abort();
      document.documentElement.classList.remove('sts-scroll-mode');
      disposeRenderer();
    };
  }, [disposeRenderer, refreshGallery]);

  /**
   * CRITICAL PERFORMANCE FIX:
   * Sets BOTH renderer.setViewportSize(dims) and renderer.resize(w, h)
   * AND passes { width, height } to every renderFrame call so the engine
   * never silently snaps back to 1080x1920 during playback!
   */
  const applyPreviewDimsToRenderer = useCallback(
    (renderer: AmSceneRenderer, proj: AmProject, quality: PreviewQuality) => {
      const dims = computePreviewDimensions(proj, quality);
      previewDimsRef.current = dims;
      renderer.setViewportSize(dims);
      renderer.resize(dims.width, dims.height);
      return dims;
    },
    [],
  );

  // Smart link & local TikTok/YouTube caption+comment resolver
  useEffect(() => {
    if (!linkText.trim()) {
      setResolvedSmartUrl(null);
      setSocialCandidates([]);
      setSocialNote('');
      setResolvingLink(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setResolvingLink(true);
      setSocialNote('');
      const candidates = extractCandidateLinks([{ source: 'direct_input', text: linkText }]);
      const hasDirectPreset = candidates.some(
        (c) =>
          (c.kind === 'alight_share' || c.kind === 'gdrive_file' || c.kind === 'direct_package') &&
          Boolean(c.normalizedUrl),
      );
      const socialCand = !hasDirectPreset
        ? candidates.find(
            (c) => (c.kind === 'tiktok_video' || c.kind === 'youtube_video') && Boolean(c.normalizedUrl),
          )
        : undefined;

      if (socialCand?.normalizedUrl) {
        setSocialCandidates([]);
        const proxyCfg = resolveLinkProxyConfig();
        if (!proxyCfg.resolveSocialEndpoint) {
          setResolvingLink(false);
          setShowProxyPanel(true);
          setSocialNote(
            'Untuk auto-detect link dari TikTok/YouTube di hosting statis, isi URL Link Proxy (Cloudflare Worker) di bawah. Atau salin teks komentar kreator lalu tempel di sini.',
          );
          return;
        }
        setSocialNote('Membaca caption & komentar video TikTok/YouTube untuk mencari link preset…');
        void fetch(`${proxyCfg.resolveSocialEndpoint}?url=${encodeURIComponent(socialCand.normalizedUrl)}`)
          .then(async (resp) => {
            if (!resp.ok) throw new Error('Backend proxy tidak merespons');
            return (await resp.json()) as {
              authorHandle?: string;
              commentsBlockedByPlatform?: boolean;
              winner?: { url: string; resolvedUrl: string; kind?: string; source?: string } | null;
              candidates?: Array<{
                url: string;
                kind: 'alight_share' | 'gdrive_file';
                source: string;
                trustScore: number;
                authorHandle?: string;
              }>;
            };
          })
          .then((data) => {
            if (cancelled) return;
            const foundList = Array.isArray(data.candidates) ? data.candidates : [];
            const mapped: ExtractedLinkCandidate[] = foundList.map((item) => ({
              rawToken: item.url,
              normalizedUrl: item.url,
              kind: item.kind,
              source: (item.source as ExtractedLinkCandidate['source']) || 'creator_comment',
              trustScore: item.trustScore ?? 75,
              isCanonicalAlight: item.kind === 'alight_share',
              requiresWarning: false,
              untrusted: false,
              contextLabel:
                item.source === 'creator_pinned_comment'
                  ? 'Komentar Pin Kreator'
                  : item.source === 'creator_comment'
                    ? 'Komentar Kreator'
                    : item.source === 'video_caption'
                      ? 'Caption Video'
                      : item.source === 'creator_bio'
                        ? 'Bio Kreator'
                        : 'Komentar',
              authorHandle: item.authorHandle,
            }));
            setSocialCandidates(mapped);
            const bestUrl = data.winner?.resolvedUrl ?? data.winner?.url ?? mapped[0]?.normalizedUrl ?? null;
            setResolvedSmartUrl(bestUrl);
            if (bestUrl) {
              setSocialNote(
                `Link preset ditemukan otomatis${data.authorHandle ? ` dari ${data.authorHandle}` : ''}! Klik Muat Preset untuk mulai.`,
              );
            } else if (data.commentsBlockedByPlatform) {
              setSocialNote(
                'TikTok membatasi akses komentar otomatis untuk video ini. Salin isi komentar kreator yang ada link presetnya lalu tempel di sini.',
              );
            } else {
              setSocialNote(
                'Tidak ditemukan link Alight Motion atau Google Drive di caption maupun komentar video ini.',
              );
            }
          })
          .catch(() => {
            if (cancelled) return;
            setSocialCandidates([]);
            setResolvedSmartUrl(null);
            setShowProxyPanel(true);
            setSocialNote(
              'Gagal menghubungi pembaca link sosial. Pastikan backend lokal/Cloudflare Worker aktif, atau salin teks komentar kreatornya lalu tempel di sini.',
            );
          })
          .finally(() => {
            if (!cancelled) setResolvingLink(false);
          });
        return;
      }

      setSocialCandidates([]);
      void resolveBestPresetCandidate(candidates, async (rawUrl) => {
        if (!rawUrl) return { ok: false, reason: 'URL kosong' };
        const parsed = parseProjectLink(rawUrl);
        if (!parsed || isSocialVideoUrl(parsed)) {
          return { ok: false, reason: 'Bukan link preset langsung' };
        }
        if (isAlightShareUrl(parsed)) {
          try {
            const info = await fetchAlightLinkPreview(parsed);
            if (!info) return { ok: false, reason: 'Link tidak ditemukan' };
            return { ok: true, preview: info, resolvedUrl: info.resolvedUrl ?? rawUrl };
          } catch (e) {
            return { ok: false, reason: e instanceof Error ? e.message : 'Link gagal dibuka' };
          }
        }
        return { ok: true, resolvedUrl: rawUrl };
      })
        .then((res) => {
          if (cancelled) return;
          setResolvedSmartUrl(res.winner?.resolvedUrl ?? res.winner?.candidate.normalizedUrl ?? null);
        })
        .catch(() => {
          if (!cancelled) setResolvedSmartUrl(null);
        })
        .finally(() => {
          if (!cancelled) setResolvingLink(false);
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [linkText, proxyRevision]);

  const ensureRendererReady = useCallback(async (): Promise<AmSceneRenderer | null> => {
    if (rendererRef.current) return rendererRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const catalog = await loadEffectCatalog();
    const renderer = createRenderer(canvas, {
      onAsyncFrameReady: () => {},
    });
    renderer.setCatalog(catalog);
    rendererRef.current = renderer;
    return renderer;
  }, []);

  const renderAtTime = useCallback(async (ms: number, useStillQuality = true) => {
    const renderer = rendererRef.current;
    if (!renderer || !renderer.getProject()) return;
    const proj = renderer.getProject();
    if (useStillQuality && rafRef.current === null && proj) {
      const stillDims = computePreviewDimensions(
        proj,
        getStillPreviewQuality(autoQualityRef.current === 'ultra_lite'),
      );
      previewDimsRef.current = stillDims;
      renderer.setViewportSize(stillDims);
      renderer.resize(stillDims.width, stillDims.height);
    }
    const dims = previewDimsRef.current;
    await renderer.prepareFrame(ms);
    renderer.renderFrame(ms, dims ? { width: dims.width, height: dims.height } : undefined);
  }, []);

  // Hydrate an unpacked scene into the lazy WebGL2 renderer
  const hydrateScene = useCallback(
    async (pkg: UnpackedProjectPackage, sceneIdx: number, quality: PreviewQuality) => {
      const targetScene = pkg.scenes[sceneIdx];
      if (!targetScene) return;

      stopPlayback();
      const renderer = await ensureRendererReady();
      if (!renderer) {
        pendingLoadRef.current = { pkg, sceneIdx };
        setUnpackedPkg(pkg);
        setActiveSceneIdx(sceneIdx);
        return;
      }

      const parsed = parseProject(targetScene.xml);
      const summary = detectProjectMediaSlots(parsed, targetScene.linkedMedia);

      renderer.setProject(parsed);
      const previewDims = applyPreviewDimsToRenderer(
        renderer,
        parsed,
        getStillPreviewQuality(quality === 'ultra_lite'),
      );

      revokeAllObjectUrls();
      originalBlobsRef.current.clear();
      effectiveMediaRef.current.clear();
      rawUserBlobsRef.current.clear();

      const nextLinked = new Set<string>();
      const nextThumbs: Record<string, string> = {};
      const nextAspects: Record<string, number> = {};
      const photoUriSet = new Set(summary.photoSlots.map((slot) => slot.uri));

      for (const media of targetScene.linkedMedia) {
        originalBlobsRef.current.set(media.uri, media);
        effectiveMediaRef.current.set(media.uri, media);
        try {
          await renderer.linkMediaFile(media.uri, media.blob, media.fileName);
          nextLinked.add(media.uri);
        } catch {
          // Skip unreadable asset
        }
        if (photoUriSet.has(media.uri)) {
          const origDims = await measureImageBlobDimensions(media.blob);
          nextAspects[media.uri] = detectSlotTargetAspect(media.uri, parsed, origDims);
          const thumb = await createSmallThumbnailDataUrl(media.blob, 220);
          if (thumb.startsWith('blob:')) createdObjectUrlsRef.current.push(thumb);
          nextThumbs[media.uri] = thumb;
        }
      }

      // Compute fallback target aspect for any unlinked photo slots (e.g. standalone XML)
      for (const slot of summary.photoSlots) {
        if (!nextAspects[slot.uri]) {
          nextAspects[slot.uri] = detectSlotTargetAspect(slot.uri, parsed, null);
        }
      }

      // Never auto-open Text & Watermark panel — keep Photo Slots front and center
      setShowTextPanel(false);

      setUnpackedPkg(pkg);
      setActiveSceneIdx(sceneIdx);
      setProject(parsed);
      setSlotsSummary(summary);
      setSlotTargetAspects(nextAspects);
      setSlotCrops({});
      setCroppingSlotUri(null);
      setLinkedUris(nextLinked);
      setCustomSlotUris(new Set());
      setThumbUrls(nextThumbs);
      setExportDoneNote('');

      const initialMs = Math.min(1200, Math.max(0, (parsed.scene.totalTime || 0) * 0.1));
      updateDomTime(initialMs, parsed.scene.totalTime || 1000);
      await renderer.prepareFrame(initialMs);
      renderer.renderFrame(initialMs, { width: previewDims.width, height: previewDims.height });

      const srcMeta = activeSourceRef.current ?? { sourceName: pkg.sourceName };
      const matchedBuiltIn = findCatalogPresetBySourceUrl(
        catalogItemsRef.current,
        srcMeta.sourceUrl,
      );
      const presetSlug =
        matchedBuiltIn?.slug ||
        (matchedBuiltIn?.id?.startsWith('catalog::')
          ? matchedBuiltIn.id.slice('catalog::'.length)
          : undefined);
      activePresetSlugRef.current = presetSlug ?? null;
      if (typeof window !== 'undefined') {
        const targetHash = buildStudioHash({ kind: 'preset', slug: presetSlug });
        if (window.location.hash !== targetHash) {
          window.history.pushState({ view: 'preset', slug: presetSlug }, '', targetHash);
        }
      }

      // Auto-save preset + tiny poster + offline package cache to IndexedDB gallery
      // Privacy & quality rule: only save presets with bundled audio (never user renders or silent presets)
      if (projectHasBundledAudio(summary, nextLinked)) {
        try {
          const aspectLabel = formatAspectRatioLabel(
            (parsed.scene.width || 1080) / Math.max(1, parsed.scene.height || 1920),
          );
          const galleryId =
            matchedBuiltIn?.id ??
            buildGalleryPresetId({
              sourceUrl: srcMeta.sourceUrl,
              sourceName: srcMeta.sourceName,
              title: targetScene.title || parsed.scene.title || pkg.sourceName,
              aspectLabel,
            });
          activeGalleryIdRef.current = galleryId;
          const posterDataUrl =
            matchedBuiltIn?.posterDataUrl ?? canvasRef.current?.toDataURL('image/jpeg', 0.72);
          await upsertGalleryPreset({
            id: galleryId,
            title: matchedBuiltIn?.title ?? (targetScene.title || parsed.scene.title || pkg.sourceName),
            sourceUrl: matchedBuiltIn?.sourceUrl ?? srcMeta.sourceUrl,
            sourceName: matchedBuiltIn?.sourceName ?? srcMeta.sourceName,
            aspectLabel: matchedBuiltIn?.aspectLabel ?? aspectLabel,
            photoSlotCount: matchedBuiltIn?.photoSlotCount ?? summary.photoSlots.length,
            durationMs: matchedBuiltIn?.durationMs ?? (parsed.scene.totalTime || 0),
            sceneCount: matchedBuiltIn?.sceneCount ?? pkg.scenes.length,
            lastUsedAt: Date.now(),
            posterDataUrl,
            previewVideoUrl: matchedBuiltIn?.previewVideoUrl,
            creatorHandle: matchedBuiltIn?.creatorHandle,
            tiktokUrl: matchedBuiltIn?.tiktokUrl,
            isBuiltIn: matchedBuiltIn?.isBuiltIn,
            packageBytes: srcMeta.rawBytes,
          });
          void refreshGallery();
        } catch {
          // Non-fatal: gallery storage failure never blocks studio
        }
      }
    },
    [
      applyPreviewDimsToRenderer,
      customBannedTerms,
      ensureRendererReady,
      revokeAllObjectUrls,
      stopPlayback,
      updateDomTime,
    ],
  );

  // Hydrate pending package as soon as canvas mounts
  useEffect(() => {
    if (unpackedPkg && pendingLoadRef.current && canvasRef.current) {
      const { pkg, sceneIdx } = pendingLoadRef.current;
      pendingLoadRef.current = null;
      void hydrateScene(pkg, sceneIdx, autoQualityRef.current);
    }
  }, [unpackedPkg, hydrateScene]);

  // Restore session seamlessly when returning from Technical Editor
  useEffect(() => {
    if (!initialSession || consumedSessionRef.current === initialSession) return;
    consumedSessionRef.current = initialSession;
    if (initialSession.sourceUrl || initialSession.sourceName) {
      activeSourceRef.current = {
        sourceUrl: initialSession.sourceUrl,
        sourceName: initialSession.sourceName || 'preset.xml',
      };
    }
    if (initialSession.pkg && initialSession.pkg.scenes.length > 0) {
      void hydrateScene(
        initialSession.pkg,
        initialSession.activeSceneIdx ?? 0,
        autoQualityRef.current,
      );
    }
  }, [initialSession, hydrateScene]);

  const buildHandoffSession = useCallback((): SharedStudioSession => {
    const resolved =
      activeTargetUrl?.toString() ?? resolvedSmartUrl ?? manualSelectedUrl ?? null;
    if (!unpackedPkg || !project) {
      return {
        linkText,
        resolvedUrl: resolved,
        sourceUrl: activeSourceRef.current?.sourceUrl,
        sourceName: activeSourceRef.current?.sourceName,
      };
    }
    const serializedXml = serializeProject(project);
    const updatedMedia = Array.from(effectiveMediaRef.current.values());
    const scenes = unpackedPkg.scenes.map((sc, idx) =>
      idx === activeSceneIdx
        ? {
            ...sc,
            xml: serializedXml,
            linkedMedia: updatedMedia,
            layerCount: project.layers.length,
            mediaCount: project.media.length,
          }
        : sc,
    );
    return {
      pkg: {
        ...unpackedPkg,
        scenes,
      },
      activeSceneIdx,
      linkText,
      resolvedUrl: resolved,
      sourceUrl: activeSourceRef.current?.sourceUrl,
      sourceName: activeSourceRef.current?.sourceName,
      currentTimeMs: currentTimeRef.current,
    };
  }, [activeSceneIdx, activeTargetUrl, linkText, manualSelectedUrl, project, resolvedSmartUrl, unpackedPkg]);

  // Apply non-destructive text/overlay patches
  const applyPatches = useCallback(
    async (patches: Record<string, LayerPatch>) => {
      const renderer = rendererRef.current;
      if (!project || !renderer || Object.keys(patches).length === 0) return;
      const nextProject = applyLayerPatchesToProject(project, patches);
      if (nextProject === project) return;
      setProject(nextProject);
      renderer.updateProject(nextProject);
      const dims = applyPreviewDimsToRenderer(renderer, nextProject, autoQualityRef.current);
      await renderer.prepareFrame(currentTimeRef.current);
      renderer.renderFrame(currentTimeRef.current, { width: dims.width, height: dims.height });
    },
    [applyPreviewDimsToRenderer, project],
  );

  const handleHideAllFlagged = useCallback(() => {
    const patches: Record<string, LayerPatch> = {};
    for (const slot of textOverlaySummary.flaggedSlots) {
      if (!slot.hidden) patches[slot.pathKey] = { hidden: true };
    }
    void applyPatches(patches);
  }, [textOverlaySummary.flaggedSlots, applyPatches]);

  const handleShowAllDetected = useCallback(() => {
    const patches: Record<string, LayerPatch> = {};
    for (const slot of textOverlaySummary.allSlots) {
      if (slot.hidden) patches[slot.pathKey] = { hidden: false };
    }
    void applyPatches(patches);
  }, [textOverlaySummary.allSlots, applyPatches]);

  // Load from link
  const handleLoadFromLink = async () => {
    if (!activeTargetUrl || loadingProject) return;
    setLoadingProject(true);
    setErrorMessage('');
    setStatusMessage('Mengunduh paket preset…');
    setDownloadProgress(null);
    try {
      const dl = await downloadProjectFromLink(activeTargetUrl, {
        onProgress: (p) => setDownloadProgress({ loaded: p.loaded, total: p.total ?? 0 }),
      });
      activeSourceRef.current = {
        sourceUrl: activeTargetUrl.toString(),
        sourceName: dl.fileName,
        rawBytes: dl.bytes.slice().buffer,
      };
      const pkg = unpackProjectPayload(dl.bytes, dl.fileName);
      if (pkg.scenes.length === 0) {
        throw new Error('Paket tidak berisi proyek Alight Motion yang valid.');
      }
      const idx916 = pkg.scenes.findIndex((s) => s.title.includes('9:16'));
      const chosenIdx = idx916 >= 0 ? idx916 : 0;
      setStatusMessage('');
      await hydrateScene(pkg, chosenIdx, autoQualityRef.current);
    } catch (err) {
      setErrorMessage(
        formatUserFriendlyError(
          err,
          'Gagal membuka preset dari link ini. Periksa kembali link atau coba unggah filenya langsung.',
        ),
      );
      setStatusMessage('');
    } finally {
      setLoadingProject(false);
      setDownloadProgress(null);
    }
  };

  // Load from local file
  const handleUploadFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLoadingProject(true);
    setErrorMessage('');
    setStatusMessage('Membaca file preset…');
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      activeSourceRef.current = {
        sourceName: file.name,
        rawBytes: bytes.slice().buffer,
      };
      const pkg = unpackProjectPayload(bytes, file.name);
      if (pkg.scenes.length === 0) {
        throw new Error('File tidak berisi proyek Alight Motion yang valid.');
      }
      const idx916 = pkg.scenes.findIndex((s) => s.title.includes('9:16'));
      const chosenIdx = idx916 >= 0 ? idx916 : 0;
      setStatusMessage('');
      await hydrateScene(pkg, chosenIdx, autoQualityRef.current);
    } catch (err) {
      setErrorMessage(
        formatUserFriendlyError(err, 'Gagal membaca file preset. Pastikan format file sudah sesuai.'),
      );
      setStatusMessage('');
    } finally {
      setLoadingProject(false);
    }
  };

  // Pure reset back to landing (used by both UI button and browser Back `popstate`)
  const closePresetToLanding = useCallback(() => {
    activePresetSlugRef.current = null;
    disposeRenderer();
    setUnpackedPkg(null);
    setProject(null);
    setSlotsSummary({ photoSlots: [], bundledMedia: [] });
    setSlotTargetAspects({});
    setSlotCrops({});
    setCroppingSlotUri(null);
    setLinkedUris(new Set());
    setCustomSlotUris(new Set());
    setThumbUrls({});
    setExportDoneNote('');
    setErrorMessage('');
    setStatusMessage('');
    void refreshGallery();
  }, [disposeRenderer, refreshGallery]);

  // Back to landing (uses native history.back() when preset was pushed so Forward button stays intact)
  const handleBackToLanding = () => {
    if (typeof window !== 'undefined') {
      if (window.history.state?.view === 'preset') {
        window.history.back();
        return;
      }
      window.history.replaceState(
        { view: 'landing' },
        '',
        window.location.pathname + window.location.search,
      );
    }
    closePresetToLanding();
  };

  // Sync browser Back/Forward arrows with active preset view
  useEffect(() => {
    const onPopState = () => {
      const route = parseStudioHash(window.location.hash, window.location.search);
      if (route.kind === 'landing') {
        if (unpackedPkgRef.current !== null) {
          closePresetToLanding();
        }
        return;
      }
      if (route.kind === 'preset' && route.slug && activePresetSlugRef.current !== route.slug) {
        const match = catalogItemsRef.current.find(
          (c) => (c.slug || '').toLowerCase() === route.slug || c.id === `catalog::${route.slug}`,
        );
        if (match && handleOpenFromGalleryRef.current) {
          void handleOpenFromGalleryRef.current(match);
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [closePresetToLanding]);

  // Open a saved or built-in preset directly from Gallery
  const handleOpenFromGallery = async (item: GalleryPresetRecord) => {
    setErrorMessage('');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    if (item.packageBytes) {
      setLoadingProject(true);
      setStatusMessage(t('Membuka preset…', 'Opening preset…'));
      try {
        const bytes = new Uint8Array(item.packageBytes);
        activeSourceRef.current = {
          sourceUrl: item.sourceUrl,
          sourceName: item.sourceName,
          rawBytes: item.packageBytes,
        };
        const pkg = unpackProjectPayload(bytes, item.sourceName);
        if (pkg.scenes.length === 0) throw new Error('Preset tersimpan tidak dapat dibuka.');
        const matchedIdx = pkg.scenes.findIndex((sc) =>
          item.aspectLabel === '1:1' ? sc.title.includes('1:1') : sc.title.includes('9:16'),
        );
        setStatusMessage('');
        await hydrateScene(pkg, matchedIdx >= 0 ? matchedIdx : 0, autoQualityRef.current);
      } catch (err) {
        setErrorMessage(formatUserFriendlyError(err, 'Gagal membuka preset tersimpan.'));
        setStatusMessage('');
      } finally {
        setLoadingProject(false);
      }
      return;
    }
    if (item.sourceUrl) {
      setLinkText(item.sourceUrl);
      setManualSelectedUrl(item.sourceUrl);
      const parsed = parseProjectLink(item.sourceUrl);
      if (parsed && !isSocialVideoUrl(parsed)) {
        setLoadingProject(true);
        setStatusMessage(
          t(`Mengunduh preset "${item.title}"…`, `Downloading preset "${item.title}"…`),
        );
        setDownloadProgress(null);
        try {
          const dl = await downloadProjectFromLink(parsed, {
            onProgress: (p) => setDownloadProgress({ loaded: p.loaded, total: p.total ?? 0 }),
          });
          activeSourceRef.current = {
            sourceUrl: parsed.toString(),
            sourceName: dl.fileName,
            rawBytes: dl.bytes.slice().buffer,
          };
          const pkg = unpackProjectPayload(dl.bytes, dl.fileName);
          if (pkg.scenes.length === 0) {
            throw new Error('Paket tidak berisi proyek Alight Motion yang valid.');
          }
          const matchedIdx = pkg.scenes.findIndex((sc) =>
            item.aspectLabel === '1:1' ? sc.title.includes('1:1') : sc.title.includes('9:16'),
          );
          setStatusMessage('');
          await hydrateScene(pkg, matchedIdx >= 0 ? matchedIdx : 0, autoQualityRef.current);
        } catch (err) {
          setErrorMessage(formatUserFriendlyError(err, 'Gagal membuka preset dari link.'));
          setStatusMessage('');
        } finally {
          setLoadingProject(false);
          setDownloadProgress(null);
        }
      }
    }
  };
  handleOpenFromGalleryRef.current = handleOpenFromGallery;

  /**
   * Applies crop + max-1080p resize to a photo slot (preventing stretching/"gepeng"
   * and preventing 12MP textures from choking WebGL!) then links to renderer.
   */
  const applyCroppedPhotoToSlot = useCallback(
    async (uri: string, rawBlob: Blob, fileName: string, crop: CropTransform) => {
      const renderer = rendererRef.current;
      if (!renderer || !project) return;
      const targetAspect =
        slotTargetAspects[uri] ?? (project.scene.width || 1080) / Math.max(1, project.scene.height || 1920);
      const cropped = await renderCroppedImageBlob(rawBlob, targetAspect, crop, 1080);
      await renderer.linkMediaFile(uri, cropped.blob, fileName);
      effectiveMediaRef.current.set(uri, {
        uri,
        fileName,
        mimeType: cropped.blob.type || 'image/png',
        blob: cropped.blob,
        entryPath: fileName,
      });
      setLinkedUris((prev) => new Set(prev).add(uri));
      setSlotCrops((prev) => ({ ...prev, [uri]: crop }));

      const thumb = await createSmallThumbnailDataUrl(cropped.blob, 220);
      if (thumb.startsWith('blob:')) createdObjectUrlsRef.current.push(thumb);
      setThumbUrls((prev) => ({ ...prev, [uri]: thumb }));
      await renderAtTime(currentTimeRef.current);
    },
    [project, renderAtTime, slotTargetAspects],
  );

  // Replace photo or bundled video/audio
  const handleReplaceMedia = async (uri: string, file: File, isPhotoSlot: boolean) => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    try {
      if (isPhotoSlot) {
        stopPlayback();
        rawUserBlobsRef.current.set(uri, { blob: file, fileName: file.name });
        setCustomSlotUris((prev) => new Set(prev).add(uri));
        // Auto center-crop to slot's target aspect ratio (anti-gepeng + max 1080p!)
        await applyCroppedPhotoToSlot(uri, file, file.name, DEFAULT_CROP_TRANSFORM);

        if (autoHideInstructions && project) {
          const instrPatches: Record<string, LayerPatch> = {};
          for (const slot of textOverlaySummary.flaggedSlots) {
            if (slot.category === 'instruction' && !slot.hidden) {
              instrPatches[slot.pathKey] = { hidden: true };
            }
          }
          if (Object.keys(instrPatches).length > 0) {
            const nextProject = applyLayerPatchesToProject(project, instrPatches);
            setProject(nextProject);
            renderer.updateProject(nextProject);
            applyPreviewDimsToRenderer(renderer, nextProject, autoQualityRef.current);
            await renderAtTime(currentTimeRef.current);
          }
        }
      } else {
        await renderer.linkMediaFile(uri, file, file.name);
        effectiveMediaRef.current.set(uri, {
          uri,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          blob: file,
          entryPath: file.name,
        });
        setLinkedUris((prev) => new Set(prev).add(uri));
        await renderAtTime(currentTimeRef.current);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mengganti media.');
    }
  };

  // Apply crop from PhotoCropModal
  const handleApplyCropFromModal = async (crop: CropTransform) => {
    const uri = croppingSlotUri;
    setCroppingSlotUri(null);
    if (!uri) return;
    const rawUser = rawUserBlobsRef.current.get(uri);
    const orig = originalBlobsRef.current.get(uri);
    const source = rawUser ?? (orig ? { blob: orig.blob, fileName: orig.fileName } : null);
    if (!source) return;
    try {
      await applyCroppedPhotoToSlot(uri, source.blob, source.fileName, crop);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menerapkan crop foto.');
    }
  };

  // Reset photo slot to original package media
  const handleResetPhotoSlot = async (uri: string) => {
    const renderer = rendererRef.current;
    const orig = originalBlobsRef.current.get(uri);
    if (!renderer || !orig) return;
    rawUserBlobsRef.current.delete(uri);
    await renderer.linkMediaFile(uri, orig.blob, orig.fileName);
    effectiveMediaRef.current.set(uri, orig);
    const thumb = await createSmallThumbnailDataUrl(orig.blob, 220);
    if (thumb.startsWith('blob:')) createdObjectUrlsRef.current.push(thumb);
    setThumbUrls((prev) => ({ ...prev, [uri]: thumb }));
    setSlotCrops((prev) => {
      const next = { ...prev };
      delete next[uri];
      return next;
    });
    setCustomSlotUris((prev) => {
      const next = new Set(prev);
      next.delete(uri);
      return next;
    });
    await renderAtTime(currentTimeRef.current);
  };

  // Zero-React-rerender playback loop with real low-res viewport & adaptive FPS cap
  const togglePlay = () => {
    if (!project || !rendererRef.current) return;
    if (isPlaying) {
      stopPlayback();
      return;
    }
    const totalMs = Math.max(1, project.scene.totalTime || 1000);
    const startAt = currentTimeRef.current >= totalMs - 30 ? 0 : currentTimeRef.current;
    playStartTimeMsRef.current = startAt;
    playStartWallRef.current = performance.now();
    lastFrameRenderWallRef.current = 0;
    applyPreviewDimsToRenderer(rendererRef.current, project, autoQualityRef.current);
    setIsPlaying(true);
    rendererRef.current.setAudioMuted(muted);
    rendererRef.current.syncAudio(startAt, true);

    slowFrameStreakRef.current = 0;

    const tick = (now: number) => {
      const renderer = rendererRef.current;
      if (!renderer || !renderer.getProject()) return;

      const elapsed = now - playStartWallRef.current;
      let nextMs = playStartTimeMsRef.current + elapsed;
      if (nextMs >= totalMs) {
        nextMs = 0;
        playStartTimeMsRef.current = 0;
        playStartWallRef.current = now;
        renderer.syncAudio(0, true);
      }

      updateDomTime(nextMs, totalMs);

      const minFrameIntervalMs = autoQualityRef.current === 'ultra_lite' ? 40 : 33;
      if (now - lastFrameRenderWallRef.current >= minFrameIntervalMs) {
        lastFrameRenderWallRef.current = now;
        const dims = previewDimsRef.current;
        const t0 = performance.now();
        renderer.renderFrame(nextMs, dims ? { width: dims.width, height: dims.height } : undefined);
        const frameCostMs = performance.now() - t0;

        // Auto-adapt preview quality silently if device struggles to keep up
        if (frameCostMs > 55) {
          slowFrameStreakRef.current += 1;
          if (slowFrameStreakRef.current >= 6) {
            slowFrameStreakRef.current = 0;
            const lower = stepDownPreviewQuality(autoQualityRef.current);
            if (lower && project) {
              autoQualityRef.current = lower;
              applyPreviewDimsToRenderer(renderer, project, lower);
            }
          }
        } else {
          slowFrameStreakRef.current = 0;
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const handleScrub = (ms: number) => {
    const totalMs = Math.max(1, project?.scene.totalTime || 1000);
    updateDomTime(ms, totalMs);
    if (isPlaying) {
      playStartTimeMsRef.current = ms;
      playStartWallRef.current = performance.now();
      rendererRef.current?.syncAudio(ms, true);
    }
    void renderAtTime(ms);
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    rendererRef.current?.setAudioMuted(next);
  };

  // Local WebCodecs MP4 export (renders full target resolution, then restores lightweight preview)
  const handleExportMp4 = async () => {
    const renderer = rendererRef.current;
    const canvas = canvasRef.current;
    if (!project || !renderer || !canvas || isExporting) return;

    stopPlayback();
    setIsExporting(true);
    setErrorMessage('');
    setExportDoneNote('');
    const abortCtrl = new AbortController();
    exportAbortRef.current = abortCtrl;

    try {
      const baseDims = resolveProjectBaseDimensions(project.scene);
      let outW = baseDims.width;
      let outH = baseDims.height;
      if (exportRes !== 'source') {
        const targetShort = Number(exportRes);
        const aspect = baseDims.width / Math.max(1, baseDims.height);
        if (baseDims.width <= baseDims.height) {
          outW = targetShort;
          outH = Math.round(targetShort / aspect);
        } else {
          outH = targetShort;
          outW = Math.round(targetShort * aspect);
        }
      }
      outW = Math.max(2, outW % 2 === 0 ? outW : outW + 1);
      outH = Math.max(2, outH % 2 === 0 ? outH : outH + 1);
      const outFps = exportFps === 'source' ? project.scene.fps || 60 : Number(exportFps);

      // Clear preview viewport cap during full-res export
      renderer.setViewportSize(null);

      const safeName = (project.scene.title || 'preset-am')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 48);

      // WebM MediaRecorder fallback when WebCodecs H.264 is unavailable (e.g. Firefox / older Safari)
      if (!isWebCodecsMp4Supported()) {
        if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
          throw new Error(
            'Browser ini belum mendukung WebCodecs MP4 maupun perekaman WebM. Gunakan Chrome atau Edge versi terbaru.',
          );
        }
        const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
        const chosenMime =
          mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) ?? 'video/webm';
        const previewDims = applyPreviewDimsToRenderer(renderer, project, 'normal');
        const stream = canvas.captureStream(outFps);
        const recorder = new MediaRecorder(stream, {
          mimeType: chosenMime,
          videoBitsPerSecond: 6_000_000,
        });
        const chunks: BlobPart[] = [];
        const recordPromise = new Promise<Blob>((resolve, reject) => {
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) chunks.push(ev.data);
          };
          recorder.onerror = () => reject(new Error('Gagal merekam video WebM.'));
          recorder.onstop = () => resolve(new Blob(chunks, { type: chosenMime }));
        });
        const totalDuration = Math.max(100, project.scene.totalTime || 1000);
        const startedAt = performance.now();
        recorder.start(250);
        while (!abortCtrl.signal.aborted) {
          const elapsed = performance.now() - startedAt;
          if (elapsed >= totalDuration) break;
          await renderer.prepareFrame(elapsed);
          renderer.renderFrame(elapsed, { width: previewDims.width, height: previewDims.height });
          const pct = Math.min(99, Math.round((elapsed / totalDuration) * 100));
          setExportProgress({
            phase: 'video',
            frame: Math.round((elapsed / 1000) * outFps),
            totalFrames: Math.max(1, Math.ceil((totalDuration / 1000) * outFps)),
            percent: pct,
            elapsedMs: elapsed,
            etaMs: Math.max(0, totalDuration - elapsed),
            message: 'Merekam WebM…',
          });
          await new Promise((r) => requestAnimationFrame(r));
        }
        recorder.stop();
        stream.getTracks().forEach((t) => t.stop());
        if (abortCtrl.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const webmBlob = await recordPromise;
        const blobUrl = URL.createObjectURL(webmBlob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `${safeName}_${outW}x${outH}.webm`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
        setExportDoneNote(`Video WebM berhasil disimpan! (${formatByteSize(webmBlob.size)})`);
        return;
      }

      const res = await exportProjectToMp4({
        project,
        canvas,
        renderer,
        width: outW,
        height: outH,
        fps: outFps,
        includeAudio,
        tiktokQualityBypass: false,
        signal: abortCtrl.signal,
        onProgress: (p) => setExportProgress(p),
      });

      const blobUrl = URL.createObjectURL(res.blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `${safeName}_${outW}x${outH}.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

      if (activeGalleryIdRef.current) {
        void updateGalleryPresetPreviewVideo(activeGalleryIdRef.current, res.blob).then(() => {
          void refreshGallery();
        });
      }
      setExportDoneNote(`Video berhasil disimpan! (${formatByteSize(res.blob.size)})`);
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setErrorMessage(
          formatUserFriendlyError(
            err,
            'Gagal menyimpan video. Coba pilih kualitas 720p lalu ulangi.',
          ),
        );
      }
    } finally {
      setIsExporting(false);
      setExportProgress(null);
      exportAbortRef.current = null;
      if (renderer && project) {
        const dims = applyPreviewDimsToRenderer(renderer, project, autoQualityRef.current);
        renderer.renderFrame(currentTimeRef.current, { width: dims.width, height: dims.height });
      }
    }
  };

  const totalMs = Math.max(1, project?.scene.totalTime || 1000);
  const exportPct =
    exportProgress && exportProgress.totalFrames > 0
      ? Math.min(100, Math.round((exportProgress.frame / exportProgress.totalFrames) * 100))
      : 0;

  // Resolve source blob for active PhotoCropModal
  const activeCropSlot = croppingSlotUri
    ? slotsSummary.photoSlots.find((s) => s.uri === croppingSlotUri) ?? null
    : null;
  const activeCropSourceBlob = croppingSlotUri
    ? rawUserBlobsRef.current.get(croppingSlotUri)?.blob ??
      originalBlobsRef.current.get(croppingSlotUri)?.blob ??
      null
    : null;

  return (
    <div className="sts-root">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xml,.amproj,.absproj,.zip"
        style={{ display: 'none' }}
        onChange={(e) => void handleUploadFile(e)}
      />

      {/* Top Navigation Bar */}
      <header className="sts-header">
        <div className="sts-brand">
          <div className="sts-brand-badge">
            <img
              src={`${import.meta.env.BASE_URL}logo.png`}
              alt="Preset Studio"
              className="sts-brand-logo"
            />
          </div>
          <div>
            <div className="sts-brand-title">Preset Studio</div>
            <div className="sts-brand-sub">
              {project
                ? project.scene.title
                : t(
                    'Buat video dari preset Alight Motion dengan mudah',
                    'Edit Alight Motion presets easily in your browser',
                  )}
            </div>
          </div>
        </div>

        <div className="sts-header-actions">
          <LanguageToggle variant="simple" />
          <button
            type="button"
            className="sts-btn sts-btn-mint sts-btn-sm"
            onClick={() => setShowGuideModal(true)}
          >
            <HelpCircleIcon size={15} />
            <span>{t('Cara Pakai', 'Guide')}</span>
          </button>
          {unpackedPkg && (
            <button type="button" className="sts-btn sts-btn-sm" onClick={handleBackToLanding}>
              <ArrowLeftIcon size={15} />
              <span>{t('Ganti Preset', 'Change Preset')}</span>
            </button>
          )}
          {onSwitchToFullEditor && (
            <button
              type="button"
              className="sts-btn sts-btn-sm"
              onClick={() => onSwitchToFullEditor(buildHandoffSession())}
              title={
                project
                  ? t(
                      'Buka proyek & media aktif langsung di Editor Teknis',
                      'Open active project & media directly in Pro Editor',
                    )
                  : t(
                      'Pindah ke Editor Teknis (link tetap terbawa)',
                      'Switch to Pro Editor (your link stays connected)',
                    )
              }
            >
              {t('Editor Teknis', 'Pro Editor')}
            </button>
          )}
        </div>
      </header>

      {/* STATE 1: CENTERED COMPACT HERO LANDING */}
      {!unpackedPkg ? (
        <main className="sts-landing">
          <h1 className="sts-hero-title">
            {t('Pake ', 'Use ')}
            <span className="sts-hero-highlight">
              {t('preset viral', 'viral presets')}
            </span>
            <br />
            {t('dengan fotomu sendiri', 'with your own photos')}
          </h1>

          <div className="sts-link-bar">
            <span className="sts-link-bar-icon" aria-hidden="true">
              <LinkIcon size={16} />
            </span>
            <input
              type="text"
              className="sts-link-input"
              placeholder={t(
                'Tempel link TikTok, Alight Motion, atau Drive…',
                'Paste TikTok, Alight Motion, or Drive link…',
              )}
              value={linkText}
              onChange={(e) => {
                setLinkText(e.target.value);
                setManualSelectedUrl(null);
                setErrorMessage('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && activeTargetUrl && !loadingProject && !resolvingLink) {
                  e.preventDefault();
                  void handleLoadFromLink();
                }
              }}
              spellCheck={false}
            />
            <div className="sts-link-bar-actions">
              <button
                type="button"
                className="sts-btn sts-btn-primary sts-btn-sm"
                disabled={!activeTargetUrl || loadingProject || resolvingLink}
                onClick={() => void handleLoadFromLink()}
              >
                {loadingProject
                  ? downloadProgress && downloadProgress.total > 0
                    ? `${Math.round((downloadProgress.loaded / downloadProgress.total) * 100)}%`
                    : downloadProgress && downloadProgress.loaded > 0
                      ? formatByteSize(downloadProgress.loaded)
                      : t('Memuat…', 'Loading…')
                  : resolvingLink
                    ? t('Cek…', 'Checking…')
                    : (
                        <>
                          <span>{t('Muat', 'Load')}</span>
                          <ArrowRightIcon size={14} />
                        </>
                      )}
              </button>

              <button
                type="button"
                className="sts-btn sts-btn-sm"
                disabled={loadingProject}
                title={t('Upload file .amproj / .xml', 'Upload .amproj / .xml file')}
                aria-label={t('Upload file .amproj / .xml', 'Upload .amproj / .xml file')}
                onClick={() => fileInputRef.current?.click()}
              >
                <UploadIcon size={14} />
                <span>{t('Upload', 'Upload')}</span>
              </button>
            </div>
          </div>

          <div className="sts-link-hint">
            TikTok · Alight Motion · Google Drive · File .amproj / .xml
          </div>

          {(selectableCandidates.length > 0 ||
            (socialOnlyDetected && Boolean(socialNote)) ||
            Boolean(statusMessage) ||
            Boolean(errorMessage) ||
            !webgl2Supported ||
            showProxyPanel ||
            resolveLinkProxyConfig().mode === 'none') && (
            <div className="sts-link-extras">
              {selectableCandidates.length > 0 && (
                <div className="sts-candidates">
                  <div style={{ fontSize: 13, fontWeight: 800 }}>
                    Link Terdeteksi &amp; Dibersihkan ({selectableCandidates.length}) — pilih satu:
                  </div>
                  {selectableCandidates.map((cand, idx) => {
                    const url = cand.normalizedUrl!;
                    const isSel = activeTargetUrl?.toString() === url;
                    const isPrimaryShare = cand.kind === 'alight_share' && idx === 0;
                    const kindText =
                      cand.kind === 'alight_share'
                        ? isPrimaryShare
                          ? 'Preset Lengkap (Video + Musik + Foto)'
                          : 'Preset Lengkap'
                        : cand.kind === 'gdrive_file'
                          ? 'Google Drive'
                          : 'File Preset';
                    return (
                      <button
                        key={url}
                        type="button"
                        className={`sts-candidate-btn ${isSel ? 'is-selected' : ''}`}
                        onClick={() => {
                          setManualSelectedUrl(url);
                          setErrorMessage('');
                        }}
                      >
                        <span className="sts-candidate-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          {isPrimaryShare && <StarIcon size={13} filled />}
                          <span>
                            {cand.contextLabel ? `[${cand.contextLabel}] · ` : ''}
                            {kindText}
                          </span>
                        </span>
                        <span className="sts-candidate-url">{url}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {socialOnlyDetected && socialNote && (
                <div className={`sts-alert ${activeTargetUrl ? 'sts-alert-info' : 'sts-alert-warn'}`}>
                  {socialNote}
                </div>
              )}

              {statusMessage && <div className="sts-alert sts-alert-info">{statusMessage}</div>}
              {errorMessage && <div className="sts-alert sts-alert-error">{errorMessage}</div>}

              {!webgl2Supported && (
                <div className="sts-alert sts-alert-error">
                  WebGL 2 tidak aktif di browser ini. Aktifkan Hardware Acceleration atau gunakan Chrome/Edge terbaru untuk preview dan render preset.
                </div>
              )}

              {(showProxyPanel || resolveLinkProxyConfig().mode === 'none') && (
                <div
                  className="sts-alert sts-alert-info"
                  style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                >
                  <div style={{ fontWeight: 800, fontSize: 13 }}>
                    {t(
                      'Pengaturan Link Proxy (Opsional untuk hosting statis)',
                      'Link Proxy Settings (Optional for static hosting)',
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <input
                      type="url"
                      className="sts-input"
                      style={{ flex: 1, minWidth: 200 }}
                      placeholder="https://preset-studio-link-proxy.kamu.workers.dev"
                      value={proxyUrlInput}
                      onChange={(e) => setProxyUrlInput(e.target.value)}
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="sts-btn sts-btn-sm"
                      onClick={() => {
                        const saved = setSavedCustomProxyUrl(proxyUrlInput);
                        setProxyUrlInput(saved);
                        setProxyRevision((r) => r + 1);
                        setStatusMessage(
                          saved
                            ? `URL Proxy disimpan: ${saved}`
                            : 'URL Proxy kustom dihapus.',
                        );
                      }}
                    >
                      {t('Simpan Proxy', 'Save Proxy')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <PresetGalleryGrid
            items={galleryItems}
            hasMore={catalogHasMore}
            loadingMore={catalogLoadingMore}
            onLoadMore={() => void loadMoreCatalog()}
            onOpenPreset={(item) => void handleOpenFromGallery(item)}
            onToggleFavorite={(id) => {
              const target = galleryItems.find((g) => g.id === id);
              if (!target) return;
              const nextLiked = !target.favorite;
              const optimisticCount = Math.max(0, (target.likeCount ?? 0) + (nextLiked ? 1 : -1));
              setSavedLikedPresetId(id, nextLiked);
              setGalleryItems((prev) =>
                prev.map((item) =>
                  item.id === id
                    ? { ...item, favorite: nextLiked, likeCount: optimisticCount }
                    : item,
                ),
              );
              const nextSeq = (likeReqSeqRef.current.get(id) ?? 0) + 1;
              likeReqSeqRef.current.set(id, nextSeq);

              if (target.isBuiltIn) {
                const slug = target.slug || target.id.replace(/^catalog::/, '');
                catalogItemsRef.current = catalogItemsRef.current.map((c) =>
                  c.id === id ? { ...c, favorite: nextLiked, likeCount: optimisticCount } : c,
                );
                setCatalogItems(catalogItemsRef.current);
                void upsertGalleryPreset({
                  ...target,
                  favorite: nextLiked,
                  likeCount: optimisticCount,
                });
                if (slug) {
                  void toggleServerPresetLike(slug, nextLiked).then((res) => {
                    if (!res) return;
                    if (likeReqSeqRef.current.get(id) !== nextSeq) return;
                    catalogItemsRef.current = catalogItemsRef.current.map((c) =>
                      c.id === id ? { ...c, favorite: res.liked, likeCount: res.likeCount } : c,
                    );
                    setCatalogItems(catalogItemsRef.current);
                    setGalleryItems((prev) =>
                      prev.map((item) =>
                        item.id === id
                          ? { ...item, favorite: res.liked, likeCount: res.likeCount }
                          : item,
                      ),
                    );
                  });
                }
              } else {
                void toggleGalleryPresetFavorite(id);
              }
            }}
            onDeletePreset={(id) => {
              void deleteGalleryPreset(id).then(() => refreshGallery());
            }}
            onAttachPreviewVideo={(id, file) => {
              void updateGalleryPresetPreviewVideo(id, file).then(() => refreshGallery());
            }}
          />
        </main>
      ) : (
        /* STATE 2: BALANCED STUDIO WORKSPACE */
        <main className="sts-studio">
          {/* Left Column: Lightweight WebGL2 Preview */}
          <section className="sts-card">
            <div className="sts-card-header">
              <div className="sts-card-title">Preview</div>
              {unpackedPkg.scenes.length > 1 && (
                <div className="sts-pill-group">
                  {unpackedPkg.scenes.map((sc, idx) => {
                    const label = sc.title.includes('9:16')
                      ? '9:16'
                      : sc.title.includes('1:1')
                        ? '1:1'
                        : `Scene ${idx + 1}`;
                    return (
                      <button
                        key={sc.fileName}
                        type="button"
                        className={`sts-pill-tab sts-pill-tab-sm ${idx === activeSceneIdx ? 'is-active' : ''}`}
                        onClick={() => void hydrateScene(unpackedPkg, idx, autoQualityRef.current)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="sts-stage-wrap">
              {webgl2Supported ? (
                <canvas ref={canvasRef} className="sts-stage-canvas" />
              ) : (
                <div
                  className="sts-alert sts-alert-error"
                  style={{ margin: 16, textAlign: 'center' }}
                >
                  WebGL 2 tidak tersedia di browser ini. Aktifkan Hardware Acceleration atau buka di Chrome/Edge terbaru.
                </div>
              )}
            </div>

            <div className="sts-controls">
              <input
                ref={scrubberRef}
                type="range"
                className="sts-scrubber"
                min={0}
                max={totalMs}
                defaultValue={0}
                onChange={(e) => handleScrub(Number(e.target.value))}
              />

              <div className="sts-row" style={{ justifyContent: 'space-between' }}>
                <div className="sts-row">
                  <button
                    type="button"
                    className="sts-btn sts-btn-primary sts-btn-sm"
                    onClick={togglePlay}
                    disabled={!project || isExporting}
                  >
                    {isPlaying ? (
                      <>
                        <PauseIcon size={14} />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <PlayIcon size={14} />
                        <span>Play</span>
                      </>
                    )}
                  </button>
                  <button type="button" className="sts-btn sts-btn-sm" onClick={toggleMute}>
                    {muted ? (
                      <>
                        <VolumeOffIcon size={15} />
                        <span>{t('Senyap', 'Muted')}</span>
                      </>
                    ) : (
                      <>
                        <VolumeOnIcon size={15} />
                        <span>{t('Suara', 'Sound')}</span>
                      </>
                    )}
                  </button>
                </div>
                <span ref={timeLabelRef} className="sts-time">
                  {formatTimeSec(currentTimeRef.current)} / {formatTimeSec(totalMs)}
                </span>
              </div>
            </div>

            <div
              style={{
                fontSize: 11.5,
                fontWeight: 600,
                color: '#4b5563',
                lineHeight: 1.4,
                marginTop: 4,
              }}
            >
              {t(
                'Pratinjau dioptimalkan agar lancar — hasil export MP4 dirender tajam hingga 1080p.',
                'Preview is optimized for smooth playback — MP4 export renders sharp up to 1080p.',
              )}
            </div>
          </section>

          {/* Right Column: Photo Slots FIRST -> Video/Musik -> Text & Watermark (collapsed below) -> Render MP4 */}
          <section className="sts-card">
            <div className="sts-card-header">
              <div className="sts-card-title">
                {t('Slot Foto', 'Photo Slots')} ({slotsSummary.photoSlots.length})
              </div>
            </div>

            {errorMessage && <div className="sts-alert sts-alert-error">{errorMessage}</div>}

            {/* Photo Slots Grid (Always Top & Clean) */}
            {slotsSummary.photoSlots.length === 0 ? (
              <div className="sts-alert sts-alert-info">
                {t(
                  'Preset ini tidak memiliki slot foto yang perlu diganti.',
                  'This preset has no replaceable photo slots.',
                )}
              </div>
            ) : (
              <div className="sts-slots-grid">
                {slotsSummary.photoSlots.map((slot) => {
                  const thumb = thumbUrls[slot.uri];
                  const isCustom = customSlotUris.has(slot.uri);
                  const hasOriginal = originalBlobsRef.current.has(slot.uri);
                  const canCrop =
                    rawUserBlobsRef.current.has(slot.uri) || originalBlobsRef.current.has(slot.uri);
                  const aspectLabel = formatAspectRatioLabel(slotTargetAspects[slot.uri] ?? 1);
                  return (
                    <div key={slot.uri} className="sts-slot-card">
                      <div className="sts-slot-thumb-wrap">
                        {thumb ? (
                          <img src={thumb} alt={slot.label} className="sts-slot-thumb" />
                        ) : (
                          <div className="sts-slot-placeholder">{t('Belum ada foto', 'No photo')}</div>
                        )}
                        <span className="sts-slot-badge">{slot.label}</span>
                        {isCustom && (
                          <span className="sts-slot-badge-custom">
                            {t('Diganti', 'Replaced')}
                          </span>
                        )}
                      </div>
                      <div className="sts-slot-body">
                        <div
                          className="sts-row"
                          style={{ justifyContent: 'space-between', gap: 6 }}
                        >
                          <span className="sts-slot-meta" title={slot.fileName}>
                            {slot.usageCount} layer
                          </span>
                          <span className="sts-ratio-tag">{aspectLabel}</span>
                        </div>
                        <div className="sts-row" style={{ gap: 6 }}>
                          <label
                            className="sts-btn sts-btn-primary sts-btn-sm"
                            style={{ flex: 1 }}
                          >
                            {t('Ganti', 'Replace')}
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: 'none' }}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) void handleReplaceMedia(slot.uri, f, true);
                              }}
                            />
                          </label>
                          {canCrop && (
                            <button
                              type="button"
                              className="sts-btn sts-btn-mint sts-btn-sm"
                              onClick={() => setCroppingSlotUri(slot.uri)}
                            >
                              <CropIcon size={14} />
                              <span>Crop</span>
                            </button>
                          )}
                          {isCustom && hasOriginal && (
                            <button
                              type="button"
                              className="sts-btn sts-btn-sm"
                              title={t('Kembalikan ke foto bawaan', 'Restore original photo')}
                              aria-label={t('Kembalikan ke foto bawaan', 'Restore original photo')}
                              onClick={() => void handleResetPhotoSlot(slot.uri)}
                            >
                              <RotateCcwIcon size={14} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Bundled Video & Audio */}
            {slotsSummary.bundledMedia.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 13.5, fontWeight: 900 }}>
                  {t('Video & Musik Bawaan', 'Bundled Video & Music')} ({slotsSummary.bundledMedia.length})
                </div>
                <div className="sts-bundled-list">
                  {slotsSummary.bundledMedia.map((m) => {
                    const isOk = linkedUris.has(m.uri);
                    return (
                      <div key={m.uri} className="sts-bundled-item">
                        <div
                          style={{
                            minWidth: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <span
                            className={`sts-status-dot ${isOk ? 'sts-status-ok' : 'sts-status-missing'}`}
                          />
                          <strong>{m.kind === 'audio' ? t('Musik', 'Music') : 'Video'}:</strong> {m.fileName}
                        </div>
                        <label className="sts-btn sts-btn-sm">
                          {isOk ? t('Ganti', 'Replace') : t('Pilih', 'Pick')}
                          <input
                            type="file"
                            accept={m.kind === 'audio' ? 'audio/*' : 'video/*'}
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) void handleReplaceMedia(m.uri, f, false);
                            }}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Compact Text & Watermark Detector BELOW Photo Slots (Collapsed by default) */}
            <div className="sts-banned-bar">
              <div className="sts-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <span className="sts-banned-label">
                  {t('Teks & Watermark', 'Text & Watermark')} ({textOverlaySummary.flaggedGroups.length})
                </span>
                <div className="sts-row" style={{ gap: 6 }}>
                  {textOverlaySummary.flaggedGroups.some((g) => !g.hidden) && (
                    <button
                      type="button"
                      className="sts-btn sts-btn-dark sts-btn-sm"
                      onClick={handleHideAllFlagged}
                    >
                      {t('Sembunyikan Semua', 'Hide All')}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`sts-btn sts-btn-sm ${showTextPanel ? 'sts-btn-dark' : ''}`}
                    onClick={() => setShowTextPanel((v) => !v)}
                  >
                    {showTextPanel ? t('Tutup', 'Close') : t('Atur / Buka', 'Manage')}
                  </button>
                </div>
              </div>

              {showTextPanel && (
                <>
                  <input
                    type="text"
                    className="sts-input"
                    placeholder={t(
                      'Kata terlarang tambahan (pisah koma — mis. kannxue, diksz)',
                      'Extra banned words (comma-separated — e.g. kannxue, diksz)',
                    )}
                    value={customBannedInput}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCustomBannedInput(v);
                      try {
                        window.localStorage.setItem('sts_custom_banned_terms', v);
                      } catch {
                        // ignore
                      }
                    }}
                  />

                  <label className="sts-checkbox-row">
                    <input
                      type="checkbox"
                      checked={autoHideInstructions}
                      onChange={(e) => setAutoHideInstructions(e.target.checked)}
                    />
                    <span>
                      {t(
                        'Otomatis sembunyikan teks instruksi saat foto diganti',
                        'Auto-hide instruction text when photos are replaced',
                      )}
                    </span>
                  </label>

                  {textOverlaySummary.flaggedGroups.length > 0 && (
                    <div className="sts-row" style={{ justifyContent: 'flex-end', gap: 6 }}>
                      <button
                        type="button"
                        className="sts-btn sts-btn-sm"
                        onClick={handleShowAllDetected}
                      >
                        {t('Tampilkan Semua', 'Show All')}
                      </button>
                    </div>
                  )}

                  {textOverlaySummary.allGroups.length === 0 ? (
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: '#4b5563' }}>
                      {t(
                        'Tidak ada teks terlarang atau overlay watermark terdeteksi di preset ini.',
                        'No instruction text or watermark overlays detected in this preset.',
                      )}
                    </div>
                  ) : (
                    <div className="sts-text-list">
                      {textOverlaySummary.allGroups.map((group: GroupedTextOrOverlaySlot) => {
                        const badgeLabel =
                          group.category === 'instruction'
                            ? t('Instruksi', 'Instruction')
                            : group.category === 'watermark'
                              ? 'Watermark'
                              : group.category === 'overlay_watermark'
                                ? 'Overlay WM'
                                : t('Teks Desain', 'Design Text');
                        return (
                          <div
                            key={group.groupKey}
                            className={`sts-text-item ${group.hidden ? 'is-hidden' : ''}`}
                          >
                            <div className="sts-text-item-top">
                              <div className="sts-text-item-meta">
                                <span className={`sts-cat-badge sts-cat-${group.category}`}>
                                  {badgeLabel}
                                </span>
                                <span className="sts-text-layer-name" title={group.label}>
                                  {group.label}
                                  {group.layerCount > 1 ? ` (${group.layerCount} layer)` : ''}
                                  {group.nestedInLabel ? ` · ${t('di', 'in')} ${group.nestedInLabel}` : ''}
                                </span>
                              </div>
                              <button
                                type="button"
                                className={`sts-btn sts-btn-sm ${group.hidden ? 'sts-btn-primary' : ''}`}
                                onClick={() => {
                                  const patches: Record<string, LayerPatch> = {};
                                  for (const key of group.pathKeys) {
                                    patches[key] = { hidden: !group.hidden };
                                  }
                                  void applyPatches(patches);
                                }}
                              >
                                {group.hidden ? t('Tampilkan', 'Show') : t('Sembunyikan', 'Hide')}
                              </button>
                            </div>
                            {group.matchedReasons.length > 0 && (
                              <div className="sts-text-reasons">
                                {t('Cocok', 'Matched')}: {group.matchedReasons.join(' · ')}
                              </div>
                            )}
                            {group.kind === 'text' && (
                              <input
                                type="text"
                                className="sts-input"
                                value={group.textContent}
                                disabled={group.hidden}
                                placeholder={t('Kosongkan atau ubah teks…', 'Clear or edit text…')}
                                onChange={(e) => {
                                  const patches: Record<string, LayerPatch> = {};
                                  for (const key of group.pathKeys) {
                                    patches[key] = { textContent: e.target.value };
                                  }
                                  void applyPatches(patches);
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* INTEGRATED RENDER & EXPORT MP4 BOX RIGHT BELOW AUDIO/MEDIA */}
            <div className="sts-export-box">
              <div className="sts-export-row">
                <div style={{ fontSize: 16, fontWeight: 900 }}>
                  {mp4Supported
                    ? t('Render & Simpan MP4', 'Render & Save MP4')
                    : t('Render & Simpan WebM (Cadangan)', 'Render & Save WebM (Fallback)')}
                </div>
                <label className="sts-checkbox-row">
                  <input
                    type="checkbox"
                    checked={includeAudio}
                    disabled={isExporting}
                    onChange={(e) => setIncludeAudio(e.target.checked)}
                  />
                  <span>{t('Musik / Audio', 'Music / Audio')}</span>
                </label>
              </div>

              <div className="sts-export-row">
                <div className="sts-pill-group">
                  {(
                    [
                      ['720', t('720p (Cepat)', '720p (Fast)')],
                      ['1080', '1080p'],
                      ['source', t('Asli', 'Original')],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`sts-pill-tab sts-pill-tab-sm ${exportRes === val ? 'is-active' : ''}`}
                      onClick={() => setExportRes(val)}
                      disabled={isExporting}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="sts-pill-group">
                  {(
                    [
                      ['30', t('30 fps (Cepat)', '30 fps (Fast)')],
                      ['60', '60 fps'],
                      ['source', t('FPS Asli', 'Original FPS')],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`sts-pill-tab sts-pill-tab-sm ${exportFps === val ? 'is-active' : ''}`}
                      onClick={() => setExportFps(val)}
                      disabled={isExporting}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {project && !isExporting && (
                <div style={{ fontSize: 12.5, fontWeight: 700, color: '#4b5563' }}>
                  {t(
                    'Tips: Pilih 720p & 30 fps agar proses penyimpanan video paling cepat.',
                    'Tip: Choose 720p & 30 fps for the fastest video export.',
                  )}
                </div>
              )}

              {isExporting && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="sts-progress-wrap">
                    <div className="sts-progress-fill" style={{ width: `${exportPct}%` }} />
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 800 }}>
                    {t(
                      `Memproses video ${exportPct}% — mohon tunggu dan biarkan halaman tetap terbuka…`,
                      `Processing video ${exportPct}% — please keep this tab open…`,
                    )}
                  </div>
                </div>
              )}

              {exportDoneNote && <div className="sts-alert sts-alert-info">{exportDoneNote}</div>}

              <div className="sts-row">
                <button
                  type="button"
                  className="sts-btn sts-btn-primary sts-btn-lg"
                  style={{ flex: 1 }}
                  disabled={!project || isExporting}
                  onClick={() => void handleExportMp4()}
                >
                  {isExporting ? (
                    mp4Supported
                      ? t('Sedang Memproses MP4…', 'Processing MP4…')
                      : t('Sedang Merekam WebM…', 'Recording WebM…')
                  ) : (
                    <>
                      <DownloadIcon size={17} />
                      <span>
                        {mp4Supported
                          ? t('Render & Simpan MP4', 'Render & Save MP4')
                          : t('Simpan Video (WebM)', 'Save Video (WebM)')}
                      </span>
                    </>
                  )}
                </button>
                {isExporting && (
                  <button
                    type="button"
                    className="sts-btn sts-btn-danger sts-btn-lg"
                    onClick={() => exportAbortRef.current?.abort()}
                  >
                    {t('Batal', 'Cancel')}
                  </button>
                )}
              </div>
            </div>
          </section>
        </main>
      )}

      {/* Interactive Crop Photo Modal */}
      {croppingSlotUri && activeCropSlot && activeCropSourceBlob && (
        <PhotoCropModal
          slotLabel={activeCropSlot.label}
          sourceBlob={activeCropSourceBlob}
          targetAspect={slotTargetAspects[croppingSlotUri] ?? 1}
          initialCrop={slotCrops[croppingSlotUri] ?? DEFAULT_CROP_TRANSFORM}
          onCancel={() => setCroppingSlotUri(null)}
          onApply={(nextCrop) => void handleApplyCropFromModal(nextCrop)}
        />
      )}

      {/* Cara Pakai Modal */}
      {showGuideModal && (
        <div
          className="sts-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Cara Pakai Preset Studio"
          onClick={() => setShowGuideModal(false)}
        >
          <div className="sts-modal-card sts-guide-modal" onClick={(e) => e.stopPropagation()}>
            <div className="sts-card-header">
              <div className="sts-card-title">{t('Cara Pakai Preset Studio', 'How to Use Preset Studio')}</div>
              <button
                type="button"
                className="sts-btn sts-btn-sm"
                aria-label={t('Tutup panduan', 'Close guide')}
                onClick={() => setShowGuideModal(false)}
              >
                <CloseIcon size={15} />
              </button>
            </div>

            <ol className="sts-guide-steps">
              <li className="sts-guide-step">
                <span className="sts-guide-num">1</span>
                <div>
                  <div className="sts-guide-step-title">
                    {t('Pilih dari Galeri, Tempel Link, atau Upload File', 'Pick from Gallery, Paste a Link, or Upload')}
                  </div>
                  <div className="sts-guide-step-desc">
                    {t(
                      'Langsung pilih preset siap pakai di Galeri Preset di bawah, tempel link video TikTok / Alight Motion / Google Drive, atau klik Upload File.',
                      'Pick a ready-to-use preset from the Preset Gallery below, paste a TikTok / Alight Motion / Google Drive link, or click Upload File.',
                    )}
                  </div>
                </div>
              </li>
              <li className="sts-guide-step">
                <span className="sts-guide-num">2</span>
                <div>
                  <div className="sts-guide-step-title">
                    {t('Ganti Foto & Atur Crop', 'Replace Photos & Adjust Crop')}
                  </div>
                  <div className="sts-guide-step-desc">
                    {t(
                      'Klik Ganti pada tiap slot foto untuk memasukkan fotomu. Kalau posisi wajah kurang pas, klik Crop lalu geser dan zoom sesuka hati.',
                      'Click Replace on each photo slot to add your photo. If framing looks off, click Crop to drag and zoom freely.',
                    )}
                  </div>
                </div>
              </li>
              <li className="sts-guide-step">
                <span className="sts-guide-num">3</span>
                <div>
                  <div className="sts-guide-step-title">
                    {t('Hapus Teks atau Watermark Bawaan', 'Hide Default Text or Watermarks')}
                  </div>
                  <div className="sts-guide-step-desc">
                    {t(
                      'Jika preset punya tulisan bawaan atau watermark kreator, klik tombol Teks & WM di kanan atas untuk menyembunyikan atau mengubahnya.',
                      'If a preset includes instructions or creator watermarks, click Text & WM at the top-right to hide or edit them.',
                    )}
                  </div>
                </div>
              </li>
              <li className="sts-guide-step">
                <span className="sts-guide-num">4</span>
                <div>
                  <div className="sts-guide-step-title">
                    {t('Render & Simpan MP4 Tanpa Watermark', 'Render & Save MP4 Without Watermark')}
                  </div>
                  <div className="sts-guide-step-desc">
                    {t(
                      'Pilih kualitas video (720p & 30 fps paling cepat), lalu klik Render & Simpan MP4. Video otomatis terunduh ke perangkatmu.',
                      'Choose video quality (720p & 30 fps is fastest), then click Render & Save MP4. Your video downloads straight to your device.',
                    )}
                  </div>
                </div>
              </li>
            </ol>

            <button
              type="button"
              className="sts-btn sts-btn-primary sts-btn-lg"
              onClick={() => setShowGuideModal(false)}
            >
              {t('Mengerti, Mulai Sekarang', 'Got It, Let’s Start')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
