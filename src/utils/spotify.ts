import type {
  ImportedTrackDraft,
  MuseumKind,
  SpotifyArtistProfile,
  SpotifyAuthConfig,
  SpotifyPlaylistSummary,
  SpotifyTrackSearchResult,
} from '../types/ost';
import { clearPkceSession, readPkceSession, savePkceSession } from './storage';

const SPOTIFY_SCOPES = 'playlist-read-private playlist-read-collaborative';

export function getRedirectUri(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export function extractSpotifyTrackId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';

  // Direct URI: spotify:track:ID
  const uriMatch = trimmed.match(/spotify:track:([A-Za-z0-9]+)/i);
  if (uriMatch) return uriMatch[1];

  // URL: https://open.spotify.com/(intl-xx/)?track/ID or /embed/track/ID
  const urlMatch = trimmed.match(/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(?:embed\/)?track\/([A-Za-z0-9]+)/i);
  if (urlMatch) return urlMatch[1];

  // Bare 22-char Base62 ID
  if (/^[A-Za-z0-9]{22}$/.test(trimmed)) return trimmed;

  return '';
}

export function extractSpotifyPlaylistId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';

  const uriMatch = trimmed.match(/spotify:playlist:([A-Za-z0-9]+)/i);
  if (uriMatch) return uriMatch[1];

  const urlMatch = trimmed.match(/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(?:embed\/)?playlist\/([A-Za-z0-9]+)/i);
  if (urlMatch) return urlMatch[1];

  if (/^[A-Za-z0-9]{22}$/.test(trimmed)) return trimmed;

  return '';
}

export function buildSpotifyEmbedUrl(trackId: string): string {
  return `https://open.spotify.com/embed/track/${encodeURIComponent(trackId)}?utm_source=generator&theme=0`;
}

export function buildSpotifySearchUrl(title: string, composer: string): string {
  const query = encodeURIComponent(`${title} ${composer}`.trim());
  return `https://open.spotify.com/search/${query}`;
}

export function formatDuration(ms: number | null): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '—';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function isNeedsContext(
  entry: {
    sceneContext: string;
    songMeaning?: string;
    lyrics?: string;
    era?: string;
    makingOfContext: string;
    moods: string[];
    genres: string[];
    instruments: string[];
  },
  kind: MuseumKind = 'ost',
): boolean {
  if (kind === 'classical') {
    return (
      !(entry.era ?? '').trim() ||
      entry.makingOfContext.trim().length < 10 ||
      entry.moods.length === 0 ||
      entry.instruments.length === 0
    );
  }
  if (kind === 'song') {
    return (
      (entry.songMeaning ?? '').trim().length < 10 ||
      entry.makingOfContext.trim().length < 10 ||
      entry.moods.length === 0 ||
      entry.genres.length === 0
    );
  }
  return (
    entry.sceneContext.trim().length < 10 ||
    entry.makingOfContext.trim().length < 10 ||
    entry.moods.length === 0 ||
    entry.instruments.length === 0
  );
}

export function completenessScore(
  entry: {
    sceneContext: string;
    songMeaning?: string;
    lyrics?: string;
    era?: string;
    majorWork?: string;
    keySignature?: string;
    makingOfContext: string;
    soundDescription?: string;
    moods: string[];
    genres: string[];
    instruments: string[];
    composer: string;
    sourceTitle: string;
    spotifyTrackId: string;
  },
  kind: MuseumKind = 'ost',
): number {
  let score = 0;
  if (kind === 'classical') {
    if ((entry.era ?? '').trim()) score += 15;
    if (entry.makingOfContext.trim().length >= 10) score += 20;
    if ((entry.soundDescription ?? '').trim().length >= 10) score += 15;
    if ((entry.keySignature ?? '').trim()) score += 10;
    if (entry.moods.length > 0) score += 10;
    if (entry.genres.length > 0) score += 5;
    if (entry.instruments.length > 0) score += 10;
    if (entry.composer.trim()) score += 5;
    if ((entry.majorWork ?? '').trim()) score += 5;
    if (entry.spotifyTrackId.trim()) score += 5;
    return score;
  }
  if (kind === 'song') {
    if ((entry.songMeaning ?? '').trim().length >= 10) score += 30;
    if (entry.makingOfContext.trim().length >= 10) score += 15;
    if ((entry.soundDescription ?? '').trim().length >= 10) score += 15;
    if (entry.genres.length > 0) score += 10;
    if (entry.moods.length > 0) score += 10;
    if (entry.instruments.length > 0) score += 10;
    if (entry.composer.trim()) score += 5;
    if (entry.spotifyTrackId.trim()) score += 5;
    return score;
  }

  if (entry.sceneContext.trim().length >= 10) score += 20;
  if (entry.makingOfContext.trim().length >= 10) score += 20;
  if ((entry.soundDescription ?? '').trim().length >= 10) score += 15;
  if (entry.moods.length > 0) score += 10;
  if (entry.genres.length > 0) score += 10;
  if (entry.instruments.length > 0) score += 10;
  if (entry.composer.trim()) score += 5;
  if (entry.sourceTitle.trim()) score += 5;
  if (entry.spotifyTrackId.trim()) score += 5;
  return score;
}

