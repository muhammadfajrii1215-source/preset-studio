/**
 * Smart & Safe Alight Motion Link Resolver.
 *
 * Cleans and splits messy copied text (TikTok comments mixed with mentions,
 * admin notes, emojis, multiple URLs), extracts context labels (e.g. "all size",
 * "xml 9:16", "xml 1:1"), converts Google Drive view links into direct download
 * URLs, filters out untrusted/fake/SSRF URLs, prioritizes creator-authored
 * Alight Motion packages, and lets the user pick among cleaned candidates.
 */

import {
  isAlightSharePage,
  isAlightShareUrl,
  parseProjectLink,
  type AlightLinkPreview,
} from './projectLink.js';

export type CandidateSourceKind =
  | 'direct_input'
  | 'creator_pinned_comment'
  | 'creator_comment'
  | 'video_caption'
  | 'creator_bio'
  | 'creator_liked_comment'
  | 'viewer_comment';

export type DetectedLinkKind =
  | 'alight_share'
  | 'gdrive_file'
  | 'direct_package'
  | 'tiktok_video'
  | 'youtube_video'
  | 'rejected';

export interface RawSourceText {
  source: CandidateSourceKind;
  text: string;
  authorHandle?: string;
}

export interface ExtractedLinkCandidate {
  rawToken: string;
  normalizedUrl: string | null;
  kind: DetectedLinkKind;
  source: CandidateSourceKind;
  trustScore: number;
  isCanonicalAlight: boolean;
  requiresWarning: boolean;
  untrusted: boolean;
  contextLabel?: string;
  rejectReason?: string;
  authorHandle?: string;
}

export interface VerifiedCandidateResult {
  candidate: ExtractedLinkCandidate;
  status: 'verified' | 'failed' | 'rejected' | 'skipped';
  reason?: string;
  preview?: AlightLinkPreview;
  resolvedUrl?: string;
}

export interface SmartResolutionReport {
  winner: VerifiedCandidateResult | null;
  socialLinks: ExtractedLinkCandidate[];
  audit: VerifiedCandidateResult[];
  summary: string;
}

export interface CandidateVerifierResult {
  ok: boolean;
  preview?: AlightLinkPreview;
  resolvedUrl?: string;
  reason?: string;
}

export type CandidateVerifier = (
  url: string,
  candidate: ExtractedLinkCandidate,
) => Promise<CandidateVerifierResult>;

export const SOURCE_TRUST_SCORE: Record<CandidateSourceKind, number> = {
  direct_input: 100,
  creator_pinned_comment: 95,
  creator_comment: 90,
  video_caption: 75,
  creator_bio: 60,
  creator_liked_comment: 35,
  viewer_comment: 10,
};

export const SOURCE_LABELS_ID: Record<CandidateSourceKind, string> = {
  direct_input: 'Input langsung',
  creator_pinned_comment: 'Komentar pin kreator',
  creator_comment: 'Komentar kreator',
  video_caption: 'Caption video',
  creator_bio: 'Bio kreator',
  creator_liked_comment: 'Komentar disukai kreator',
  viewer_comment: 'Komentar penonton',
};

const DIRECT_PACKAGE_EXT_RE = /\.(?:amproj|absproj|zip|xml)(?:$|[?#])/i;
const GDRIVE_FILE_RE = /^\/file\/d\/([A-Za-z0-9_-]{10,})(?:\/|$)/i;
const TIKTOK_HOSTS = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'm.tiktok.com',
  'vt.tiktok.com',
  'vm.tiktok.com',
]);
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
]);

const URL_OR_DOMAIN_RE =
  /(?:https?:\/\/[^\s"'<>`]+|(?:www\.)?(?:alightcreative\.com\/am\/share\/[^\s"'<>`]+|alight\.link\/[^\s"'<>`]+|alight\.page\.link\/[^\s"'<>`]+|drive\.google\.com\/[^\s"'<>`]+|(?:vm\.|vt\.|m\.)?tiktok\.com\/[^\s"'<>`]+|(?:m\.)?youtube\.com\/[^\s"'<>`]+|youtu\.be\/[^\s"'<>`]+))/gi;

