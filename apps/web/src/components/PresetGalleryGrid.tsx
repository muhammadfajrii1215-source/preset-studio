import { useEffect, useMemo, useRef, useState } from 'react';
import { useLang } from '../i18n.js';
import {
  ArrowRightIcon,
  FilmIcon,
  PlayIcon,
  StarIcon,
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

function formatSecShort(ms: number): string {
  const s = Math.max(0, ms / 1000);
  return `${s.toFixed(1)}s`;
}

interface GalleryCardProps {
  item: GalleryPresetRecord;
  isActiveVideo: boolean;
  soundEnabled: boolean;
  autoplayBlocked: boolean;
  onRequestPlay: (id: string) => void;
  onRequestPause: (id: string) => void;
  onToggleGlobalSound: (id: string) => void;
  onAutoplayBlocked: () => void;
  onOpen: (item: GalleryPresetRecord) => void;
  onToggleFavorite: (id: string) => void;
  onDelete: (id: string) => void;
  onAttachPreviewVideo: (id: string, file: File) => void;
}

function GalleryCard({
  item,
  isActiveVideo,
  soundEnabled,
  autoplayBlocked,
  onRequestPlay,
  onRequestPause,
  onToggleGlobalSound,
  onAutoplayBlocked,
  onOpen,
  onToggleFavorite,
  onDelete,
  onAttachPreviewVideo,
}: GalleryCardProps) {
  const { t } = useLang();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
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

  const effectiveUnmuted = soundEnabled && !autoplayBlocked;

  // Singleton PlaybackCoordinator enforcement: only active card plays, honoring global soundEnabled
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !videoUrl) return;
    vid.muted = !effectiveUnmuted;
    if (isActiveVideo) {
      const p = vid.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Browser autoplay policy blocked unmuted play before first gesture -> fallback to muted play
          if (soundEnabled) {
            onAutoplayBlocked();
          }
          vid.muted = true;
          void vid.play().catch(() => {});
        });
      }
    } else {
      vid.pause();
    }
  }, [isActiveVideo, effectiveUnmuted, soundEnabled, onAutoplayBlocked, videoUrl]);

  // Auto-pause if card scrolls out of viewport (keeps RAM & decoder usage minimal)
  useEffect(() => {
    const el = cardRef.current;
    if (!el || !videoUrl || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && !entry.isIntersecting && isActiveVideo) {
          onRequestPause(item.id);
        }
      },
      { threshold: 0.15 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [isActiveVideo, item.id, onRequestPause, videoUrl]);

  return (
    <div
      ref={cardRef}
      className="sts-gal-card"
      onMouseEnter={() => {
        if (videoUrl) onRequestPlay(item.id);
      }}
      onMouseLeave={() => {
        if (isActiveVideo) onRequestPause(item.id);
      }}
    >
      <div
        className="sts-gal-media"
        onClick={() => {
          if (videoUrl) {
            if (isActiveVideo) {
              onRequestPause(item.id);
            } else {
              onRequestPlay(item.id);
            }
          } else {
            onOpen(item);
          }
        }}
      >
        {videoUrl && isActiveVideo ? (
          <video
            ref={videoRef}
            src={videoUrl}
            poster={item.posterDataUrl}
            className="sts-gal-video"
            preload="auto"
            autoPlay
            playsInline
            loop
            muted={!effectiveUnmuted}
          />
        ) : (
          <>
            {item.posterDataUrl ? (
              <img src={item.posterDataUrl} alt={item.title} className="sts-gal-poster" loading="lazy" />
            ) : (
              <div className="sts-gal-empty-poster">AM</div>
            )}
            {!videoUrl && (
              <div className="sts-gal-hover-hint">
                <span>{t('Belum ada video preview', 'No preview video yet')}</span>
                <span style={{ fontSize: 11, fontWeight: 600, opacity: 0.9 }}>
                  {t(
                    'Klik ikon video di bawah untuk pasang video contoh, atau ketuk kartu untuk langsung pakai',
                    'Click the video icon below to attach a sample clip, or tap the card to open',
                  )}
                </span>
              </div>
            )}
          </>
        )}

        {/* Top-left badges */}
        <div className="sts-gal-badges-top">
          <span className="sts-gal-pill">{item.aspectLabel}</span>
          <span className="sts-gal-pill sts-gal-pill-green">
            {item.photoSlotCount} {t('Foto', 'Photo')}
          </span>
        </div>

        {/* Top-right favorite star */}
        <button
          type="button"
          className={`sts-gal-icon-btn sts-gal-fav-btn ${item.favorite ? 'is-fav' : ''}`}
          title={
            item.favorite
              ? t('Hapus dari favorit', 'Remove from favorites')
              : t('Tandai favorit', 'Add to favorites')
          }
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(item.id);
          }}
        >
          <StarIcon size={15} filled={item.favorite} />
        </button>

        {/* Bottom overlay: duration + speaker button when preview video exists */}
        <div className="sts-gal-media-bottom">
          <span
            className={`sts-gal-pill ${videoUrl && isActiveVideo ? 'sts-gal-pill-green' : ''}`}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            {videoUrl && <PlayIcon size={11} />}
            <span>
              {videoUrl
                ? isActiveVideo
                  ? t('Memutar', 'Playing')
                  : formatSecShort(item.durationMs)
                : formatSecShort(item.durationMs)}
            </span>
          </span>
          {videoUrl ? (
            <button
              type="button"
              className="sts-gal-icon-btn"
              title={
                effectiveUnmuted
                  ? t('Matikan suara semua preview', 'Mute all previews')
                  : t('Nyalakan suara semua preview', 'Unmute all previews')
              }
              aria-label={
                effectiveUnmuted
                  ? t('Matikan suara semua preview', 'Mute all previews')
                  : t('Nyalakan suara semua preview', 'Unmute all previews')
              }
              onClick={(e) => {
                e.stopPropagation();
                onToggleGlobalSound(item.id);
              }}
            >
              {effectiveUnmuted ? <VolumeOnIcon size={15} /> : <VolumeOffIcon size={15} />}
            </button>
          ) : (
            <span className="sts-gal-pill" style={{ opacity: 0.9 }}>
              {item.packageBytes ? t('Siap dipakai', 'Ready') : 'Link'}
            </span>
          )}
        </div>
      </div>

      <div className="sts-gal-body">
        <div className="sts-gal-title" title={item.title}>
          {item.title}
        </div>
        {item.creatorHandle && (
          <div
            style={{
              fontSize: 11.5,
              fontWeight: 700,
              color: '#4b5563',
              marginTop: -4,
              marginBottom: 4,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {item.creatorHandle}
          </div>
        )}
        <div className="sts-row" style={{ gap: 6 }}>
          <button
            type="button"
            className="sts-btn sts-btn-primary sts-btn-sm"
            style={{ flex: 1 }}
            onClick={() => onOpen(item)}
          >
            <span>{t('Pakai Preset', 'Use Preset')}</span>
            <ArrowRightIcon size={14} />
          </button>
          {!item.isBuiltIn && (
            <>
              <label
                className="sts-btn sts-btn-sm"
                title={t('Pasang video contoh MP4 ke kartu ini', 'Attach a sample MP4 video')}
                aria-label={t('Pasang video contoh MP4 ke kartu ini', 'Attach a sample MP4 video')}
                style={{ padding: '7px 10px' }}
              >
                <FilmIcon size={15} />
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
                className="sts-btn sts-btn-sm"
                title={t('Hapus dari galeri', 'Delete from gallery')}
                aria-label={t('Hapus dari galeri', 'Delete from gallery')}
                style={{ padding: '7px 10px' }}
                onClick={() => onDelete(item.id)}
              >
                <TrashIcon size={14} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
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

  // Singleton PlaybackCoordinator state: max 1 playing video at any time
  // Global sound preference: ON by default for all cards on hover
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [autoplayBlocked, setAutoplayBlocked] = useState<boolean>(false);

  // Clear browser autoplay mute fallback immediately on the user's first gesture
  useEffect(() => {
    if (!autoplayBlocked) return;
    const unlock = () => setAutoplayBlocked(false);
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [autoplayBlocked]);

  const filtered = useMemo(
    () =>
      filterAndSortGalleryPresets(items, {
        query,
        aspect,
        photoBucket,
        onlyFavorites,
      }),
    [items, query, aspect, photoBucket, onlyFavorites],
  );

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
        <div>
          <div className="sts-card-title">
            {t('Galeri Preset', 'Preset Gallery')} ({filtered.length})
          </div>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#4b5563', marginTop: 2 }}>
            {t(
              'Pilih preset siap pakai atau arahkan kursor / ketuk kartu untuk preview video',
              'Pick a ready-to-use preset, or hover / tap a card to preview',
            )}
          </div>
        </div>

        <input
          type="search"
          className="sts-input sts-gal-search"
          placeholder={t('Cari judul preset…', 'Search preset title…')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {/* Filter Bar */}
      <div className="sts-gallery-filters">
        <div className="sts-pill-group">
          {(
            [
              ['all', t('Semua Rasio', 'All Ratios')],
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
              ['all', t('Semua Foto', 'All Photos')],
              ['1', t('1 Foto', '1 Photo')],
              ['2-3', t('2–3 Foto', '2–3 Photos')],
              ['4+', t('4+ Foto', '4+ Photos')],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`sts-pill-tab sts-pill-tab-sm ${photoBucket === val ? 'is-active' : ''}`}
              onClick={() => setPhotoBucket(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`sts-btn sts-btn-sm ${onlyFavorites ? 'sts-btn-primary' : ''}`}
          onClick={() => setOnlyFavorites((v) => !v)}
        >
          <StarIcon size={13} filled /><span>{t('Favorit', 'Favorites')}</span>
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
                isActiveVideo={activeVideoId === item.id}
                soundEnabled={soundEnabled}
                autoplayBlocked={autoplayBlocked}
                onRequestPlay={(id) => setActiveVideoId(id)}
                onRequestPause={(id) => {
                  setActiveVideoId((curr) => (curr === id ? null : curr));
                }}
                onToggleGlobalSound={(id) => {
                  setActiveVideoId(id);
                  if (autoplayBlocked) {
                    setAutoplayBlocked(false);
                    setSoundEnabled(true);
                  } else {
                    setSoundEnabled((prev) => !prev);
                  }
                }}
                onAutoplayBlocked={() => setAutoplayBlocked(true)}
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
    </section>
  );
}
