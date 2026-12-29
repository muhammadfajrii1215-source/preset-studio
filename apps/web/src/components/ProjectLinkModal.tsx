import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  downloadProjectFromLink,
  extractProjectLinkFromText,
  fetchAlightLinkPreview,
  formatByteSize,
  getSavedCustomProxyUrl,
  isAlightShareUrl,
  parseProjectLink,
  ProjectLinkError,
  resolveLinkProxyConfig,
  setSavedCustomProxyUrl,
  type AlightLinkPreview,
} from '../import/projectLink.js';
import {
  unpackProjectPayload,
  type UnpackedProjectPackage,
} from '../import/projectPackage.js';
import { scanQrLinksFromImage } from '../import/qrScanner.js';
import {
  extractCandidateLinks,
  isSocialVideoUrl,
  resolveBestPresetCandidate,
  SOURCE_LABELS_ID,
  type CandidateSourceKind,
  type ExtractedLinkCandidate,
} from '../import/smartLinkResolver.js';
import {
  CheckIcon,
  CloseIcon,
  FolderXmlIcon,
  LinkIcon,
  QrCodeIcon,
  SettingsIcon,
} from './AeIcons.js';

export interface ProjectLinkModalProps {
  open: boolean;
  mode?: 'open' | 'import';
  initialUrl?: string;
  autoStart?: boolean;
  onClose: () => void;
  onImportPackage: (pkg: UnpackedProjectPackage, sceneIndex?: number) => Promise<void>;
}

type ModalStage = 'input' | 'downloading' | 'unpacking' | 'choose-scene';