/**
 * Fetches public track metadata via Spotify's oEmbed endpoint (no API key required).
 */
export async function fetchTrackOEmbed(trackUrlOrId: string): Promise<{
  title: string;
  authorName: string;
  thumbnailUrl: string;
  trackId: string;
  canonicalUrl: string;
} | null> {
  const trackId = extractSpotifyTrackId(trackUrlOrId);
  if (!trackId) return null;

  const canonicalUrl = `https://open.spotify.com/track/${trackId}`;
  const res = await fetch(
    `https://open.spotify.com/oembed?url=${encodeURIComponent(canonicalUrl)}`,
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    title?: string;
    author_name?: string;
    thumbnail_url?: string;
  };
  return {
    title: data.title ?? 'Untitled Track',
    authorName: data.author_name ?? '',
    thumbnailUrl: data.thumbnail_url ?? '',
    trackId,
    canonicalUrl,
  };
}

/** PKCE helpers for browser-only Spotify OAuth 2.0 */
function generateRandomString(length: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const values = new Uint8Array(length);
  crypto.getRandomValues(values);
  return Array.from(values, (v) => chars[v % chars.length]).join('');
}

async function sha256(plain: string): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  return crypto.subtle.digest('SHA-256', encoder.encode(plain));
}

function base64UrlEncode(input: ArrayBuffer): string {
  const bytes = new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function beginSpotifyPkceLogin(clientId: string): Promise<void> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error('Please enter your Spotify Developer Client ID first.');
  }

  const verifier = generateRandomString(64);
  const state = generateRandomString(16);
  const hashed = await sha256(verifier);
  const challenge = base64UrlEncode(hashed);

  savePkceSession(verifier, state);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cleanId,
    scope: SPOTIFY_SCOPES,
    redirect_uri: getRedirectUri(),
    state,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });

  window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
}

