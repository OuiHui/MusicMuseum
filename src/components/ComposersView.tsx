import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Disc3,
  ExternalLink,
  Play,
  RefreshCw,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ComposerWikiInfo,
  MuseumKind,
  OstEntry,
  SpotifyArtistProfile,
  SpotifyAuthConfig,
} from '../types/ost';
import {
  clearCachedArtistProfiles,
  clearCachedComposerInfos,
  fetchComposerWikiInfo,
  getCacheKeyForArtist,
  getInitials,
  loadCachedArtistProfiles,
  loadCachedComposerInfos,
  saveCachedArtistProfile,
  saveCachedComposerInfo,
} from '../utils/artistInfo';
import {
  SpotifyApiError,
  fetchSpotifyArtistProfile,
  formatDuration,
  getValidSpotifyToken,
} from '../utils/spotify';
import { ArtworkPoster } from './ArtworkPoster';

type GroupSort = 'tracks' | 'alpha' | 'duration';

interface ComposersViewProps {
  entries: OstEntry[];
  museumKind?: MuseumKind;
  spotifyAuth?: SpotifyAuthConfig | null;
  onUpdateSpotifyAuth?: (auth: SpotifyAuthConfig | null) => void;
  onOpenSpotifyConnect?: () => void;
  previewingEntryId?: string | null;
  onPreview?: (entry: OstEntry) => void;
  onOpen: (entry: OstEntry) => void;
  onDelete: (id: string) => void;
  onFilterComposer: (composer: string) => void;
}

interface CreatorGroup {
  composer: string;
  cacheKey: string;
  items: OstEntry[];
  moods: string[];
  genres: string[];
  instruments: string[];
  eras: string[];
  totalMs: number;
  yearSpan: string;
  accentHue: number;
}

interface CreatorAvatarProps {
  imageUrl?: string;
  name: string;
  accentHue: number;
  shape: 'circle' | 'portrait';
  href?: string;
  showSpotifyBadge?: boolean;
}

const CreatorAvatar: React.FC<CreatorAvatarProps> = ({
  imageUrl,
  name,
  accentHue,
  shape,
  href,
  showSpotifyBadge = false,
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [imageUrl]);

  const hasImage = Boolean(imageUrl && !failed);
  const h1 = accentHue;
  const h2 = (accentHue + 34) % 360;

  const inner = (
    <div
      className={`creator-avatar ${shape === 'circle' ? 'circle' : 'portrait'} ${hasImage ? 'has-image' : ''}`}
      style={
        hasImage
          ? undefined
          : {
              background: `
                radial-gradient(circle at 28% 22%, hsla(${h1}, 55%, 44%, 0.45), transparent 62%),
                linear-gradient(150deg, hsl(${h1}, 24%, 19%) 0%, hsl(${h2}, 18%, 10%) 100%)
              `,
            }
      }
    >
      {hasImage ? (
        <img
          src={imageUrl}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="creator-avatar-initials">{getInitials(name)}</span>
      )}
      {showSpotifyBadge && hasImage && (
        <span className="creator-spotify-badge" title="Photo from Spotify" aria-hidden="true">
          <Disc3 size={11} />
        </span>
      )}
    </div>
  );

  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className={`creator-avatar-link ${shape}`}
        title={`Open ${name} on ${showSpotifyBadge ? 'Spotify' : 'Wikipedia'}`}
      >
        {inner}
      </a>
    );
  }

  return inner;
};

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<boolean>,
): Promise<void> {
  let index = 0;
  let stopped = false;

  const runNext = async () => {
    while (!stopped && index < items.length) {
      const current = items[index++];
      const shouldContinue = await worker(current);
      if (!shouldContinue) {
        stopped = true;
        return;
      }
    }
  };

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runNext());
  await Promise.all(workers);
}

