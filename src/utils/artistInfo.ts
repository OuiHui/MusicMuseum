import type { ComposerWikiInfo, MuseumKind, SpotifyArtistProfile } from '../types/ost';
import { getPrimaryArtistName } from './spotify';

const ARTIST_PROFILE_CACHE_KEY = 'museum_of_ost_artist_profiles_v1';
const COMPOSER_INFO_CACHE_KEY = 'museum_of_ost_composer_info_v1';

const FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MISSING_TTL_MS = 24 * 60 * 60 * 1000; // 1 day

interface CacheEntry<T> {
  data: T | null;
  cachedAt: number;
}

type CacheMap<T> = Record<string, CacheEntry<T>>;

function normalizeCacheKey(rawName: string): string {
  return getPrimaryArtistName(rawName).trim().toLowerCase();
}

function loadCache<T>(storageKey: string): Record<string, T | null> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as CacheMap<T>;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const out: Record<string, T | null> = {};
    for (const [key, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object' || typeof entry.cachedAt !== 'number') continue;
      const ttl = entry.data ? FOUND_TTL_MS : MISSING_TTL_MS;
      if (now - entry.cachedAt < ttl) {
        out[key] = entry.data ?? null;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function readRawCache<T>(storageKey: string): CacheMap<T> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as CacheMap<T>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCacheEntry<T>(storageKey: string, rawName: string, data: T | null): void {
  const key = normalizeCacheKey(rawName);
  if (!key) return;
  try {
    const existing = readRawCache<T>(storageKey);
    existing[key] = { data, cachedAt: Date.now() };
    localStorage.setItem(storageKey, JSON.stringify(existing));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCacheKeyForArtist(rawName: string): string {
  return normalizeCacheKey(rawName);
}

export function loadCachedArtistProfiles(): Record<string, SpotifyArtistProfile | null> {
  return loadCache<SpotifyArtistProfile>(ARTIST_PROFILE_CACHE_KEY);
}

export function saveCachedArtistProfile(rawName: string, profile: SpotifyArtistProfile | null): void {
  writeCacheEntry<SpotifyArtistProfile>(ARTIST_PROFILE_CACHE_KEY, rawName, profile);
}

export function clearCachedArtistProfiles(): void {
  try {
    localStorage.removeItem(ARTIST_PROFILE_CACHE_KEY);
  } catch {
    // ignore
  }
}

export function loadCachedComposerInfos(): Record<string, ComposerWikiInfo | null> {
  return loadCache<ComposerWikiInfo>(COMPOSER_INFO_CACHE_KEY);
}

export function saveCachedComposerInfo(rawName: string, info: ComposerWikiInfo | null): void {
  writeCacheEntry<ComposerWikiInfo>(COMPOSER_INFO_CACHE_KEY, rawName, info);
}

export function clearCachedComposerInfos(): void {
  try {
    localStorage.removeItem(COMPOSER_INFO_CACHE_KEY);
  } catch {
    // ignore
  }
}

const MUSIC_KEYWORDS =
  /\b(composer|composed|composing|musician|pianist|conductor|violinist|cellist|songwriter|songwriting|music|musical|score|soundtrack|symphon|orchestr|baroque|classical|romantic|opera|operatic|film score|arranger|organist|guitarist|harpist|vocalist|singer|producer|virtuoso|band|duo|record|album|concert|concerto|sonata|nocturne|choir|choral|ensemble|synth|synthesizer|electronic)\b/i;

interface WikiSummaryResponse {
  type?: string;
  title?: string;
  description?: string;
  extract?: string;
  thumbnail?: { source?: string; width?: number; height?: number };
  originalimage?: { source?: string };
  content_urls?: { desktop?: { page?: string } };
}

function isLikelyMusicianSummary(summary: WikiSummaryResponse): boolean {
  if (!summary || summary.type === 'disambiguation') return false;
  if (!summary.extract || summary.extract.trim().length < 25) return false;
  const combined = `${summary.description ?? ''} ${summary.extract}`;
  return MUSIC_KEYWORDS.test(combined);
}

function toComposerWikiInfo(
  rawName: string,
  summary: WikiSummaryResponse,
): ComposerWikiInfo | null {
  if (!summary.title || !summary.extract) return null;
  const imageUrl = summary.thumbnail?.source ?? '';
  const wikipediaUrl =
    summary.content_urls?.desktop?.page ??
    `https://en.wikipedia.org/wiki/${encodeURIComponent(summary.title.replace(/ /g, '_'))}`;

  return {
    name: rawName,
    title: summary.title,
    description: (summary.description ?? '').trim(),
    extract: summary.extract.trim(),
    imageUrl,
    wikipediaUrl,
  };
}

async function fetchWikiSummaryByTitle(
  title: string,
  signal?: AbortSignal,
): Promise<WikiSummaryResponse | null> {
  const slug = encodeURIComponent(title.trim().replace(/ /g, '_'));
  const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) return null;
  return (await res.json()) as WikiSummaryResponse;
}

function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export async function fetchComposerWikiInfo(
  composerName: string,
  museumKind: MuseumKind = 'ost',
  signal?: AbortSignal,
): Promise<ComposerWikiInfo | null> {
  const primary = getPrimaryArtistName(composerName).trim();
  if (!primary || primary.toLowerCase().startsWith('unknown')) return null;

  // 1. Try direct Wikipedia page summary lookup
  const direct = await fetchWikiSummaryByTitle(primary, signal);
  if (direct && isLikelyMusicianSummary(direct)) {
    return toComposerWikiInfo(primary, direct);
  }

  // 2. Fallback to Wikipedia search biased toward composers/musicians
  const searchSuffix = museumKind === 'song' ? 'musician' : 'composer';
  const searchParams = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: `${primary} ${searchSuffix}`,
    srlimit: '5',
    format: 'json',
    origin: '*',
  });

  const searchRes = await fetch(`https://en.wikipedia.org/w/api.php?${searchParams.toString()}`, {
    signal,
  });
  if (!searchRes.ok) return null;

  const searchData = (await searchRes.json()) as {
    query?: {
      search?: Array<{ title?: string; snippet?: string }>;
    };
  };

  const normalizedTarget = stripDiacritics(primary);
  const candidates = (searchData.query?.search ?? []).filter((item) => {
    const title = item.title ?? '';
    if (!title) return false;
    const normTitle = stripDiacritics(title);
    // Keep candidate if title overlaps with the composer name
    const tokens = normalizedTarget.split(/\s+/).filter((t) => t.length >= 3);
    const matchesName =
      normTitle.includes(normalizedTarget) ||
      (tokens.length > 0 && tokens.every((tok) => normTitle.includes(tok)));
    const snippetClean = (item.snippet ?? '').replace(/<[^>]+>/g, ' ');
    return matchesName && (MUSIC_KEYWORDS.test(snippetClean) || MUSIC_KEYWORDS.test(title));
  });

  for (const candidate of candidates.slice(0, 2)) {
    if (!candidate.title) continue;
    const summary = await fetchWikiSummaryByTitle(candidate.title, signal);
    if (summary && isLikelyMusicianSummary(summary)) {
      return toComposerWikiInfo(primary, summary);
    }
  }

  return null;
}

export function getInitials(name: string): string {
  const clean = getPrimaryArtistName(name)
    .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9\s]/g, ' ')
    .trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