export async function finishSpotifyPkceCallback(
  clientId: string,
): Promise<SpotifyAuthConfig | null> {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const returnedState = url.searchParams.get('state');
  const error = url.searchParams.get('error');

  if (!code && !error) return null;

  // Clean query params so refresh doesn't retry the code
  const cleanUrl = `${url.origin}${url.pathname}${url.hash}`;
  window.history.replaceState({}, document.title, cleanUrl);

  if (error) {
    clearPkceSession();
    throw new Error(`Spotify authorization was declined: ${error}`);
  }

  const { verifier, state } = readPkceSession();
  clearPkceSession();

  if (!verifier || (state && returnedState && state !== returnedState)) {
    throw new Error('Spotify login session mismatch. Please try connecting again.');
  }

  const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId.trim(),
      grant_type: 'authorization_code',
      code: code!,
      redirect_uri: getRedirectUri(),
      code_verifier: verifier,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Spotify token exchange failed (${tokenRes.status}): ${errText}`);
  }

  const tokenData = (await tokenRes.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
  };

  let userDisplayName: string | undefined;
  let userImage: string | undefined;

  try {
    const profileRes = await fetch('https://api.spotify.com/v1/me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (profileRes.ok) {
      const profile = (await profileRes.json()) as {
        display_name?: string;
        images?: Array<{ url: string }>;
      };
      userDisplayName = profile.display_name;
      userImage = profile.images?.[0]?.url;
    }
  } catch {
    // Non-fatal
  }

  return {
    clientId: clientId.trim(),
    accessToken: tokenData.access_token,
    expiresAt: Date.now() + tokenData.expires_in * 1000,
    refreshToken: tokenData.refresh_token,
    userDisplayName,
    userImage,
  };
}

export async function refreshSpotifyToken(auth: SpotifyAuthConfig): Promise<SpotifyAuthConfig> {
  if (!auth.refreshToken) {
    throw new Error('Spotify session expired. Please reconnect your account.');
  }

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: auth.refreshToken,
      client_id: auth.clientId,
    }),
  });

  if (!res.ok) {
    throw new Error('Spotify session expired. Please reconnect your account.');
  }

  const data = (await res.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string;
  };

  return {
    ...auth,
    accessToken: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
    refreshToken: data.refresh_token ?? auth.refreshToken,
  };
}

export async function getValidSpotifyToken(
  auth: SpotifyAuthConfig | null | undefined,
  onUpdateAuth?: (auth: SpotifyAuthConfig | null) => void,
): Promise<string> {
  if (!auth?.accessToken) {
    throw new Error('Please connect your Spotify account first.');
  }
  if (Date.now() < auth.expiresAt - 60_000) {
    return auth.accessToken;
  }
  const refreshed = await refreshSpotifyToken(auth);
  onUpdateAuth?.(refreshed);
  return refreshed.accessToken;
}

export class SpotifyApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'SpotifyApiError';
    this.status = status;
  }
}

export function getPrimaryArtistName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return '';
  // Spotify joins multiple artists with ", ". Split on explicit multi-artist separators
  // while preserving band names containing "&" or "+" (e.g. "Simon & Garfunkel").
  const first = trimmed
    .split(/\s*(?:,|;|\bfeat\.?|\bft\.?|\bfeaturing\b|\s[x×]\s)\s*/i)[0]
    ?.trim();
  return first || trimmed;
}

function normalizeArtistMatch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export async function fetchSpotifyArtistProfile(
  accessToken: string,
  artistName: string,
  options?: { signal?: AbortSignal },
): Promise<SpotifyArtistProfile | null> {
  const primary = getPrimaryArtistName(artistName);
  if (!primary || primary.toLowerCase().startsWith('unknown')) return null;

  const params = new URLSearchParams({
    q: primary,
    type: 'artist',
    limit: '5',
  });

  const res = await fetch(`https://api.spotify.com/v1/search?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: options?.signal,
  });

  if (!res.ok) {
    const errDetail = await readSpotifyErrorMessage(res);
    if (res.status === 401) {
      throw new SpotifyApiError('Spotify session expired. Please reconnect your account.', 401);
    }
    if (res.status === 429) {
      throw new SpotifyApiError(
        `Spotify rate limit reached${errDetail ? `: ${errDetail}` : '. Please wait a moment and try again.'}`,
        429,
      );
    }
    throw new SpotifyApiError(
      `Spotify artist search failed (${res.status})${errDetail ? `: ${errDetail}` : ''}.`,
      res.status,
    );
  }

  const data = (await res.json()) as {
    artists?: {
      items?: Array<{
        id?: string;
        name?: string;
        genres?: string[];
        external_urls?: { spotify?: string };
        images?: Array<{ url: string; width?: number; height?: number }>;
      } | null>;
    };
  };

  const items = (data.artists?.items ?? []).filter(
    (a): a is NonNullable<typeof a> => Boolean(a && a.id && a.name),
  );
  if (items.length === 0) return null;

  const targetNorm = normalizeArtistMatch(primary);
  const exact = items.find((a) => normalizeArtistMatch(a.name ?? '') === targetNorm);
  const close = items.find((a) => {
    const candNorm = normalizeArtistMatch(a.name ?? '');
    return candNorm.includes(targetNorm) || targetNorm.includes(candNorm);
  });
  const picked = exact ?? close ?? items[0];

  const images = picked.images ?? [];
  // Prefer a medium-high resolution square/portrait image (~300–640px) for crisp avatars
  const preferredImage =
    images.find((img) => (img.width ?? 0) >= 250 && (img.width ?? 0) <= 640) ??
    images[0] ??
    null;

  return {
    name: picked.name ?? primary,
    spotifyId: picked.id!,
    imageUrl: preferredImage?.url ?? '',
    spotifyUrl: picked.external_urls?.spotify ?? `https://open.spotify.com/artist/${picked.id}`,
    genres: Array.isArray(picked.genres) ? picked.genres.slice(0, 4) : [],
  };
}

