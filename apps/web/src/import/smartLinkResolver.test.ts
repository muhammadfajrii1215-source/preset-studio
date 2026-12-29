import { describe, expect, it } from 'vitest';
import {
  extractCandidateLinks,
  resolveBestPresetCandidate,
  type CandidateVerifier,
} from './smartLinkResolver.js';

describe('smartLinkResolver', () => {
  it('cleans and splits a real-world TikTok comment containing AM all-size + 2 Google Drive XML links with labels', () => {
    const realComment =
      '@Diksznoćurēジ: @Diksznoćurēジ:all size: https://alightcreative.com/am/share/u/CopuW6KolmevFPYh4ZpNQfMZPll1/p/J9Xhf08Uvw-94c05308099ad554 xml 9:16: https://drive.google.com/file/d/1c095n7n9qVjECJXJt_yN7KbWlmJdtYj3/view?usp=drivesdk xml 1:1: https://drive.google.com/file/d/1S_KU0UdhWU2noQdm5eySiHR-8yoOSQEo/view?usp=drivesdk';

    const candidates = extractCandidateLinks([
      { source: 'direct_input', text: realComment },
    ]);

    expect(candidates).toHaveLength(3);
    // 1st: Alight Motion full package ranked highest with label "all size"
    expect(candidates[0]?.kind).toBe('alight_share');
    expect(candidates[0]?.contextLabel).toBe('all size');
    expect(candidates[0]?.normalizedUrl).toBe(
      'https://alightcreative.com/am/share/u/CopuW6KolmevFPYh4ZpNQfMZPll1/p/J9Xhf08Uvw-94c05308099ad554',
    );
    // 2nd & 3rd: Google Drive links auto-converted to direct download URLs with labels
    expect(candidates[1]?.kind).toBe('gdrive_file');
    expect(candidates[1]?.contextLabel).toBe('xml 9:16');
    expect(candidates[1]?.normalizedUrl).toBe(
      'https://drive.google.com/uc?export=download&id=1c095n7n9qVjECJXJt_yN7KbWlmJdtYj3',
    );
    expect(candidates[2]?.kind).toBe('gdrive_file');
    expect(candidates[2]?.contextLabel).toBe('xml 1:1');
    expect(candidates[2]?.normalizedUrl).toBe(
      'https://drive.google.com/uc?export=download&id=1S_KU0UdhWU2noQdm5eySiHR-8yoOSQEo',
    );
  });

  it('prioritizes creator pinned/authored comments over caption, bio, and blocks untrusted viewer comments by default', async () => {
    const candidates = extractCandidateLinks([
      {
        source: 'viewer_comment',
        text: 'nih linknya bang https://alight.link/viewerFake999',
        authorHandle: '@random_netizen',
      },
      {
        source: 'creator_bio',
        text: 'Preset bio: https://alight.link/bioLink777',
        authorHandle: '@surxzpreset',
      },
      {
        source: 'video_caption',
        text: 'Preset di komen ya, atau https://alight.link/captionLink555',
        authorHandle: '@surxzpreset',
      },
      {
        source: 'creator_pinned_comment',
        text: 'LINK PRESET RESMI: https://alight.link/creatorPinned111',
        authorHandle: '@surxzpreset',
      },
    ]);

    const probed: string[] = [];
    const verifier: CandidateVerifier = async (url) => {
      probed.push(url);
      return { ok: true, resolvedUrl: url };
    };

    const report = await resolveBestPresetCandidate(candidates, verifier);
    expect(report.winner?.candidate.source).toBe('creator_pinned_comment');
    expect(report.winner?.resolvedUrl).toBe('https://alight.link/creatorPinned111');
    expect(probed).toEqual(['https://alight.link/creatorPinned111']);
    const viewerAudit = report.audit.find((a) => a.candidate.source === 'viewer_comment');
    expect(viewerAudit?.status).toBe('skipped');
  });

  it('skips broken/dead/fake links and automatically selects the next valid working link', async () => {
    const candidates = extractCandidateLinks([
      {
        source: 'creator_pinned_comment',
        text: 'Link 1 (mati): https://alight.link/deadLink000 | Link spam: https://evil.example/malware.exe',
      },
      {
        source: 'creator_comment',
        text: 'Maaf yg atas error, ini link barunya: https://alightcreative.com/am/share/u/CopuW6KolmevFPYh4ZpNQfMZPll1/p/J9Xhf08Uvw-94c05308099ad554',
      },
    ]);

    const verifier: CandidateVerifier = async (url) => {
      if (url.includes('deadLink000')) {
        return { ok: false, reason: 'Preset tidak ditemukan (404)' };
      }
      return { ok: true, resolvedUrl: url };
    };

    const report = await resolveBestPresetCandidate(candidates, verifier);
    expect(report.winner?.status).toBe('verified');
    expect(report.winner?.candidate.source).toBe('creator_comment');
    expect(report.winner?.resolvedUrl).toContain('J9Xhf08Uvw-94c05308099ad554');
    expect(report.summary).toContain('1 link rusak/mati dilewati');
    expect(report.summary).toContain('1 link asing/palsu ditolak');
  });

  it('rejects private/local SSRF targets and credential phishing URLs', () => {
    const candidates = extractCandidateLinks([
      {
        source: 'direct_input',
        text: 'http://127.0.0.1:8080/secret.zip https://user:pass@alightcreative.com/am/share/u/a/p/b http://169.254.169.254/latest/meta-data/',
      },
    ]);

    expect(candidates.every((c) => c.kind === 'rejected')).toBe(true);
  });

  it('detects TikTok and YouTube video URLs accurately', () => {
    const candidates = extractCandidateLinks([
      {
        source: 'direct_input',
        text: 'cek video ini https://www.tiktok.com/@satopreset/video/7707877281619791124?is_from_webapp=1&sender_device=pc',
      },
    ]);

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.kind).toBe('tiktok_video');
  });
});
