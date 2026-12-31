import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLang } from '../i18n.js';
import {
  formatDurationClock,
  formatLikeCount,
  selectAmbientAutoplayIds,
  splitGalleryByPlayableVideo,
} from './galleryPlayback.js';
import {
  CloseIcon,
  FilmIcon,
  HeartIcon,
  ImageIcon,
  TrashIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from './StudioIcons.js';
import {
  filterAndSortGalleryPresets,
  type GalleryFilterOptions,
  type GalleryPresetRecord,
} from '../storage/presetGalleryDb.js';

export interface PresetGalleryGridProps {
  items: GalleryPresetRecord[];
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onOpenPreset: (item: GalleryPresetRecord) => void;
  onToggleFavorite: (id: string) => void;
  onDeletePreset: (id: string) => void;
  onAttachPreviewVideo: (id: string, file: File) => void;
}

function getMaxAmbientCount(pageHidden: boolean, reducedMotion: boolean): number {
  if (pageHidden || reducedMotion) return 0;
  if (typeof window === 'undefined') return 4;
  return window.innerWidth <= 640 ? 2 : 4;
}

const GALLERY_VOLUME_STORAGE_KEY = 'sts_gallery_volume';

function loadSavedGalleryVolume(): number {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = Number.parseFloat(window.localStorage.getItem(GALLERY_VOLUME_STORAGE_KEY) ?? '');
      if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
    }
  } catch {
    // ignore storage restrictions
  }
  return 0.8;
}

function saveGalleryVolume(val: number): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(GALLERY_VOLUME_STORAGE_KEY, String(val));
    }
  } catch {
    // ignore storage restrictions
  }
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

interface GalleryCardProps {
  item: GalleryPresetRecord;
  isHovered: boolean;
  isAmbient: boolean;
  soundEnabled: boolean;
  volume: number;
  autoplayBlocked: boolean;
  onHoverEnter: (id: string) => void;
  onHoverLeave: (id: string) => void;
  onToggleGlobalSound: () => void;
  onChangeVolume: (nextVol: number) => void;
  onAutoplayBlocked: () => void;
  onRegisterElement: (id: string, el: HTMLElement | null) => void;
  onOpen: (item: GalleryPresetRecord) => void;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onAttachPreviewVideo: (id: string, file: File) => void;
}