export async function searchSpotifyTracks(
  accessToken: string,
  query: string,
  options?: { limit?: number; signal?: AbortSignal },
): Promise<SpotifyTrackSearchResult[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];

  // Spotify Development / Personal Tier (Feb 2026+) caps /v1/search limit at 10
  const limit = Math.max(1, Math.min(10, options?.limit ?? 10));
  const params = new URLSearchParams({
    q: cleanQuery,
    type: 'track',
    limit: String(limit),
  });

  const res = await fetch(`https://api.spotify.com/v1/search?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: options?.signal,
  });

  if (!res.ok) {
    const errDetail = await readSpotifyErrorMessage(res);
    if (res.status === 401) {
      throw new Error('Spotify session expired. Please reconnect your account.');
    }
    if (res.status === 429) {
      throw new Error(
        `Spotify rate or quota limit reached${errDetail ? `: ${errDetail}` : '. Please wait a moment and try again.'}`,
      );
    }
    throw new Error(
      `Spotify search failed (${res.status})${errDetail ? `: ${errDetail}` : ''}.`,
    );
  }

  const data = (await res.json()) as {
    tracks?: {
      items?: Array<{
        id?: string;
        name?: string;
        duration_ms?: number;
        preview_url?: string | null;
        external_urls?: { spotify?: string };
        artists?: Array<{ name: string }>;
        album?: {
          name?: string;
          release_date?: string;
          images?: Array<{ url: string }>;
        };
      } | null>;
    };
  };

  const results: SpotifyTrackSearchResult[] = [];
  for (const t of data.tracks?.items ?? []) {
    if (!t || !t.id || !t.name) continue;
    const yearMatch = t.album?.release_date?.match(/^(\d{4})/);
    const images = t.album?.images ?? [];
    results.push({
      id: t.id,
      title: t.name,
      composer: (t.artists ?? []).map((a) => a.name).join(', '),
      album: t.album?.name ?? '',
      year: yearMatch ? parseInt(yearMatch[1], 10) : null,
      durationMs: t.duration_ms ?? null,
      artworkUrl: images[0]?.url ?? images[1]?.url ?? '',
      spotifyUrl: t.external_urls?.spotify ?? `https://open.spotify.com/track/${t.id}`,
      previewUrl: t.preview_url ?? null,
    });
  }

  return results;
}

export async function fetchUserPlaylists(
  accessToken: string,
): Promise<SpotifyPlaylistSummary[]> {
  const results: SpotifyPlaylistSummary[] = [];
  let nextUrl: string | null = 'https://api.spotify.com/v1/me/playlists?limit=50';

  while (nextUrl && results.length < 150) {
    const res = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      throw new Error(`Could not load playlists (${res.status}).`);
    }
    const data = (await res.json()) as {
      items: Array<{
        id: string;
        name: string;
        description?: string;
        images?: Array<{ url: string }>;
        owner?: { display_name?: string };
        /** Spotify Feb 2026+ API renamed `tracks` to `items` */
        items?: { total?: number; href?: string };
        tracks?: { total?: number; href?: string };
      } | null>;
      next: string | null;
    };

    for (const item of data.items) {
      if (!item) continue;
      results.push({
        id: item.id,
        name: item.name,
        description: item.description ?? '',
        imageUrl: item.images?.[0]?.url ?? '',
        ownerName: item.owner?.display_name ?? 'Spotify',
        totalTracks: item.items?.total ?? item.tracks?.total ?? 0,
      });
    }
    nextUrl = data.next;
  }

  return results;
}

export function guessSourceTitleFromAlbum(albumName: string): string {
  return albumName
    .replace(/\s*\((?:Original\s+)?(?:Motion\s+Picture|Film|Movie|Game|Television|Series|Anime)?\s*Soundtrack[^)]*\)/gi, '')
    .replace(/\s*\(Music\s+from\s+the\s+Motion\s+Picture[^)]*\)/gi, '')
    .replace(/\s*\(Original\s+Score[^)]*\)/gi, '')
    .replace(/\s*-\s*Original\s+(?:Motion\s+Picture\s+)?Soundtrack.*$/gi, '')
    .replace(/\s*\[(?:Original\s+)?Soundtrack[^\]]*\]/gi, '')
    .replace(/\s*\(Deluxe\s+Edition\)/gi, '')
    .replace(/\s*\(Expanded\s+Edition\)/gi, '')
    .trim();
}

