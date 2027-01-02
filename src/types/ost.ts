export type MediaType = 'Film' | 'Series' | 'Anime' | 'Game' | 'Other';
export type MuseumKind = 'ost' | 'classical' | 'song';

export interface MuseumConfig {
  id: string;
  name: string;
  subtitle: string;
  catalogPrefix: string;
  kind: MuseumKind;
  accentHue?: number;
  defaultGenres?: string[];
  createdAt: string;
}

export interface OstEntry {
  id: string;
  /** Which museum this entry belongs to (defaults to 'ost' for legacy entries) */
  museumId?: string;
  catalogNumber: string;
  title: string;
  sourceTitle: string;
  year: number | null;
  composer: string;
  album: string;
  durationMs: number | null;
  artworkUrl: string;
  /** Subtle warm cinema-palette gradient fallback when no cover art URL is set */
  accentHue: number;
  spotifyTrackId: string;
  spotifyUrl: string;
  sceneContext: string;
  sceneTimestamp: string;
  /** Used by lyrical/song museums instead of scene context */
  songMeaning?: string;
  /** Used by lyrical/song museums */
  lyrics?: string;
  /** Used by classical museums (e.g. Baroque, Classical, Romantic) */
  era?: string;
  /** Optional parent work for classical museums (e.g. Symphony No. 9 in D minor, Op. 125) */
  majorWork?: string;
  makingOfContext: string;
  soundDescription: string;
  sheetMusicUrl?: string;
  sheetMusicNote?: string;
  moods: string[];
  genres: string[];
  instruments: string[];
  keySignature: string;
  mediaType: MediaType;
  playlistSource: string;
  createdAt: string;
  updatedAt: string;
}

export type SortField =
  | 'createdAt'
  | 'title'
  | 'sourceTitle'
  | 'composer'
  | 'genre'
  | 'year'
  | 'durationMs'
  | 'catalogNumber'
  | 'completeness';

export type SortDirection = 'asc' | 'desc';

export type ActiveTab = 'exhibition' | 'composers' | 'unannotated';
export type ViewMode = 'gallery' | 'index';

export interface FilterState {
  search: string;
  moods: string[];
  genres: string[];
  instruments: string[];
  composer: string;
  mediaType: MediaType | '';
  era: string;
  needsContextOnly: boolean;
  sortBy: SortField;
  sortDir: SortDirection;
}

export interface SpotifyAuthConfig {
  clientId: string;
  accessToken: string;
  expiresAt: number;
  refreshToken?: string;
  userDisplayName?: string;
  userImage?: string;
}

export interface SpotifyPlaylistSummary {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
  ownerName: string;
  totalTracks: number;
}

export interface SpotifyTrackSearchResult {
  id: string;
  title: string;
  composer: string;
  album: string;
  year: number | null;
  durationMs: number | null;
  artworkUrl: string;
  spotifyUrl: string;
  previewUrl?: string | null;
}

export interface SpotifyArtistProfile {
  name: string;
  spotifyId: string;
  imageUrl: string;
  spotifyUrl: string;
  genres: string[];
}

export interface ComposerWikiInfo {
  name: string;
  title: string;
  description: string;
  extract: string;
  imageUrl: string;
  wikipediaUrl: string;
}

export interface ImportedTrackDraft {
  tempId: string;
  title: string;
  composer: string;
  album: string;
  sourceTitle: string;
  year: number | null;
  durationMs: number | null;
  artworkUrl: string;
  spotifyTrackId: string;
  spotifyUrl: string;
  playlistSource: string;
  isDuplicate: boolean;
  selected: boolean;
}

export interface MuseumExportPayload {
  app: 'Museum of OST';
  version: 1;
  exportedAt: string;
  museums?: MuseumConfig[];
  activeMuseumId?: string;
  entries: OstEntry[];
}
