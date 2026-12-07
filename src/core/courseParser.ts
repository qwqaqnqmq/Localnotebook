export interface SubtitleSegment {
  timestampSec: number;
  endSec: number;
  text: string;
}

function parseTimestampToSec(raw: string): number {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  if (parts.length === 2) {
    return Math.floor(parts[0] * 60 + parts[1]);
  }
  return Math.floor(parts[0] || 0);
}

export function formatSeconds(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad(m)}:${pad(rem)}`;
  return `${pad(m)}:${pad(rem)}`;
}

export function parseSubtitleText(content: string): SubtitleSegment[] {
  const normalized = content.replace(/\r\n/g, '\n').replace(/^WEBVTT[^\n]*\n+/, '');
  const blocks = normalized.split(/\n{2,}/);
  const segments: SubtitleSegment[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;

    const [startRaw, endRaw] = lines[timeLineIdx].split('-->').map((s) => s.trim().split(' ')[0]);
    const timestampSec = parseTimestampToSec(startRaw);
    const endSec = parseTimestampToSec(endRaw || startRaw);
    const text = lines
      .slice(timeLineIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .trim();

    if (text) {
      segments.push({ timestampSec, endSec, text });
    }
  }

  return mergeSubtitleSegments(segments, 450);
}

function mergeSubtitleSegments(segments: SubtitleSegment[], maxChars: number): SubtitleSegment[] {
  if (segments.length === 0) return [];
  const merged: SubtitleSegment[] = [];
  let current: SubtitleSegment = { ...segments[0] };

  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    if (current.text.length + 1 + seg.text.length <= maxChars && seg.timestampSec - current.timestampSec <= 120) {
      current.text += ' ' + seg.text;
      current.endSec = seg.endSec;
    } else {
      merged.push(current);
      current = { ...seg };
    }
  }
  merged.push(current);
  return merged;
}

export function buildCourseJumpUrl(baseUrl: string, timestampSec?: number): string {
  if (!baseUrl) return '';
  if (timestampSec === undefined || timestampSec <= 0) return baseUrl;
  try {
    const u = new URL(baseUrl);
    if (u.hostname.includes('bilibili.com')) {
      u.searchParams.set('t', String(Math.floor(timestampSec)));
      return u.toString();
    }
    if (u.hostname.includes('youtube.com') || u.hostname.includes('youtu.be')) {
      u.searchParams.set('t', `${Math.floor(timestampSec)}s`);
      return u.toString();
    }
    return baseUrl;
  } catch {
    return baseUrl;
  }
}

export function extractYouTubeVideoId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace('/', '') || null;
    }
    if (u.hostname.includes('youtube.com')) {
      return u.searchParams.get('v');
    }
  } catch {
    return null;
  }
  return null;
}