export async function fetchPlaylistTracks(
  accessToken: string,
  playlistIdOrUrl: string,
  existingTrackIds: Set<string>,
  existingTitleComposerKeys: Set<string>,
): Promise<{ playlistName: string; tracks: ImportedTrackDraft[] }> {
  const playlistId = extractSpotifyPlaylistId(playlistIdOrUrl);
  if (!playlistId) {
    throw new Error('Please provide a valid Spotify playlist URL or ID.');
  }

  const metaRes = await fetch(
    `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}?fields=name,items.total,tracks.total`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!metaRes.ok) {
    const errDetail = await readSpotifyErrorMessage(metaRes);
    throw new Error(
      `Could not access playlist (${metaRes.status})${errDetail ? `: ${errDetail}` : ''}. Note: Spotify Development Mode only allows reading playlists you own or collaborate on.`,
    );
  }
  const meta = (await metaRes.json()) as { name?: string };
  const playlistName = meta.name || 'Spotify Playlist';

  const tracks: ImportedTrackDraft[] = [];
  // Spotify Feb 2026+ API replaced /playlists/{id}/tracks with /playlists/{id}/items
  let nextUrl: string | null =
    `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/items?limit=100`;
  let usedLegacyFallback = false;

  while (nextUrl && tracks.length < 300) {
    let res = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    // Fallback to legacy /tracks only if /items returns 404 (older API proxies)
    if (!res.ok && res.status === 404 && !usedLegacyFallback && nextUrl.includes('/items?')) {
      usedLegacyFallback = true;
      nextUrl = `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100`;
      res = await fetch(nextUrl, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
    }

    if (!res.ok) {
      const errDetail = await readSpotifyErrorMessage(res);
      const hint =
        res.status === 403
          ? ' Spotify Development Mode restricts playlist reads to playlists you own or collaborate on (try Exportify CSV or Paste Track Links for playlists owned by others).'
          : '';
      throw new Error(
        `Failed to fetch playlist tracks (${res.status})${errDetail ? `: ${errDetail}` : ''}.${hint}`,
      );
    }

    interface SpotifyTrackPayload {
      id?: string;
      type?: string;
      name?: string;
      duration_ms?: number;
      external_urls?: { spotify?: string };
      artists?: Array<{ name: string }>;
      album?: {
        name?: string;
        release_date?: string;
        images?: Array<{ url: string }>;
      };
    }

    const page = (await res.json()) as {
      items?: Array<{
        item?: SpotifyTrackPayload | null;
        track?: SpotifyTrackPayload | null;
      }>;
      next?: string | null;
    };

    for (const entry of page.items ?? []) {
      const t = entry.item ?? entry.track;
      if (!t || !t.id || !t.name) continue;
      // Skip podcast episodes if present in mixed playlists
      if (t.type === 'episode') continue;

      const composer = (t.artists ?? []).map((a) => a.name).join(', ');
      const albumName = t.album?.name ?? '';
      const yearMatch = t.album?.release_date?.match(/^(\d{4})/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : null;
      const key = `${t.name.toLowerCase()}::${composer.toLowerCase()}`;
      const isDuplicate =
        existingTrackIds.has(t.id) || existingTitleComposerKeys.has(key);

      tracks.push({
        tempId: `${t.id}-${tracks.length}`,
        title: t.name,
        composer,
        album: albumName,
        sourceTitle: guessSourceTitleFromAlbum(albumName),
        year,
        durationMs: t.duration_ms ?? null,
        artworkUrl: t.album?.images?.[0]?.url ?? '',
        spotifyTrackId: t.id,
        spotifyUrl: t.external_urls?.spotify ?? `https://open.spotify.com/track/${t.id}`,
        playlistSource: playlistName,
        isDuplicate,
        selected: !isDuplicate,
      });
    }

    nextUrl = page.next ?? null;
  }

  return { playlistName, tracks };
}

async function readSpotifyErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } | string };
    if (typeof body?.error === 'string') return body.error;
    if (body?.error?.message) return body.error.message;
  } catch {
    // ignore non-JSON body
  }
  return '';
}