const SUSPICIOUS_SCHEME_RE = /^(?:javascript|data|vbscript|file|ftp):/i;

function stripSurroundingPunctuation(token: string): string {
  return token
    .replace(/^[\s(\[{<"'«•·\-—–:,;!?]+/g, '')
    .replace(/[\s)\]}'"».,;:!?…]+$/g, '');
}

function isPrivateOrUnsafeHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

export function isTikTokUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (!TIKTOK_HOSTS.has(host)) return false;
  if (host === 'vt.tiktok.com' || host === 'vm.tiktok.com') {
    return url.pathname.length > 1;
  }
  return /\/(?:@[^/]+\/video\/\d+|v\/\d+|t\/[A-Za-z0-9_-]+)/i.test(url.pathname);
}

export function isYouTubeUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return false;
  if (host === 'youtu.be') return url.pathname.length > 1;
  return (
    (url.pathname === '/watch' && url.searchParams.has('v')) ||
    /^\/shorts\/[A-Za-z0-9_-]{6,}/.test(url.pathname)
  );
}

export function isSocialVideoUrl(url: URL): boolean {
  return isTikTokUrl(url) || isYouTubeUrl(url);
}

export function normalizeGoogleDriveDownloadUrl(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (host !== 'drive.google.com' && host !== 'drive.usercontent.google.com') return null;

  const fileMatch = GDRIVE_FILE_RE.exec(url.pathname);
  const idFromPath = fileMatch?.[1];
  const idFromQuery = url.searchParams.get('id');
  const fileId = idFromPath ?? (idFromQuery && /^[A-Za-z0-9_-]{10,}$/.test(idFromQuery) ? idFromQuery : null);
  if (!fileId) return null;
  return `https://drive.google.com/uc?export=download&id=${fileId}`;
}

/**
 * Extracts a short human-readable label immediately preceding a URL in messy text,
 * such as "all size", "xml 9:16", "xml 1:1", or "5mb".
 */
function extractContextLabel(text: string, matchStart: number, prevMatchEnd: number): string | undefined {
  const slice = text.slice(Math.max(prevMatchEnd, matchStart - 60), matchStart);
  // Strip @mentions and leading noise, keep trailing short label before ':' or whitespace
  const cleaned = slice
    .replace(/@[^\s:]+:?/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\-—–•·|,;()\[\]]+\s*/, '')
    .replace(/[\s:\-—–]+$/, '')
    .trim();
  if (!cleaned) return undefined;
  // Take up to the last 3 words if the snippet is long
  const words = cleaned.split(/\s+/);
  const label = words.length > 3 ? words.slice(-3).join(' ') : cleaned;
  return label.length <= 32 ? label : label.slice(-32);
}

function classifySingleToken(
  rawToken: string,
  source: CandidateSourceKind,
  authorHandle?: string,
  contextLabel?: string,
): ExtractedLinkCandidate {
  const cleaned = stripSurroundingPunctuation(rawToken);
  const baseMeta = {
    rawToken: cleaned,
    source,
    trustScore: SOURCE_TRUST_SCORE[source],
    isCanonicalAlight: false,
    requiresWarning: source === 'creator_liked_comment' || source === 'viewer_comment',
    untrusted: source === 'viewer_comment',
    contextLabel,
    authorHandle,
  };

  if (!cleaned || SUSPICIOUS_SCHEME_RE.test(cleaned)) {
    return {
      ...baseMeta,
      normalizedUrl: null,
      kind: 'rejected',
      rejectReason: 'Skema URL tidak aman atau tidak didukung.',
    };
  }

  let parsed: URL;
  try {
    const withScheme = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    parsed = new URL(withScheme);
  } catch {
    return {
      ...baseMeta,
      normalizedUrl: null,
      kind: 'rejected',
      rejectReason: 'Format URL tidak valid.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ...baseMeta,
      normalizedUrl: null,
      kind: 'rejected',
      rejectReason: 'URL mengandung kredensial (potensi phishing).',
    };
  }

  if (isPrivateOrUnsafeHost(parsed.hostname)) {
    return {
      ...baseMeta,
      normalizedUrl: null,
      kind: 'rejected',
      rejectReason: 'Host lokal/privat diblokir (anti-SSRF).',
    };
  }

  const parsedProject = parseProjectLink(cleaned);
  if (parsedProject && isAlightShareUrl(parsedProject) && isAlightSharePage(parsedProject)) {
    const isCanonical =
      (parsedProject.hostname.toLowerCase() === 'alightcreative.com' ||
        parsedProject.hostname.toLowerCase() === 'www.alightcreative.com') &&
      parsedProject.pathname.startsWith('/am/share/u/');
    return {
      ...baseMeta,
      normalizedUrl: parsedProject.toString(),
      kind: 'alight_share',
      isCanonicalAlight: isCanonical,
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ...baseMeta,
      normalizedUrl: null,
      kind: 'rejected',
      rejectReason: 'Hanya protokol HTTPS yang diizinkan.',
    };
  }

  const httpsUrl = new URL(parsed.toString());
  httpsUrl.protocol = 'https:';
  httpsUrl.hash = '';

  if (isTikTokUrl(httpsUrl)) {
    return {
      ...baseMeta,
      normalizedUrl: httpsUrl.toString(),
      kind: 'tiktok_video',
    };
  }

  if (isYouTubeUrl(httpsUrl)) {
    return {
      ...baseMeta,
      normalizedUrl: httpsUrl.toString(),
      kind: 'youtube_video',
    };
  }

  const gdriveDownload = normalizeGoogleDriveDownloadUrl(httpsUrl);
  if (gdriveDownload) {
    return {
      ...baseMeta,
      normalizedUrl: gdriveDownload,
      kind: 'gdrive_file',
    };
  }

  if (parsed.protocol === 'https:' && DIRECT_PACKAGE_EXT_RE.test(parsed.pathname)) {
    return {
      ...baseMeta,
      normalizedUrl: httpsUrl.toString(),
      kind: 'direct_package',
    };
  }

  return {
    ...baseMeta,
    normalizedUrl: httpsUrl.toString(),
    kind: 'rejected',
    rejectReason: `Domain "${parsed.hostname}" bukan link resmi Alight Motion, Google Drive, atau file paket (.amproj/.zip/.xml).`,
  };
}

function kindPriorityRank(kind: DetectedLinkKind): number {
  switch (kind) {
    case 'alight_share':
      return 3; // Best: includes video + audio + project
    case 'direct_package':
      return 2;
    case 'gdrive_file':
      return 1; // Usually XML-only (no bundled media)
    default:
      return 0;
  }
}

/**
 * Extracts, cleans, and splits all candidate links from messy text sources
 * while preserving context labels ("all size", "xml 9:16", etc.) and ranking
 * Alight Motion packages above XML-only Google Drive links.
 */
export function extractCandidateLinks(sources: RawSourceText[]): ExtractedLinkCandidate[] {
  const bestByUrl = new Map<string, ExtractedLinkCandidate>();
  const rejectedList: ExtractedLinkCandidate[] = [];

  for (const entry of sources) {
    if (!entry.text) continue;
    URL_OR_DOMAIN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    let prevEnd = 0;
    while ((match = URL_OR_DOMAIN_RE.exec(entry.text)) !== null) {
      const raw = match[0];
      const ctxLabel = extractContextLabel(entry.text, match.index, prevEnd);
      prevEnd = match.index + raw.length;

      const candidate = classifySingleToken(raw, entry.source, entry.authorHandle, ctxLabel);
      if (candidate.kind === 'rejected' || !candidate.normalizedUrl) {
        rejectedList.push(candidate);
        continue;
      }
      const existing = bestByUrl.get(candidate.normalizedUrl);
      if (!existing || candidate.trustScore > existing.trustScore) {
        bestByUrl.set(candidate.normalizedUrl, candidate);
      }
    }
  }

  const validCandidates = Array.from(bestByUrl.values()).sort((a, b) => {
    if (b.trustScore !== a.trustScore) return b.trustScore - a.trustScore;
    const kr = kindPriorityRank(b.kind) - kindPriorityRank(a.kind);
    if (kr !== 0) return kr;
    if (a.isCanonicalAlight !== b.isCanonicalAlight) return a.isCanonicalAlight ? -1 : 1;
    return 0;
  });

  return [...validCandidates, ...rejectedList];
}

export interface ResolveCandidatesOptions {
  allowViewerComments?: boolean;
  maxProbes?: number;
}

export async function resolveBestPresetCandidate(
  candidates: ExtractedLinkCandidate[],
  verifier: CandidateVerifier,
  options: ResolveCandidatesOptions = {},
): Promise<SmartResolutionReport> {
  const allowViewer = options.allowViewerComments ?? false;
  const maxProbes = options.maxProbes ?? 8;

  const audit: VerifiedCandidateResult[] = [];
  const socialLinks: ExtractedLinkCandidate[] = [];
  const probeQueue: ExtractedLinkCandidate[] = [];

  for (const c of candidates) {
    if (c.kind === 'tiktok_video' || c.kind === 'youtube_video') {
      socialLinks.push(c);
      continue;
    }
    if (c.kind === 'rejected' || !c.normalizedUrl) {
      audit.push({
        candidate: c,
        status: 'rejected',
        reason: c.rejectReason ?? 'Link ditolak.',
      });
      continue;
    }
    if (c.untrusted && !allowViewer) {
      audit.push({
        candidate: c,
        status: 'skipped',
        reason: 'Komentar penonton biasa dilewati otomatis demi keamanan (rawan link palsu).',
      });
      continue;
    }
    probeQueue.push(c);
  }

  let winner: VerifiedCandidateResult | null = null;
  let probesRun = 0;

  for (const c of probeQueue) {
    if (winner) {
      audit.push({
        candidate: c,
        status: 'skipped',
        reason: 'Tersedia sebagai alternatif (kandidat prioritas lebih tinggi sudah terverifikasi).',
      });
      continue;
    }
    if (probesRun >= maxProbes) {
      audit.push({
        candidate: c,
        status: 'skipped',
        reason: `Batas verifikasi (${maxProbes} kandidat) tercapai.`,
      });
      continue;
    }

    probesRun++;
    try {
      const check = await verifier(c.normalizedUrl!, c);
      if (check.ok) {
        const res: VerifiedCandidateResult = {
          candidate: c,
          status: 'verified',
          preview: check.preview,
          resolvedUrl: check.resolvedUrl ?? c.normalizedUrl!,
        };
        winner = res;
        audit.push(res);
      } else {
        audit.push({
          candidate: c,
          status: 'failed',
          reason: check.reason ?? 'Link gagal diverifikasi atau preset sudah dihapus.',
        });
      }
    } catch (err) {
      audit.push({
        candidate: c,
        status: 'failed',
        reason: err instanceof Error ? err.message : 'Gagal menghubungi server verifikasi.',
      });
    }
  }

  const failedCount = audit.filter((a) => a.status === 'failed').length;
  const rejectedCount = audit.filter((a) => a.status === 'rejected').length;

  let summary: string;
  if (winner) {
    const srcLabel = SOURCE_LABELS_ID[winner.candidate.source];
    const extras: string[] = [];
    if (failedCount > 0) extras.push(`${failedCount} link rusak/mati dilewati`);
    if (rejectedCount > 0) extras.push(`${rejectedCount} link asing/palsu ditolak`);
    summary =
      extras.length > 0
        ? `Link valid ditemukan dari ${srcLabel} (${extras.join(', ')}).`
        : `Link valid ditemukan dari ${srcLabel}.`;
  } else if (socialLinks.length > 0) {
    summary = 'Terdeteksi link TikTok/YouTube — perlu ekstraksi metadata/komentar dari server lokal.';
  } else {
    summary = 'Tidak ditemukan link Alight Motion yang valid.';
  }

  return {
    winner,
    socialLinks,
    audit,
    summary,
  };
}