export function ProjectLinkModal({
  open,
  mode = 'open',
  initialUrl = '',
  autoStart = false,
  onClose,
  onImportPackage,
}: ProjectLinkModalProps) {
  const [linkText, setLinkText] = useState(initialUrl);
  const [stage, setStage] = useState<ModalStage>('input');
  const [errorText, setErrorText] = useState('');
  const [statusNote, setStatusNote] = useState('');

  const [preview, setPreview] = useState<AlightLinkPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [downloadLoaded, setDownloadLoaded] = useState(0);
  const [downloadTotal, setDownloadTotal] = useState(-1);

  const [qrScanning, setQrScanning] = useState(false);
  const [qrCandidates, setQrCandidates] = useState<string[]>([]);
  const [isDraggingQr, setIsDraggingQr] = useState(false);

  const [multiScenePkg, setMultiScenePkg] = useState<UnpackedProjectPackage | null>(null);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState(0);

  const [showProxySettings, setShowProxySettings] = useState(false);
  const [proxyInput, setProxyInput] = useState(() => getSavedCustomProxyUrl());
  const [proxyRevision, setProxyRevision] = useState(0);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const qrInputRef = useRef<HTMLInputElement | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const dragDepthRef = useRef(0);
  const autoStartFiredRef = useRef(false);

  const proxyConfig = useMemo(() => {
    void proxyRevision;
    return resolveLinkProxyConfig();
  }, [proxyRevision]);

  const [resolvedSmartUrl, setResolvedSmartUrl] = useState<string | null>(null);
  const [manualSelectedUrl, setManualSelectedUrl] = useState<string | null>(null);
  const [smartResolving, setSmartResolving] = useState(false);

  const extractedCandidates = useMemo(
    () => extractCandidateLinks([{ source: 'direct_input', text: linkText }]),
    [linkText],
  );
  const selectableCandidates = useMemo<ExtractedLinkCandidate[]>(
    () =>
      extractedCandidates.filter(
        (c) =>
          (c.kind === 'alight_share' || c.kind === 'gdrive_file' || c.kind === 'direct_package') &&
          Boolean(c.normalizedUrl),
      ),
    [extractedCandidates],
  );
  const socialOnlyDetected = useMemo(
    () =>
      selectableCandidates.length === 0 &&
      extractedCandidates.some((c) => c.kind === 'tiktok_video' || c.kind === 'youtube_video'),
    [extractedCandidates, selectableCandidates],
  );

  const directParsedUrl = useMemo(() => {
    const p = parseProjectLink(linkText);
    if (!p || isSocialVideoUrl(p)) return null;
    return p;
  }, [linkText]);

  const fallbackCandidateUrl = useMemo(() => {
    const firstValid = selectableCandidates[0];
    return firstValid?.normalizedUrl ? parseProjectLink(firstValid.normalizedUrl) : null;
  }, [selectableCandidates]);

  const parsedUrl = useMemo(() => {
    const chosen = manualSelectedUrl ?? resolvedSmartUrl;
    if (chosen) {
      const p = parseProjectLink(chosen);
      if (p && !isSocialVideoUrl(p)) return p;
    }
    return directParsedUrl ?? fallbackCandidateUrl;
  }, [manualSelectedUrl, resolvedSmartUrl, directParsedUrl, fallbackCandidateUrl]);
  const isAlight = Boolean(parsedUrl && isAlightShareUrl(parsedUrl));

  // Reset state whenever modal opens or initialUrl changes
  useEffect(() => {
    if (!open) {
      downloadAbortRef.current?.abort();
      downloadAbortRef.current = null;
      return;
    }
    setStage('input');
    setErrorText('');
    setStatusNote('');
    setResolvedSmartUrl(null);
    setManualSelectedUrl(null);
    setSmartResolving(false);
    setQrCandidates([]);
    setMultiScenePkg(null);
    setSelectedSceneIdx(0);
    setDownloadLoaded(0);
    setDownloadTotal(-1);
    setProxyInput(getSavedCustomProxyUrl());
    setProxyRevision((r) => r + 1);
    if (initialUrl) {
      setLinkText(initialUrl);
    }
    autoStartFiredRef.current = false;
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(focusTimer);
  }, [open, initialUrl]);

  // Escape key closes modal (when not mid-unpack)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage !== 'unpacking') {
        downloadAbortRef.current?.abort();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, stage, onClose]);

  // Debounced smart resolution & live preview (messy comments, multi-links, TikTok/YouTube)
  useEffect(() => {
    if (!open || !linkText.trim()) {
      setPreview(null);
      setPreviewLoading(false);
      setResolvedSmartUrl(null);
      setSmartResolving(false);
      return;
    }

    const controller = new AbortController();
    setPreview(null);
    setResolvedSmartUrl(null);

    const presetCandidates = extractedCandidates.filter(
      (c) => c.kind === 'alight_share' || c.kind === 'gdrive_file' || c.kind === 'direct_package',
    );
    const socialCandidates = extractedCandidates.filter(
      (c) => c.kind === 'tiktok_video' || c.kind === 'youtube_video',
    );

    if (presetCandidates.length === 0 && socialCandidates.length === 0) {
      setPreviewLoading(false);
      setSmartResolving(false);
      return;
    }

    setPreviewLoading(true);
    setSmartResolving(true);

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          if (presetCandidates.length > 0) {
            const report = await resolveBestPresetCandidate(
              extractedCandidates,
              async (url, cand) => {
                if (cand.kind === 'direct_package' || cand.kind === 'gdrive_file') {
                  return { ok: true, resolvedUrl: url };
                }
                const targetUrl = parseProjectLink(url);
                if (!targetUrl) return { ok: false, reason: 'URL tidak valid.' };
                if (!proxyConfig.previewEndpoint) {
                  return { ok: true, resolvedUrl: targetUrl.toString() };
                }
                try {
                  const card = await fetchAlightLinkPreview(targetUrl, controller.signal);
                  if (!card) {
                    return { ok: false, reason: 'Metadata preset Alight Motion tidak ditemukan.' };
                  }
                  return {
                    ok: true,
                    preview: card,
                    resolvedUrl: card.resolvedUrl || targetUrl.toString(),
                  };
                } catch (err) {
                  return {
                    ok: false,
                    reason: err instanceof Error ? err.message : 'Link AM tidak tersedia.',
                  };
                }
              },
            );
            if (controller.signal.aborted) return;
            if (report.winner?.resolvedUrl) {
              setResolvedSmartUrl(report.winner.resolvedUrl);
              setPreview(report.winner.preview ?? null);
              if (
                report.audit.some((a) => a.status === 'failed' || a.status === 'rejected') ||
                linkText.trim() !== report.winner.resolvedUrl
              ) {
                setStatusNote(report.summary);
              }
            } else {
              setErrorText(report.summary);
            }
          } else if (socialCandidates.length > 0) {
            const socialUrl = socialCandidates[0]!.normalizedUrl!;
            if (!proxyConfig.resolveSocialEndpoint) {
              if (!controller.signal.aborted) {
                setShowProxySettings(true);
                setStatusNote(
                  'Link TikTok/YouTube terdeteksi. Atur URL Link Proxy (Cloudflare Worker) di bawah untuk ekstraksi otomatis, atau tempel langsung teks komentar kreator apa adanya.',
                );
              }
              return;
            }
            const resp = await fetch(
              `${proxyConfig.resolveSocialEndpoint}?url=${encodeURIComponent(socialUrl)}`,
              { signal: controller.signal },
            );
            const data = (await resp.json()) as {
              error?: string;
              commentsBlockedByPlatform?: boolean;
              winner?: {
                resolvedUrl: string;
                source: CandidateSourceKind;
                preview?: AlightLinkPreview | null;
              } | null;
              audit?: Array<{ status: string }>;
            };
            if (controller.signal.aborted) return;
            if (!resp.ok) {
              setErrorText(data.error ?? 'Gagal memeriksa link video sosial.');
              return;
            }
            if (data.winner?.resolvedUrl) {
              setResolvedSmartUrl(data.winner.resolvedUrl);
              setPreview(data.winner.preview ?? null);
              const label = SOURCE_LABELS_ID[data.winner.source] ?? data.winner.source;
              const failed = (data.audit ?? []).filter((a) => a.status === 'failed').length;
              setStatusNote(
                failed > 0
                  ? `Link AM valid ditemukan dari ${label} (${failed} link rusak/mati dilewati).`
                  : `Link AM valid ditemukan dari ${label}.`,
              );
            } else if (data.commentsBlockedByPlatform) {
              setStatusNote(
                'Caption & bio video sudah dicek (belum ada link AM) dan komentar TikTok dibatasi tanpa login. Salin saja komentar kreator apa adanya lalu tempel di sini — teks admin & link palsu akan disaring otomatis.',
              );
            } else {
              setErrorText('Tidak ditemukan link Alight Motion valid di caption, bio, atau komentar kreator.');
            }
          }
        } finally {
          if (!controller.signal.aborted) {
            setPreviewLoading(false);
            setSmartResolving(false);
          }
        }
      })();
    }, 350);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, linkText, extractedCandidates, proxyConfig.previewEndpoint, proxyConfig.resolveSocialEndpoint]);

  const handleScanQrBlobs = useCallback(async (blobs: Blob[]) => {
    if (blobs.length === 0) return;
    setQrScanning(true);
    setErrorText('');
    setStatusNote('');
    try {
      const foundAll: string[] = [];
      const seen = new Set<string>();
      for (const blob of blobs) {
        const links = await scanQrLinksFromImage(blob);
        for (const link of links) {
          if (!seen.has(link)) {
            seen.add(link);
            foundAll.push(link);
          }
        }
      }

      if (foundAll.length === 0) {
        setErrorText('No Alight Motion or project link QR code was detected in that image.');
        return;
      }

      if (foundAll.length === 1) {
        setLinkText(foundAll[0]!);
        setQrCandidates([]);
        setStatusNote('QR code scanned successfully.');
      } else {
        setQrCandidates(foundAll);
        setLinkText(foundAll[0]!);
        setStatusNote(`Found ${foundAll.length} links in QR image(s). Choose one below to import.`);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to scan QR image.');
    } finally {
      setQrScanning(false);
    }
  }, []);

  const handlePasteButton = useCallback(async () => {
    setErrorText('');
    setStatusNote('');
    try {
      if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
        try {
          const items = await navigator.clipboard.read();
          const imageBlobs: Blob[] = [];
          for (const item of items) {
            const imgType = item.types.find((t) => t.startsWith('image/'));
            if (imgType) {
              imageBlobs.push(await item.getType(imgType));
            }
          }
          if (imageBlobs.length > 0) {
            await handleScanQrBlobs(imageBlobs);
            return;
          }
        } catch {
          // Clipboard image permission may not be granted; fall back to readText
        }
      }

      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        setErrorText('Clipboard is empty.');
        return;
      }
      const extracted = extractProjectLinkFromText(clipText) ?? clipText.trim();
      setLinkText(extracted);
      setQrCandidates([]);
    } catch {
      setErrorText('Browser blocked clipboard access. Paste directly into the input with Ctrl+V.');
    }
  }, [handleScanQrBlobs]);

  const handleInputPaste = useCallback(
    (e: ClipboardEvent<HTMLDivElement>) => {
      const items = Array.from(e.clipboardData?.items ?? []);
      const imageItem = items.find((item) => item.type.startsWith('image/'));
      if (imageItem) {
        const file = imageItem.getAsFile();
        if (file) {
          e.preventDefault();
          void handleScanQrBlobs([file]);
          return;
        }
      }
      // If pasting multi-line caption text containing an Alight link into input
      if (e.target === inputRef.current) {
        const pasted = e.clipboardData?.getData('text/plain') ?? '';
        if (pasted.includes('\n') || pasted.includes(' ')) {
          const extracted = extractProjectLinkFromText(pasted);
          if (extracted) {
            e.preventDefault();
            setLinkText(extracted);
            setErrorText('');
            setQrCandidates([]);
          }
        }
      }
    },
    [handleScanQrBlobs],
  );

  const handleQrFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length > 0) {
      void handleScanQrBlobs(files);
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDraggingQr(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingQr(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingQr(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (images.length > 0) {
      void handleScanQrBlobs(images);
      return;
    }
    const droppedUrl = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (droppedUrl) {
      const extracted = extractProjectLinkFromText(droppedUrl) ?? droppedUrl.trim();
      setLinkText(extracted);
      setErrorText('');
    }
  };

  const handleSaveProxy = (e: FormEvent) => {
    e.preventDefault();
    const saved = setSavedCustomProxyUrl(proxyInput);
    setProxyInput(saved);
    setProxyRevision((r) => r + 1);
    setStatusNote(
      saved
        ? `Custom link proxy saved: ${saved}`
        : 'Custom link proxy cleared (using built-in default).',
    );
    setErrorText('');
  };

  const runImportFromUrl = useCallback(
    async (targetUrl: URL) => {
      setErrorText('');
      setStatusNote('');
      setStage('downloading');
      setDownloadLoaded(0);
      setDownloadTotal(-1);

      const controller = new AbortController();
      downloadAbortRef.current = controller;

      try {
        const downloaded = await downloadProjectFromLink(targetUrl, {
          signal: controller.signal,
          onProgress: ({ loaded, total }) => {
            setDownloadLoaded(loaded);
            setDownloadTotal(total);
          },
        });
        downloadAbortRef.current = null;

        if (controller.signal.aborted) return;
        setStage('unpacking');

        // Yield a paint frame so the "Unpacking..." UI renders before synchronous ZIP extraction
        await new Promise((resolve) => window.setTimeout(resolve, 20));

        const sourceTitle = preview?.title
          ? `${preview.title}.amproj`
          : downloaded.fileName;
        const unpacked = unpackProjectPayload(downloaded.bytes, sourceTitle);

        // If package contains multiple scenes, let user choose which scene to open
        if (unpacked.scenes.length > 1) {
          setMultiScenePkg(unpacked);
          setSelectedSceneIdx(0);
          setStage('choose-scene');
          return;
        }

        await onImportPackage(unpacked, 0);
        onClose();
      } catch (err) {
        if (err instanceof ProjectLinkError && err.code === 'ABORTED') {
          setStage('input');
          return;
        }
        if (err instanceof ProjectLinkError && (err.code === 'PROXY_REQUIRED' || err.code === 'CORS_BLOCKED')) {
          setShowProxySettings(true);
        }
        setErrorText(err instanceof Error ? err.message : String(err));
        setStage('input');
      } finally {
        downloadAbortRef.current = null;
      }
    },
    [onClose, onImportPackage, preview?.title],
  );

  // Auto-start download when handed off directly from Simple mode with a resolved URL
  useEffect(() => {
    if (!open || !autoStart || autoStartFiredRef.current || stage !== 'input' || !parsedUrl) {
      return;
    }
    autoStartFiredRef.current = true;
    const t = window.setTimeout(() => {
      void runImportFromUrl(parsedUrl);
    }, 80);
    return () => window.clearTimeout(t);
  }, [open, autoStart, stage, parsedUrl, runImportFromUrl]);

  const handleStartImport = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!parsedUrl) {
      setErrorText('Enter a valid Alight Motion share link or direct HTTPS .xml / .amproj / .zip URL.');
      return;
    }
    await runImportFromUrl(parsedUrl);
  };

  const handleOpenChosenScene = async () => {
    if (!multiScenePkg) return;
    setStage('unpacking');
    try {
      await onImportPackage(multiScenePkg, selectedSceneIdx);
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
      setStage('choose-scene');
    }
  };

  if (!open) return null;

  const progressFraction =
    downloadTotal > 0 ? Math.min(1, Math.max(0, downloadLoaded / downloadTotal)) : null;

  return (
    <div
      className="wm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Open Project from Link or QR Code"
      onClick={() => {
        if (stage !== 'unpacking') {
          downloadAbortRef.current?.abort();
          onClose();
        }
      }}
      onPaste={handleInputPaste}
    >
      <div
        className={`wm-modal ae-link-modal ${isDraggingQr ? 'is-dragging-qr' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input
          ref={qrInputRef}
          type="file"
          multiple
          accept="image/*"
          className="wm-hidden-input"
          onChange={handleQrFileChange}
        />

        <div className="wm-modal-header">
          <div className="wm-modal-title-group">
            <h3>
              {mode === 'import'
                ? 'Import Project from Link or QR into Workspace'
                : 'Open Project from Link or QR'}
            </h3>
            <span className="wm-modal-sub">
              {mode === 'import'
                ? 'Adds the project as a Pre-comp & shares its media assets in your current Project bin'
                : 'Alight Motion share links (alightcreative.com, alight.link) · Direct .xml / .amproj / .zip URLs'}
            </span>
          </div>
          <button
            type="button"
            className="wm-icon-btn"
            aria-label="Close Open from Link dialog"
            disabled={stage === 'unpacking'}
            onClick={() => {
              downloadAbortRef.current?.abort();
              onClose();
            }}
          >
            <CloseIcon size={13} />
          </button>
        </div>

        <div className="wm-modal-body ae-link-modal-body">
          {stage === 'input' && (
            <>
              <form className="ae-link-form" onSubmit={(e) => void handleStartImport(e)}>
                <label className="ae-link-label" htmlFor="overshoot-project-link-input">
                  Project Link
                </label>
                <div className="ae-link-input-row">
                  <textarea
                    id="overshoot-project-link-input"
                    ref={inputRef}
                    rows={3}
                    className="wm-input ae-link-input"
                    style={{ resize: 'vertical', minHeight: 58, lineHeight: 1.4, paddingTop: 8, paddingBottom: 8 }}
                    placeholder="Tempel link AM, link TikTok/YouTube, atau salinan komentar kreator apa adanya (boleh campur teks admin & banyak link)…"
                    value={linkText}
                    onChange={(e) => {
                      setLinkText(e.target.value);
                      setManualSelectedUrl(null);
                      setErrorText('');
                      setStatusNote('');
                    }}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="wm-btn wm-btn-ghost"
                    onClick={() => void handlePasteButton()}
                    title="Paste link or QR code screenshot from clipboard"
                  >
                    Paste
                  </button>
                  <button
                    type="button"
                    className="wm-btn wm-btn-ghost"
                    disabled={qrScanning}
                    onClick={() => qrInputRef.current?.click()}
                    title="Scan QR code from an image file"
                  >
                    <QrCodeIcon size={13} />
                    {qrScanning ? 'Scanning…' : 'Scan QR'}
                  </button>
                </div>

                <div className="ae-link-hint-row">
                  <span>
                    Drop or Ctrl+V a QR code image anywhere here to extract links automatically.
                  </span>
                  <button
                    type="button"
                    className="ae-link-proxy-toggle"
                    onClick={() => setShowProxySettings((v) => !v)}
                  >
                    <SettingsIcon size={12} />
                    <span>
                      Proxy: {proxyConfig.mode === 'vite-dev' ? 'Local Dev' : proxyConfig.mode === 'none' ? 'Not Configured' : 'Custom'}
                    </span>
                  </button>
                </div>

                {/* Cleaned & Split Candidate Link Picker */}
                {selectableCandidates.length > 0 && (
                  <div className="ae-link-qr-list">
                    <div className="ae-link-qr-list-title">
                      Link Terdeteksi &amp; Dibersihkan ({selectableCandidates.length}) — Pilih salah satu:
                    </div>
                    {selectableCandidates.map((cand, idx) => {
                      const url = cand.normalizedUrl!;
                      const active = parsedUrl?.toString() === url;
                      const kindBadge =
                        cand.kind === 'alight_share'
                          ? idx === 0
                            ? '★ AM Paket Lengkap (Rekomendasi)'
                            : 'AM Paket Lengkap'
                          : cand.kind === 'gdrive_file'
                            ? 'Google Drive (XML/File)'
                            : 'File Paket Langsung';
                      return (
                        <button
                          key={url}
                          type="button"
                          className={`ae-link-qr-option ${active ? 'is-selected' : ''}`}
                          onClick={() => {
                            setManualSelectedUrl(url);
                            setErrorText('');
                          }}
                        >
                          <span className="ae-link-qr-check">
                            {active ? <CheckIcon size={11} /> : null}
                          </span>
                          <span style={{ display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left', minWidth: 0 }}>
                            <span style={{ fontSize: 11, fontWeight: 600, color: cand.kind === 'alight_share' ? '#7dd3fc' : '#cbd5e1' }}>
                              {cand.contextLabel ? `[${cand.contextLabel}] · ` : ''}{kindBadge}
                            </span>
                            <span className="wm-mono" style={{ fontSize: 10, opacity: 0.78, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {url}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {socialOnlyDetected && !parsedUrl && (
                  <div className="ae-link-qr-list" style={{ borderColor: 'rgba(250, 204, 21, 0.35)' }}>
                    <div className="ae-link-qr-list-title" style={{ color: '#fde047' }}>
                      Link Video TikTok/YouTube Terdeteksi
                    </div>
                    <div style={{ fontSize: 11, lineHeight: 1.5, opacity: 0.88, padding: '2px 4px' }}>
                      {proxyConfig.mode === 'vite-dev'
                        ? 'Sedang memeriksa caption, bio, dan komentar kreator lewat server lokal… Jika komentar TikTok dibatasi tanpa login, salin komentar kreator apa adanya lalu tempel di kotak atas.'
                        : 'Di mode Canvas/statis, browser tidak bisa mengambil komentar TikTok secara langsung. Salin komentar kreator apa adanya (seperti komentar all size / xml 9:16 / xml 1:1) lalu tempel di kotak atas — sistem akan membersihkan teks admin dan memisahkan setiap link untuk kamu pilih.'}
                    </div>
                  </div>
                )}

                {/* Multiple QR candidates chooser */}
                {qrCandidates.length > 1 && (
                  <div className="ae-link-qr-list">
                    <div className="ae-link-qr-list-title">
                      Scanned QR Links ({qrCandidates.length})
                    </div>
                    {qrCandidates.map((candidate) => {
                      const active = linkText === candidate;
                      return (
                        <button
                          key={candidate}
                          type="button"
                          className={`ae-link-qr-option ${active ? 'is-selected' : ''}`}
                          onClick={() => {
                            setLinkText(candidate);
                            setErrorText('');
                          }}
                        >
                          <span className="ae-link-qr-check">
                            {active ? <CheckIcon size={11} /> : null}
                          </span>
                          <span className="wm-mono">{candidate}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Live Alight Motion Preview Card */}
                {isAlight && (previewLoading || preview) && (
                  <div className="ae-link-preview-card" aria-live="polite">
                    <div className="ae-link-preview-thumb">
                      {preview?.thumbnailUrl ? (
                        <img src={preview.thumbnailUrl} alt={preview.title} />
                      ) : (
                        <LinkIcon size={20} />
                      )}
                    </div>
                    <div className="ae-link-preview-meta">
                      {previewLoading && !preview ? (
                        <>
                          <div className="ae-link-preview-title">Checking Alight Motion link…</div>
                          <div className="ae-link-preview-desc">
                            Fetching package metadata &amp; thumbnail
                          </div>
                        </>
                      ) : preview ? (
                        <>
                          <div className="ae-link-preview-title">{preview.title}</div>
                          {preview.description && (
                            <div className="ae-link-preview-desc">{preview.description}</div>
                          )}
                          <div className="ae-link-preview-badges wm-mono">
                            <span className="ae-link-badge">Alight Package</span>
                            {preview.amVersion && (
                              <span className="ae-link-badge">AM {preview.amVersion}</span>
                            )}
                            {preview.maxFFVer !== undefined && (
                              <span className="ae-link-badge">FF v{preview.maxFFVer}</span>
                            )}
                          </div>
                        </>
                      ) : null}
                    </div>
                  </div>
                )}

                {/* Direct URL ready pill */}
                {parsedUrl && !isAlight && (
                  <div className="ae-link-direct-card">
                    <FolderXmlIcon size={15} />
                    <div className="ae-link-direct-meta">
                      <strong>Direct HTTPS Project URL</strong>
                      <span className="wm-mono">{parsedUrl.hostname}{parsedUrl.pathname}</span>
                    </div>
                  </div>
                )}

                {/* Static hosting proxy warning for Alight links */}
                {isAlight && proxyConfig.mode === 'none' && (
                  <div className="ae-link-notice is-warn">
                    Alight Motion links require a CORS relay proxy on static hosting (GitHub Pages).
                    Deploy <code>workers/link-proxy</code> to Cloudflare Workers and enter its URL in{' '}
                    <strong>Proxy Settings</strong> below.
                  </div>
                )}

                {statusNote && <div className="ae-link-notice is-ok">{statusNote}</div>}
                {errorText && <div className="ae-link-notice is-error">{errorText}</div>}

                <div className="ae-link-actions">
                  <button type="button" className="wm-btn wm-btn-ghost" onClick={onClose}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="wm-btn wm-btn-primary"
                    disabled={!parsedUrl || qrScanning}
                  >
                    <LinkIcon size={13} />
                    {smartResolving ? 'Memeriksa link…' : mode === 'import' ? 'Download & Import Comp' : 'Download & Open'}
                  </button>
                </div>
              </form>

              {showProxySettings && (
                <form className="ae-link-proxy-panel" onSubmit={handleSaveProxy}>
                  <div className="ae-link-proxy-head">
                    <strong>Link Proxy Settings (Cloudflare Worker)</strong>
                    <span className="wm-mono">
                      Active: {proxyConfig.mode === 'none' ? 'None' : proxyConfig.baseUrl}
                    </span>
                  </div>
                  <p className="ae-link-proxy-desc">
                    Local dev uses the built-in Vite proxy automatically. For GitHub Pages / static builds,
                    deploy <code>workers/link-proxy</code> and paste your Worker URL here.
                  </p>
                  <div className="ae-link-input-row">
                    <input
                      type="url"
                      className="wm-input ae-link-input"
                      placeholder="https://preset-studio-link-proxy.your-name.workers.dev"
                      value={proxyInput}
                      onChange={(e) => setProxyInput(e.target.value)}
                      spellCheck={false}
                    />
                    <button type="submit" className="wm-btn wm-btn-ghost">
                      Save
                    </button>
                    {proxyInput && (
                      <button
                        type="button"
                        className="wm-btn wm-btn-ghost"
                        onClick={() => {
                          setSavedCustomProxyUrl('');
                          setProxyInput('');
                          setProxyRevision((r) => r + 1);
                          setStatusNote('Custom link proxy cleared.');
                        }}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </form>
              )}
            </>
          )}

          {(stage === 'downloading' || stage === 'unpacking') && (
            <div className="ae-link-progress-panel">
              {preview && (
                <div className="ae-link-preview-card">
                  <div className="ae-link-preview-thumb">
                    {preview.thumbnailUrl ? (
                      <img src={preview.thumbnailUrl} alt={preview.title} />
                    ) : (
                      <LinkIcon size={20} />
                    )}
                  </div>
                  <div className="ae-link-preview-meta">
                    <div className="ae-link-preview-title">{preview.title}</div>
                    {preview.description && (
                      <div className="ae-link-preview-desc">{preview.description}</div>
                    )}
                  </div>
                </div>
              )}

              <div className="ae-link-progress-header">
                <strong>
                  {stage === 'downloading'
                    ? 'Downloading project package…'
                    : 'Unpacking ZIP & auto-relinking media…'}
                </strong>
                <span className="wm-mono">
                  {stage === 'downloading'
                    ? downloadTotal > 0
                      ? `${formatByteSize(downloadLoaded)} / ${formatByteSize(downloadTotal)} (${Math.round((progressFraction ?? 0) * 100)}%)`
                      : downloadLoaded > 0
                        ? formatByteSize(downloadLoaded)
                        : 'Connecting…'
                    : 'Parsing scene XML'}
                </span>
              </div>

              <div className="ae-link-progress-track">
                <div
                  className={`ae-link-progress-fill ${
                    stage === 'unpacking' || progressFraction === null ? 'is-indeterminate' : ''
                  }`}
                  style={
                    stage === 'downloading' && progressFraction !== null
                      ? { width: `${Math.round(progressFraction * 100)}%` }
                      : undefined
                  }
                />
              </div>

              <div className="ae-link-actions">
                <button
                  type="button"
                  className="wm-btn wm-btn-ghost"
                  disabled={stage === 'unpacking'}
                  onClick={() => {
                    downloadAbortRef.current?.abort();
                    setStage('input');
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {stage === 'choose-scene' && multiScenePkg && (
            <div className="ae-link-scenes-panel">
              <div className="ae-link-progress-header">
                <strong>Choose Project from Package</strong>
                <span className="wm-mono">{multiScenePkg.scenes.length} projects found</span>
              </div>
              <div className="ae-link-scene-list">
                {multiScenePkg.scenes.map((scene, idx) => {
                  const active = idx === selectedSceneIdx;
                  return (
                    <button
                      key={`${scene.fileName}-${idx}`}
                      type="button"
                      className={`ae-link-scene-row ${active ? 'is-selected' : ''}`}
                      onClick={() => setSelectedSceneIdx(idx)}
                    >
                      <div className="ae-link-scene-main">
                        <strong>{scene.title}</strong>
                        <span className="wm-mono">
                          {scene.width}×{scene.height} · {scene.fps}fps · {(scene.totalTime / 1000).toFixed(1)}s
                        </span>
                      </div>
                      <span className="ae-link-scene-counts wm-mono">
                        {scene.layerCount} layers · {scene.linkedMedia.length}/{scene.mediaCount} media
                      </span>
                    </button>
                  );
                })}
              </div>
              {errorText && <div className="ae-link-notice is-error">{errorText}</div>}
              <div className="ae-link-actions">
                <button
                  type="button"
                  className="wm-btn wm-btn-ghost"
                  onClick={() => {
                    setMultiScenePkg(null);
                    setStage('input');
                  }}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="wm-btn wm-btn-primary"
                  onClick={() => void handleOpenChosenScene()}
                >
                  {mode === 'import' ? 'Import Selected Comp' : 'Open Selected Project'}
                </button>
              </div>
            </div>
          )}
        </div>

        {isDraggingQr && (
          <div className="ae-link-qr-drop-overlay">
            <QrCodeIcon size={28} />
            <strong>Drop QR code image to extract link</strong>
          </div>
        )}
      </div>
    </div>
  );
}