function GalleryCard({
  item,
  isHovered,
  isAmbient,
  soundEnabled,
  volume,
  autoplayBlocked,
  onHoverEnter,
  onHoverLeave,
  onToggleGlobalSound,
  onChangeVolume,
  onAutoplayBlocked,
  onRegisterElement,
  onOpen,
  onToggleFavorite,
  onDelete,
  onAttachPreviewVideo,
}: GalleryCardProps) {
  const { t, lang } = useLang();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const volTrackRef = useRef<HTMLDivElement | null>(null);
  const draggingVolRef = useRef<boolean>(false);
  const [volDragging, setVolDragging] = useState(false);
  const [blobVideoUrl, setBlobVideoUrl] = useState<string | null>(null);

  // Manage Blob URL lifecycle strictly per previewVideoBlob
  useEffect(() => {
    if (!item.previewVideoBlob) {
      setBlobVideoUrl(null);
      return;
    }
    const typedBlob = item.previewVideoBlob.type
      ? item.previewVideoBlob
      : new Blob([item.previewVideoBlob], { type: 'video/mp4' });
    const url = URL.createObjectURL(typedBlob);
    setBlobVideoUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [item.previewVideoBlob]);

  const videoUrl = blobVideoUrl ?? item.previewVideoUrl ?? null;
  const shouldMountVideo = Boolean(videoUrl) && (isHovered || isAmbient);
  const shouldUnmute = isHovered && soundEnabled && !autoplayBlocked && volume > 0;
  const effectiveVolume = shouldUnmute ? volume : 0;

  // Enforce hover-sound + volume vs ambient-muted playback cleanly without remounting
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !shouldMountVideo) return;
    vid.volume = clamp01(volume);
    vid.muted = !shouldUnmute;
    const p = vid.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (shouldUnmute) {
          onAutoplayBlocked();
        }
        vid.muted = true;
        void vid.play().catch(() => {});
      });
    }
  }, [shouldMountVideo, shouldUnmute, volume, onAutoplayBlocked, videoUrl]);

  const applyVolumeFromClientY = useCallback(
    (clientY: number) => {
      const track = volTrackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      if (rect.height <= 0) return;
      const next = clamp01(1 - (clientY - rect.top) / rect.height);
      onChangeVolume(Math.round(next * 100) / 100);
    },
    [onChangeVolume],
  );

  // Direct DOM progress bar loop (zero React re-renders)
  useEffect(() => {
    const fillEl = progressFillRef.current;
    if (!shouldMountVideo) {
      if (fillEl) fillEl.style.transform = 'scaleX(0)';
      return;
    }
    let rafId = 0;
    const tick = () => {
      const vid = videoRef.current;
      const bar = progressFillRef.current;
      if (vid && bar && vid.duration > 0 && Number.isFinite(vid.duration)) {
        const ratio = Math.min(1, Math.max(0, vid.currentTime / vid.duration));
        bar.style.transform = `scaleX(${ratio})`;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [shouldMountVideo]);

  const bindRef = useCallback(
    (el: HTMLElement | null) => {
      onRegisterElement(item.id, el);
    },
    [item.id, onRegisterElement],
  );

  return (
    <article
      ref={bindRef}
      className={`sts-gal-card ${isHovered ? 'is-hovered' : ''} ${isAmbient ? 'is-ambient' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={item.title}
      onMouseEnter={() => {
        if (videoUrl) onHoverEnter(item.id);
      }}
      onMouseLeave={() => {
        if (isHovered) onHoverLeave(item.id);
      }}
      onClick={() => onOpen(item)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(item);
        }
      }}
    >
      <div className="sts-gal-media">
        {shouldMountVideo && videoUrl ? (
          <video
            ref={videoRef}
            src={videoUrl}
            poster={item.posterDataUrl}
            className="sts-gal-video"
            preload="metadata"
            autoPlay
            playsInline
            loop
            muted={!shouldUnmute}
          />
        ) : item.posterDataUrl ? (
          <img
            src={item.posterDataUrl}
            alt={item.title}
            className="sts-gal-poster"
            loading="lazy"
          />
        ) : (
          <div className="sts-gal-empty-poster">AM</div>
        )}

        {/* Minimal top-left photo count badge (+ ratio only when 1:1) */}
        <span className="sts-gal-badge sts-gal-badge-tl">
          <ImageIcon size={12} />
          <span>{item.photoSlotCount}</span>
          {item.aspectLabel !== '9:16' && (
            <span className="sts-gal-badge-sep">{item.aspectLabel}</span>
          )}
        </span>

        {/* Minimal top-right duration badge */}
        <span className="sts-gal-badge sts-gal-badge-tr">
          {formatDurationClock(item.durationMs)}
        </span>

        {/* Hover-only bottom-right vertical volume slider capsule */}
        {isHovered && videoUrl && (
          <div
            className={`sts-gal-vol-control ${volDragging ? 'is-expanded' : ''}`}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <div
              className="sts-gal-vol-slider-wrap"
              aria-label={t('Atur volume galeri', 'Adjust gallery volume')}
            >
              <div
                ref={volTrackRef}
                className="sts-gal-vol-track"
                role="slider"
                tabIndex={0}
                aria-label={t('Volume', 'Volume')}
                aria-orientation="vertical"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(effectiveVolume * 100)}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  draggingVolRef.current = true;
                  setVolDragging(true);
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                  applyVolumeFromClientY(e.clientY);
                }}
                onPointerMove={(e) => {
                  if (!draggingVolRef.current) return;
                  e.stopPropagation();
                  applyVolumeFromClientY(e.clientY);
                }}
                onPointerUp={(e) => {
                  if (!draggingVolRef.current) return;
                  e.stopPropagation();
                  draggingVolRef.current = false;
                  setVolDragging(false);
                  e.currentTarget.releasePointerCapture?.(e.pointerId);
                }}
                onPointerCancel={(e) => {
                  draggingVolRef.current = false;
                  setVolDragging(false);
                  e.currentTarget.releasePointerCapture?.(e.pointerId);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                    e.preventDefault();
                    e.stopPropagation();
                    onChangeVolume(clamp01(Math.round((volume + 0.1) * 100) / 100));
                  } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                    e.preventDefault();
                    e.stopPropagation();
                    onChangeVolume(clamp01(Math.round((volume - 0.1) * 100) / 100));
                  }
                }}
              >
                <div
                  className="sts-gal-vol-fill"
                  style={{ height: `${Math.round(effectiveVolume * 100)}%` }}
                />
                <div
                  className="sts-gal-vol-thumb"
                  style={{ bottom: `${Math.round(effectiveVolume * 100)}%` }}
                />
              </div>
            </div>

            <button
              type="button"
              className={`sts-gal-vol-btn ${shouldUnmute ? 'is-sound-on' : ''}`}
              title={
                shouldUnmute
                  ? t('Matikan suara galeri', 'Mute gallery sound')
                  : t('Nyalakan suara galeri', 'Unmute gallery sound')
              }
              aria-label={
                shouldUnmute
                  ? t('Matikan suara galeri', 'Mute gallery sound')
                  : t('Nyalakan suara galeri', 'Unmute gallery sound')
              }
              onClick={(e) => {
                e.stopPropagation();
                onToggleGlobalSound();
              }}
            >
              {shouldUnmute ? <VolumeOnIcon size={15} /> : <VolumeOffIcon size={15} />}
            </button>
          </div>
        )}

        {/* Live bottom playback progress bar */}
        <div className={`sts-gal-progress ${shouldMountVideo ? 'is-playing' : ''}`}>
          <div ref={progressFillRef} className="sts-gal-progress-fill" />
        </div>
      </div>

      {/* Borderless minimal meta row below thumbnail */}
      <div className="sts-gal-meta">
        <div className="sts-gal-meta-text">
          <div className="sts-gal-title" title={item.title}>
            {item.title}
          </div>
          {item.creatorHandle && (
            <div className="sts-gal-creator" title={item.creatorHandle}>
              {item.creatorHandle}
            </div>
          )}
        </div>

        <div className="sts-gal-meta-actions">
          <button
            type="button"
            className={`sts-gal-like-btn ${item.favorite ? 'is-fav' : ''}`}
            title={
              item.favorite
                ? t('Batal suka', 'Unlike')
                : t('Suka preset ini', 'Like this preset')
            }
            aria-label={
              item.favorite
                ? t('Batal suka', 'Unlike')
                : t('Suka preset ini', 'Like this preset')
            }
            aria-pressed={item.favorite}
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(item.id);
            }}
          >
            <HeartIcon size={14} filled={item.favorite} />
            <span>{formatLikeCount(item.likeCount ?? (item.favorite ? 1 : 0), lang)}</span>
          </button>

          {!item.isBuiltIn && (
            <>
              <label
                className="sts-gal-ghost-btn"
                title={t('Pasang video contoh MP4', 'Attach sample MP4')}
                aria-label={t('Pasang video contoh MP4', 'Attach sample MP4')}
                onClick={(e) => e.stopPropagation()}
              >
                <FilmIcon size={14} />
                <input
                  type="file"
                  accept="video/mp4,video/webm"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) onAttachPreviewVideo(item.id, f);
                  }}
                />
              </label>
              <button
                type="button"
                className="sts-gal-ghost-btn"
                title={t('Hapus dari galeri', 'Delete from gallery')}
                aria-label={t('Hapus dari galeri', 'Delete from gallery')}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(item.id);
                }}
              >
                <TrashIcon size={14} />
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

export function PresetGalleryGrid({
  items,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onOpenPreset,
  onToggleFavorite,
  onDeletePreset,
  onAttachPreviewVideo,
}: PresetGalleryGridProps) {
  const { t } = useLang();
  const [query, setQuery] = useState('');
  const [aspect, setAspect] = useState<GalleryFilterOptions['aspect']>('all');
  const [photoBucket, setPhotoBucket] = useState<GalleryFilterOptions['photoBucket']>('all');
  const [onlyFavorites, setOnlyFavorites] = useState(false);

  // Ambient + hover playback coordinator
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [ambientIds, setAmbientIds] = useState<string[]>([]);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [volume, setVolume] = useState<number>(() => loadSavedGalleryVolume());
  const [autoplayBlocked, setAutoplayBlocked] = useState<boolean>(false);
  const [pageHidden, setPageHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const { videoItems, recentNoVideoItems } = useMemo(
    () => splitGalleryByPlayableVideo(items),
    [items],
  );

  const filtered = useMemo(
    () =>
      filterAndSortGalleryPresets(videoItems, {
        query,
        aspect,
        photoBucket,
        onlyFavorites,
      }),
    [videoItems, query, aspect, photoBucket, onlyFavorites],
  );

  const playableIdsRef = useRef<Set<string>>(new Set());
  const visibleIdsRef = useRef<Set<string>>(new Set());
  const cardElementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const elementToIdRef = useRef<WeakMap<Element, string>>(new WeakMap());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const ambientTimerRef = useRef<number | null>(null);
  const hoveredIdRef = useRef<string | null>(hoveredId);
  const ambientIdsRef = useRef<string[]>(ambientIds);
  const pageHiddenRef = useRef<boolean>(pageHidden);
  const reducedMotionRef = useRef<boolean>(reducedMotion);

  hoveredIdRef.current = hoveredId;
  ambientIdsRef.current = ambientIds;
  pageHiddenRef.current = pageHidden;
  reducedMotionRef.current = reducedMotion;

  playableIdsRef.current = useMemo(() => {
    const s = new Set<string>();
    for (const item of filtered) {
      if (item.previewVideoBlob || item.previewVideoUrl) {
        s.add(item.id);
      }
    }
    return s;
  }, [filtered]);

  const recomputeAmbient = useCallback(() => {
    const maxCount = getMaxAmbientCount(pageHiddenRef.current, reducedMotionRef.current);
    const visiblePlayable: string[] = [];
    for (const id of visibleIdsRef.current) {
      if (playableIdsRef.current.has(id)) {
        visiblePlayable.push(id);
      }
    }
    const next = selectAmbientAutoplayIds({
      visiblePlayableIds: visiblePlayable,
      previousAmbientIds: ambientIdsRef.current,
      hoveredId: hoveredIdRef.current,
      maxCount,
    });
    const prev = ambientIdsRef.current;
    const unchanged =
      next.length === prev.length && next.every((val, idx) => val === prev[idx]);
    if (!unchanged) {
      setAmbientIds(next);
    }
  }, []);

  const scheduleAmbientRecompute = useCallback(
    (delayMs = 180) => {
      if (ambientTimerRef.current !== null) {
        window.clearTimeout(ambientTimerRef.current);
      }
      ambientTimerRef.current = window.setTimeout(() => {
        ambientTimerRef.current = null;
        recomputeAmbient();
      }, delayMs);
    },
    [recomputeAmbient],
  );

  // Shared IntersectionObserver across all cards
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const id = elementToIdRef.current.get(entry.target);
          if (!id) continue;
          const isVisible = entry.isIntersecting && entry.intersectionRatio >= 0.35;
          if (isVisible) {
            if (!visibleIdsRef.current.has(id)) {
              visibleIdsRef.current.add(id);
              changed = true;
            }
          } else if (visibleIdsRef.current.delete(id)) {
            changed = true;
          }
        }
        if (changed) {
          scheduleAmbientRecompute(ambientIdsRef.current.length === 0 ? 60 : 180);
        }
      },
      { threshold: [0, 0.35] },
    );
    observerRef.current = obs;
    for (const el of cardElementsRef.current.values()) {
      obs.observe(el);
    }
    return () => {
      obs.disconnect();
      observerRef.current = null;
    };
  }, [scheduleAmbientRecompute]);

  const registerCardElement = useCallback((id: string, el: HTMLElement | null) => {
    const prevEl = cardElementsRef.current.get(id);
    if (prevEl === el) return;
    if (prevEl && observerRef.current) {
      observerRef.current.unobserve(prevEl);
    }
    if (el) {
      cardElementsRef.current.set(id, el);
      elementToIdRef.current.set(el, id);
      if (observerRef.current) {
        observerRef.current.observe(el);
      }
    } else {
      cardElementsRef.current.delete(id);
      visibleIdsRef.current.delete(id);
    }
  }, []);

  // Scroll settle & resize listeners
  useEffect(() => {
    const onScroll = () => scheduleAmbientRecompute(180);
    const onResize = () => scheduleAmbientRecompute(180);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (ambientTimerRef.current !== null) {
        window.clearTimeout(ambientTimerRef.current);
      }
    };
  }, [scheduleAmbientRecompute]);

  // Recompute whenever filters, hover, tab visibility, or reduced-motion change
  useEffect(() => {
    if (pageHidden || reducedMotion) {
      setAmbientIds([]);
      return;
    }
    scheduleAmbientRecompute(hoveredId ? 40 : 80);
  }, [filtered, hoveredId, pageHidden, reducedMotion, scheduleAmbientRecompute]);

  // Track tab visibility
  useEffect(() => {
    const onVisibility = () => setPageHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Track prefers-reduced-motion
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Proactive unlock on the user's very first gesture anywhere on the page (even before hovering)
  useEffect(() => {
    const unlock = () => setAutoplayBlocked(false);
    window.addEventListener('pointerdown', unlock, { capture: true, once: true });
    window.addEventListener('touchstart', unlock, { capture: true, once: true });
    window.addEventListener('keydown', unlock, { capture: true, once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('touchstart', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
  }, []);

  const handleChangeVolume = useCallback((nextVol: number) => {
    const clamped = clamp01(nextVol);
    setVolume(clamped);
    saveGalleryVolume(clamped);
    setAutoplayBlocked(false);
    setSoundEnabled(clamped > 0);
  }, []);

  const handleToggleGlobalSound = useCallback(() => {
    if (autoplayBlocked) {
      setAutoplayBlocked(false);
      setSoundEnabled(true);
      if (volume <= 0) {
        setVolume(0.75);
        saveGalleryVolume(0.75);
      }
    } else if (soundEnabled && volume > 0) {
      setSoundEnabled(false);
    } else {
      setSoundEnabled(true);
      if (volume <= 0) {
        setVolume(0.75);
        saveGalleryVolume(0.75);
      }
    }
  }, [autoplayBlocked, soundEnabled, volume]);

  const handleAutoplayBlocked = useCallback(() => {
    setAutoplayBlocked(true);
  }, []);

  const ambientSet = useMemo(() => new Set(ambientIds), [ambientIds]);

  if (items.length === 0) {
    return (
      <section className="sts-gallery-section">
        <div className="sts-gallery-empty">
          <div style={{ fontSize: 16, fontWeight: 900 }}>
            {t('Galeri Preset Masih Kosong', 'Your Preset Gallery Is Empty')}
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: '#4b5563' }}>
            {t(
              'Setiap preset yang kamu buka di atas akan tersimpan otomatis di sini agar bisa langsung dipakai lagi kapan saja.',
              'Every preset you open above is saved automatically here so you can reuse it anytime.',
            )}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="sts-gallery-section">
      <div className="sts-gallery-header">
        <div className="sts-card-title">
          {t('Galeri Preset', 'Preset Gallery')} ({filtered.length})
        </div>

        <input
          type="search"
          className="sts-input sts-gal-search"
          placeholder={t('Cari preset…', 'Search presets…')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {/* Compact Filter Bar */}
      <div className="sts-gallery-filters">
        <div className="sts-pill-group">
          {(
            [
              ['all', t('Semua', 'All')],
              ['9:16', '9:16'],
              ['1:1', '1:1'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`sts-pill-tab sts-pill-tab-sm ${aspect === val ? 'is-active' : ''}`}
              onClick={() => setAspect(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="sts-pill-group">
          {(
            [
              ['all', t('Semua', 'All')],
              ['1', '1'],
              ['2-3', '2–3'],
              ['4+', '4+'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`sts-pill-tab sts-pill-tab-sm ${photoBucket === val ? 'is-active' : ''}`}
              onClick={() => setPhotoBucket(val)}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
            >
              {val !== 'all' && <ImageIcon size={12} />}
              <span>{label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`sts-btn sts-btn-sm ${onlyFavorites ? 'sts-btn-primary' : ''}`}
          title={t('Disukai', 'Liked')}
          aria-label={t('Disukai', 'Liked')}
          onClick={() => setOnlyFavorites((v) => !v)}
        >
          <HeartIcon size={13} filled={onlyFavorites} />
          <span>{t('Disukai', 'Liked')}</span>
        </button>

        <button
          type="button"
          className={`sts-btn sts-btn-sm ${soundEnabled ? 'sts-btn-primary' : ''}`}
          title={
            soundEnabled
              ? t('Suara galeri aktif (klik untuk matikan)', 'Gallery sound on (click to mute)')
              : t('Suara galeri mati (klik untuk nyalakan)', 'Gallery sound off (click to unmute)')
          }
          aria-label={
            soundEnabled
              ? t('Matikan suara galeri', 'Mute gallery sound')
              : t('Nyalakan suara galeri', 'Unmute gallery sound')
          }
          onClick={handleToggleGlobalSound}
          style={{ padding: '7px 11px' }}
        >
          {soundEnabled ? <VolumeOnIcon size={14} /> : <VolumeOffIcon size={14} />}
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="sts-gallery-empty">
          {t('Tidak ada preset yang cocok dengan filter ini.', 'No presets match these filters.')}
        </div>
      ) : (
        <>
          <div className="sts-gallery-grid">
            {filtered.map((item) => (
              <GalleryCard
                key={item.id}
                item={item}
                isHovered={hoveredId === item.id}
                isAmbient={ambientSet.has(item.id)}
                soundEnabled={soundEnabled}
                volume={volume}
                autoplayBlocked={autoplayBlocked}
                onHoverEnter={(id) => setHoveredId(id)}
                onHoverLeave={(id) => {
                  setHoveredId((curr) => (curr === id ? null : curr));
                }}
                onToggleGlobalSound={handleToggleGlobalSound}
                onChangeVolume={handleChangeVolume}
                onAutoplayBlocked={handleAutoplayBlocked}
                onRegisterElement={registerCardElement}
                onOpen={onOpenPreset}
                onToggleFavorite={onToggleFavorite}
                onDelete={onDeletePreset}
                onAttachPreviewVideo={onAttachPreviewVideo}
              />
            ))}
          </div>
          {hasMore && onLoadMore && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
              <button
                type="button"
                className="sts-btn sts-btn-lg"
                disabled={loadingMore}
                onClick={onLoadMore}
              >
                {loadingMore
                  ? t('Memuat preset…', 'Loading presets…')
                  : t('Muat Lebih Banyak', 'Load More')}
              </button>
            </div>
          )}
        </>
      )}

      {recentNoVideoItems.length > 0 && (
        <div className="sts-recent-strip">
          <div className="sts-recent-label">
            {t('Baru Dibuka', 'Recently Opened')} ({recentNoVideoItems.length})
          </div>
          <div className="sts-recent-chips">
            {recentNoVideoItems.map((recent) => (
              <div
                key={recent.id}
                className="sts-recent-chip"
                role="button"
                tabIndex={0}
                onClick={() => onOpenPreset(recent)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenPreset(recent);
                  }
                }}
              >
                {recent.posterDataUrl ? (
                  <img
                    src={recent.posterDataUrl}
                    alt={recent.title}
                    className="sts-recent-thumb"
                    loading="lazy"
                  />
                ) : (
                  <span className="sts-recent-thumb sts-recent-thumb-empty">AM</span>
                )}
                <span className="sts-recent-title" title={recent.title}>
                  {recent.title}
                </span>
                <button
                  type="button"
                  className="sts-recent-del"
                  title={t('Hapus dari riwayat', 'Remove from recent')}
                  aria-label={t('Hapus dari riwayat', 'Remove from recent')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeletePreset(recent.id);
                  }}
                >
                  <CloseIcon size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