export const ComposersView: React.FC<ComposersViewProps> = ({
  entries,
  museumKind = 'ost',
  spotifyAuth = null,
  onUpdateSpotifyAuth,
  onOpenSpotifyConnect,
  previewingEntryId = null,
  onPreview,
  onOpen,
  onDelete,
  onFilterComposer,
}) => {
  const isSong = museumKind === 'song';
  const isClassical = museumKind === 'classical';

  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<GroupSort>('tracks');
  const [expandedBios, setExpandedBios] = useState<Record<string, boolean>>({});
  const [artistProfiles, setArtistProfiles] = useState<Record<string, SpotifyArtistProfile | null>>(
    () => loadCachedArtistProfiles(),
  );
  const [composerInfos, setComposerInfos] = useState<Record<string, ComposerWikiInfo | null>>(() =>
    loadCachedComposerInfos(),
  );
  const [loadingArtistKeys, setLoadingArtistKeys] = useState<Record<string, boolean>>({});
  const [loadingWikiKeys, setLoadingWikiKeys] = useState<Record<string, boolean>>({});
  const [spotifyError, setSpotifyError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const attemptedSpotifyRef = useRef<Set<string>>(new Set());
  const attemptedWikiRef = useRef<Set<string>>(new Set());

  const groups = useMemo<CreatorGroup[]>(() => {
    const map = new Map<string, OstEntry[]>();
    for (const entry of entries) {
      const key = entry.composer.trim() || (isSong ? 'Unknown Artist' : 'Unknown Composer');
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }

    return Array.from(map.entries()).map(([composer, items]) => {
      const moods = Array.from(new Set(items.flatMap((i) => i.moods))).slice(0, 4);
      const genres = Array.from(new Set(items.flatMap((i) => i.genres))).slice(0, 3);
      const instruments = Array.from(new Set(items.flatMap((i) => i.instruments))).slice(0, 4);
      const eras = Array.from(
        new Set(items.map((i) => (i.era ?? '').trim()).filter(Boolean)),
      ).slice(0, 2);
      const totalMs = items.reduce((sum, i) => sum + (i.durationMs ?? 0), 0);
      const years = items
        .map((i) => i.year)
        .filter((y): y is number => typeof y === 'number' && Number.isFinite(y));
      const minYear = years.length > 0 ? Math.min(...years) : null;
      const maxYear = years.length > 0 ? Math.max(...years) : null;
      const yearSpan =
        minYear && maxYear ? (minYear === maxYear ? `${minYear}` : `${minYear}–${maxYear}`) : '';
      const sortedItems = [...items].sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
      const accentHue = items[0]?.accentHue ?? 36;

      return {
        composer,
        cacheKey: getCacheKeyForArtist(composer),
        items: sortedItems,
        moods,
        genres,
        instruments,
        eras,
        totalMs,
        yearSpan,
        accentHue,
      };
    });
  }, [entries, isSong]);

  const totalDurationMs = useMemo(
    () => entries.reduce((sum, e) => sum + (e.durationMs ?? 0), 0),
    [entries],
  );

  // Deduplicated list of lookup targets (keyed by primary artist/composer name)
  const uniqueTargets = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ cacheKey: string; composer: string }> = [];
    for (const g of groups) {
      if (!g.cacheKey || seen.has(g.cacheKey)) continue;
      if (g.composer.toLowerCase().startsWith('unknown')) continue;
      seen.add(g.cacheKey);
      list.push({ cacheKey: g.cacheKey, composer: g.composer });
    }
    return list;
  }, [groups]);

  // Fetch Spotify artist pictures when connected (primary on Artists page, optional avatar fallback on Composers)
  const isSpotifyConnected = Boolean(spotifyAuth?.accessToken);

  useEffect(() => {
    if (!isSpotifyConnected || !spotifyAuth || uniqueTargets.length === 0) return;

    const missing = uniqueTargets.filter(
      (t) => !(t.cacheKey in artistProfiles) && !attemptedSpotifyRef.current.has(t.cacheKey),
    );
    if (missing.length === 0) return;

    const controller = new AbortController();
    let cancelled = false;

    const run = async () => {
      setSpotifyError(null);
      let token: string;
      try {
        token = await getValidSpotifyToken(spotifyAuth, onUpdateSpotifyAuth);
      } catch (err) {
        if (!cancelled) {
          setSpotifyError(err instanceof Error ? err.message : 'Could not refresh Spotify session.');
        }
        return;
      }

      missing.forEach((t) => attemptedSpotifyRef.current.add(t.cacheKey));
      setLoadingArtistKeys((prev) => {
        const next = { ...prev };
        for (const t of missing) next[t.cacheKey] = true;
        return next;
      });

      await runWithConcurrency(missing, 2, async (target) => {
        if (cancelled || controller.signal.aborted) return false;
        try {
          const profile = await fetchSpotifyArtistProfile(token, target.composer, {
            signal: controller.signal,
          });
          if (cancelled) return false;
          saveCachedArtistProfile(target.composer, profile);
          setArtistProfiles((prev) => ({ ...prev, [target.cacheKey]: profile }));
          return true;
        } catch (err) {
          if (controller.signal.aborted || cancelled) return false;
          if (err instanceof SpotifyApiError && (err.status === 401 || err.status === 429)) {
            // Allow retry later on transient rate limit / auth expiry
            for (const item of missing) {
              if (!(item.cacheKey in artistProfiles)) {
                attemptedSpotifyRef.current.delete(item.cacheKey);
              }
            }
            setSpotifyError(err.message);
            return false;
          }
          // Non-fatal single artist error: skip caching so user can retry via Refresh
          return true;
        } finally {
          if (!cancelled) {
            setLoadingArtistKeys((prev) => {
              const next = { ...prev };
              delete next[target.cacheKey];
              return next;
            });
          }
        }
      });

      if (!cancelled) {
        setLoadingArtistKeys((prev) => {
          const next = { ...prev };
          for (const t of missing) delete next[t.cacheKey];
          return next;
        });
      }
    };

    void run();
    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSpotifyConnected, uniqueTargets, refreshTick]);

  // Fetch Wikipedia composer info on Composers pages (OST & Classical) — no auth required
  useEffect(() => {
    if (isSong || uniqueTargets.length === 0) return;

    const missing = uniqueTargets.filter(
      (t) => !(t.cacheKey in composerInfos) && !attemptedWikiRef.current.has(t.cacheKey),
    );
    if (missing.length === 0) return;

    const controller = new AbortController();
    let cancelled = false;

    const run = async () => {
      missing.forEach((t) => attemptedWikiRef.current.add(t.cacheKey));
      setLoadingWikiKeys((prev) => {
        const next = { ...prev };
        for (const t of missing) next[t.cacheKey] = true;
        return next;
      });

      await runWithConcurrency(missing, 3, async (target) => {
        if (cancelled || controller.signal.aborted) return false;
        try {
          const info = await fetchComposerWikiInfo(
            target.composer,
            museumKind,
            controller.signal,
          );
          if (cancelled) return false;
          saveCachedComposerInfo(target.composer, info);
          setComposerInfos((prev) => ({ ...prev, [target.cacheKey]: info }));
          return true;
        } catch {
          return !controller.signal.aborted && !cancelled;
        } finally {
          if (!cancelled) {
            setLoadingWikiKeys((prev) => {
              const next = { ...prev };
              delete next[target.cacheKey];
              return next;
            });
          }
        }
      });

      if (!cancelled) {
        setLoadingWikiKeys((prev) => {
          const next = { ...prev };
          for (const t of missing) delete next[t.cacheKey];
          return next;
        });
      }
    };

    void run();
    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSong, museumKind, uniqueTargets, refreshTick]);

  const handleRefreshMetadata = () => {
    setSpotifyError(null);
    if (isSong) {
      clearCachedArtistProfiles();
      attemptedSpotifyRef.current.clear();
      setArtistProfiles({});
    } else {
      clearCachedComposerInfos();
      attemptedWikiRef.current.clear();
      setComposerInfos({});
      if (isSpotifyConnected) {
        clearCachedArtistProfiles();
        attemptedSpotifyRef.current.clear();
        setArtistProfiles({});
      }
    }
    setRefreshTick((t) => t + 1);
  };

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? groups.filter((g) => {
          if (g.composer.toLowerCase().includes(q)) return true;
          const wiki = composerInfos[g.cacheKey];
          if (
            wiki &&
            (wiki.description.toLowerCase().includes(q) || wiki.extract.toLowerCase().includes(q))
          ) {
            return true;
          }
          return g.items.some(
            (i) =>
              i.title.toLowerCase().includes(q) ||
              i.album.toLowerCase().includes(q) ||
              i.sourceTitle.toLowerCase().includes(q) ||
              (i.majorWork ?? '').toLowerCase().includes(q),
          );
        })
      : groups;

    return [...list].sort((a, b) => {
      if (sortBy === 'alpha') return a.composer.localeCompare(b.composer);
      if (sortBy === 'duration') return b.totalMs - a.totalMs || a.composer.localeCompare(b.composer);
      return b.items.length - a.items.length || a.composer.localeCompare(b.composer);
    });
  }, [groups, searchQuery, sortBy, composerInfos]);

  const isAnyLoading =
    Object.keys(loadingArtistKeys).length > 0 || Object.keys(loadingWikiKeys).length > 0;

  if (groups.length === 0) {
    return (
      <div className="empty-state">
        <h3>{isSong ? 'No artists archived yet' : 'No composers archived yet'}</h3>
        <p>
          {isSong
            ? 'Add a song or import a Spotify playlist to group tracks by artist.'
            : 'Add a soundtrack or import a Spotify playlist to group tracks by composer.'}
        </p>
      </div>
    );
  }

  return (
    <div className="creators-page">
      {/* Header & Controls */}
      <section className="creators-header" aria-label={isSong ? 'Artists overview' : 'Composers overview'}>
        <div className="creators-header-text">
          <div className="creators-eyebrow">
            {isSong ? 'Artist Directory' : isClassical ? 'Composer Archive' : 'Score Composers'}
          </div>
          <h2 className="creators-title">{isSong ? 'Artists' : 'Composers'}</h2>
          <p className="creators-summary">
            {groups.length} {isSong ? (groups.length === 1 ? 'artist' : 'artists') : groups.length === 1 ? 'composer' : 'composers'}
            {' · '}
            {entries.length} {isSong ? (entries.length === 1 ? 'track' : 'tracks') : entries.length === 1 ? 'exhibit' : 'exhibits'}
            {totalDurationMs > 0 ? ` · ${Math.round(totalDurationMs / 60000)} min total` : ''}
          </p>
        </div>

        <div className="creators-controls">
          <div className="search-box creators-search">
            <Search size={14} />
            <input
              className="search-input"
              placeholder={isSong ? 'Filter artists or songs…' : 'Filter composers, bios, or works…'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear filter"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <select
            className="select-control"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as GroupSort)}
            aria-label={isSong ? 'Sort artists' : 'Sort composers'}
          >
            <option value="tracks">Sort: Most Tracks</option>
            <option value="alpha">Sort: Name (A–Z)</option>
            <option value="duration">Sort: Total Time</option>
          </select>

          <button
            type="button"
            className="btn btn-sm"
            onClick={handleRefreshMetadata}
            disabled={isAnyLoading || (isSong && !isSpotifyConnected)}
            title={
              isSong
                ? 'Refresh Spotify artist pictures'
                : 'Refresh composer biographies & portraits'
            }
          >
            <RefreshCw size={13} className={isAnyLoading ? 'spin-icon' : undefined} />
            Refresh
          </button>
        </div>
      </section>

      {/* Spotify connect banner on Artists page when not authenticated */}
      {isSong && !isSpotifyConnected && (
        <div className="creators-notice">
          <div className="creators-notice-body">
            <Disc3 size={18} className="creators-notice-icon" />
            <div>
              <strong>Load Spotify Artist Pictures</strong>
              <span>
                Connect your Spotify account to automatically display each artist&apos;s profile photo and link.
              </span>
            </div>
          </div>
          {onOpenSpotifyConnect && (
            <button type="button" className="btn btn-spotify btn-sm" onClick={onOpenSpotifyConnect}>
              <Disc3 size={13} /> Connect Spotify
            </button>
          )}
        </div>
      )}

      {/* Non-blocking Spotify error hint */}
      {spotifyError && (
        <div className="creators-notice error">
          <div className="creators-notice-body">
            <Disc3 size={16} />
            <span>{spotifyError}</span>
          </div>
          {onOpenSpotifyConnect && (
            <button type="button" className="btn btn-sm" onClick={onOpenSpotifyConnect}>
              Reconnect
            </button>
          )}
        </div>
      )}

      {filteredGroups.length === 0 ? (
        <div className="empty-state">
          <h3>No matches found</h3>
          <p>Try a different search term or clear your filter.</p>
          <button type="button" className="btn btn-sm" onClick={() => setSearchQuery('')}>
            Clear Search
          </button>
        </div>
      ) : (
        <div className={`composers-grid ${isSong ? 'artists-grid' : ''}`}>
          {filteredGroups.map((group) => {
            const { composer, cacheKey, items, moods, genres, instruments, eras, totalMs, yearSpan, accentHue } =
              group;
            const spotifyProfile = artistProfiles[cacheKey] ?? null;
            const wikiInfo = !isSong ? composerInfos[cacheKey] ?? null : null;
            const isLoadingBio = !isSong && Boolean(loadingWikiKeys[cacheKey]);

            const avatarImageUrl = isSong
              ? spotifyProfile?.imageUrl
              : wikiInfo?.imageUrl || spotifyProfile?.imageUrl;
            const avatarHref = isSong
              ? spotifyProfile?.spotifyUrl
              : wikiInfo?.wikipediaUrl || spotifyProfile?.spotifyUrl;
            const avatarUsesSpotify =
              isSong || (!wikiInfo?.imageUrl && Boolean(spotifyProfile?.imageUrl));

            const bioText = wikiInfo?.extract ?? '';
            const isBioLong = bioText.length > 210;
            const isExpanded = Boolean(expandedBios[cacheKey]);

            return (
              <section
                key={composer}
                className={`composer-card ${isSong ? 'artist-card' : 'composer-profile-card'}`}
              >
                <div
                  className="composer-card-ambient"
                  style={{
                    background: `radial-gradient(ellipse 85% 90% at 0% 0%, hsla(${accentHue}, 52%, 40%, 0.2), transparent 62%)`,
                  }}
                />

                <div className="composer-card-head">
                  <CreatorAvatar
                    imageUrl={avatarImageUrl}
                    name={composer}
                    accentHue={accentHue}
                    shape={isSong ? 'circle' : 'portrait'}
                    href={avatarHref}
                    showSpotifyBadge={avatarUsesSpotify}
                  />

                  <div className="composer-head-info">
                    <div className="composer-head-top">
                      <div style={{ minWidth: 0 }}>
                        <h3 className="composer-name">{composer}</h3>
                        {!isSong && wikiInfo?.description && (
                          <p className="composer-wiki-desc">{wikiInfo.description}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm composer-view-btn"
                        onClick={() => onFilterComposer(composer)}
                      >
                        View Tracks
                      </button>
                    </div>

                    <div className="composer-meta">
                      <span>
                        {items.length} {isSong ? (items.length === 1 ? 'Track' : 'Tracks') : items.length === 1 ? 'Exhibit' : 'Exhibits'}
                      </span>
                      {totalMs > 0 && <span>{formatDuration(totalMs)}</span>}
                      {yearSpan && <span>{yearSpan}</span>}
                    </div>

                    <div className="composer-links-row">
                      {spotifyProfile?.spotifyUrl && (
                        <a
                          href={spotifyProfile.spotifyUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="creator-ext-link spotify"
                        >
                          <Disc3 size={11} /> Spotify
                          <ExternalLink size={10} />
                        </a>
                      )}
                      {!isSong && wikiInfo?.wikipediaUrl && (
                        <a
                          href={wikiInfo.wikipediaUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="creator-ext-link"
                        >
                          Wikipedia
                          <ExternalLink size={10} />
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* Pulled Composer Bio Plaque (OST & Classical pages) */}
                {!isSong && (isLoadingBio || bioText) && (
                  <div className="composer-bio-plaque">
                    {isLoadingBio ? (
                      <div className="composer-bio-skeleton" aria-label="Loading composer information">
                        <div className="skeleton-line" style={{ width: '92%' }} />
                        <div className="skeleton-line" style={{ width: '86%' }} />
                        <div className="skeleton-line" style={{ width: '58%' }} />
                      </div>
                    ) : (
                      <>
                        <p className={`composer-bio-text ${isExpanded ? 'expanded' : ''}`}>
                          {bioText}
                        </p>
                        {isBioLong && (
                          <button
                            type="button"
                            className="composer-bio-toggle"
                            onClick={() =>
                              setExpandedBios((prev) => ({
                                ...prev,
                                [cacheKey]: !prev[cacheKey],
                              }))
                            }
                          >
                            {isExpanded ? 'Show less' : 'Read more'}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Track list with album cover thumbnails */}
                <div className="composer-track-list">
                  {items.map((item) => {
                    const subLabel = isClassical
                      ? [
                          item.majorWork?.trim() || item.era?.trim() || 'Classical Work',
                          item.year ? `(${item.year})` : '',
                        ]
                          .filter(Boolean)
                          .join(' ')
                      : `${(isSong ? item.album || item.sourceTitle : item.sourceTitle) || 'Untitled'}${
                          item.year ? ` · ${item.year}` : ''
                        }`;
                    const canPreview = Boolean(item.spotifyTrackId && onPreview);
                    const isPreviewing = previewingEntryId === item.id;

                    return (
                      <div
                        key={item.id}
                        className={`composer-track-row ${isPreviewing ? 'previewing' : ''}`}
                      >
                        {canPreview ? (
                          <button
                            type="button"
                            className={`composer-track-cover composer-track-cover-btn ${isPreviewing ? 'previewing' : ''}`}
                            onClick={() => onPreview?.(item)}
                            title={
                              isPreviewing
                                ? `Stop preview of "${item.title}"`
                                : `Preview "${item.title}"`
                            }
                            aria-label={
                              isPreviewing
                                ? `Stop preview of ${item.title}`
                                : `Preview ${item.title}`
                            }
                          >
                            <ArtworkPoster
                              artworkUrl={item.artworkUrl}
                              sourceTitle={isSong ? item.album || item.sourceTitle : item.sourceTitle}
                              title={item.title}
                              accentHue={item.accentHue}
                              showCaption={false}
                            />
                            <span className="composer-cover-overlay" aria-hidden="true">
                              {isPreviewing ? (
                                <Square size={12} fill="currentColor" />
                              ) : (
                                <Play size={14} fill="currentColor" />
                              )}
                            </span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="composer-track-cover"
                            onClick={() => onOpen(item)}
                            tabIndex={-1}
                            aria-hidden="true"
                          >
                            <ArtworkPoster
                              artworkUrl={item.artworkUrl}
                              sourceTitle={isSong ? item.album || item.sourceTitle : item.sourceTitle}
                              title={item.title}
                              accentHue={item.accentHue}
                              showCaption={false}
                            />
                          </button>
                        )}

                        <button
                          type="button"
                          className="composer-track-btn"
                          onClick={() => onOpen(item)}
                        >
                          <div className="composer-track-text">
                            <div className="composer-track-title">{item.title}</div>
                            <div className="composer-track-sub">{subLabel}</div>
                          </div>
                          <div className="composer-track-right">
                            {item.durationMs ? (
                              <span className="composer-track-dur">
                                {formatDuration(item.durationMs)}
                              </span>
                            ) : null}
                            <ChevronRight size={14} style={{ color: 'var(--muted)', flexShrink: 0 }} />
                          </div>
                        </button>

                        <button
                          type="button"
                          className="row-delete-btn composer-row-delete"
                          title="Remove from museum"
                          aria-label={`Remove ${item.title} from museum`}
                          onClick={() => onDelete(item.id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Common Tags Footer */}
                {(eras.length > 0 || moods.length > 0 || genres.length > 0 || instruments.length > 0) && (
                  <div className="composer-tags-row">
                    {isClassical &&
                      eras.map((era) => (
                        <span key={`e-${era}`} className="tag tag-era">
                          {era}
                        </span>
                      ))}
                    {moods.map((m) => (
                      <span key={`m-${m}`} className="tag tag-mood">
                        {m}
                      </span>
                    ))}
                    {isSong &&
                      genres.map((g) => (
                        <span key={`g-${g}`} className="tag tag-genre">
                          {g}
                        </span>
                      ))}
                    {instruments.map((inst) => (
                      <span key={`i-${inst}`} className="tag tag-instrument">
                        {inst}
                      </span>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
