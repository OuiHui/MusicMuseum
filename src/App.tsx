import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  BookOpen,
  Check,
  ChevronsUpDown,
  Cloud,
  CloudOff,
  Disc3,
  Download,
  Edit3,
  FileJson,
  FileSpreadsheet,
  Inbox,
  KeyRound,
  LayoutGrid,
  List,
  MoreVertical,
  Music,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  UserRound,
  X,
} from 'lucide-react';
import { ArchiveIndexTable } from './components/ArchiveIndexTable';
import { ArtworkPoster } from './components/ArtworkPoster';
import { ComposersView } from './components/ComposersView';
import { ExhibitCard } from './components/ExhibitCard';
import { ExhibitDetailModal } from './components/ExhibitDetailModal';
import { ExhibitEditorModal } from './components/ExhibitEditorModal';
import { ImportModal, type ImportTab } from './components/ImportModal';
import { MuseumManagerModal } from './components/MuseumManagerModal';
import { SpotifyMiniEmbed } from './components/SpotifyMiniEmbed';
import { DEFAULT_MUSEUM, DEFAULT_MUSEUM_ID, SEED_ENTRIES } from './data/seedData';
import type {
  ActiveTab,
  FilterState,
  MediaType,
  MuseumConfig,
  OstEntry,
  SortField,
  SpotifyAuthConfig,
  ViewMode,
} from './types/ost';
import {
  completenessScore,
  finishSpotifyPkceCallback,
  formatDuration,
  isNeedsContext,
} from './utils/spotify';
import {
  deleteRemoteEntry,
  fetchRemoteEntries,
  fetchRemoteMuseums,
  loadAdminToken,
  replaceRemoteEntries,
  saveAdminToken,
  saveRemoteEntry,
  saveRemoteMuseums,
  upsertRemoteEntries,
  type ApiResult,
} from './utils/api';
import {
  ensureDefaultMuseum,
  exportEntriesToCsv,
  exportEntriesToJson,
  getEntryMuseumId,
  getMuseumMonogram,
  loadActiveMuseumId,
  loadEntries,
  loadMuseums,
  loadSpotifyAuth,
  loadSpotlights,
  saveActiveMuseumId,
  saveEntries,
  saveMuseums,
  saveSpotifyAuth,
  saveSpotlights,
} from './utils/storage';

const DEFAULT_FILTERS: FilterState = {
  search: '',
  moods: [],
  genres: [],
  instruments: [],
  composer: '',
  mediaType: '',
  era: '',
  needsContextOnly: false,
  sortBy: 'createdAt',
  sortDir: 'desc',
};

const SORT_LABELS: Record<SortField, string> = {
  createdAt: 'Date Added',
  title: 'Track Title',
  sourceTitle: 'Film / Source',
  composer: 'Composer',
  genre: 'Genre',
  year: 'Release Year',
  durationMs: 'Duration',
  catalogNumber: 'Catalog #',
  completeness: 'Notes Completeness',
};

const MAX_HISTORY = 30;

interface HistorySnapshot {
  entries: OstEntry[];
  label: string;
}

interface EntriesHistory {
  past: HistorySnapshot[];
  future: HistorySnapshot[];
}

export default function App() {
  const [entries, setEntries] = useState<OstEntry[]>(() => loadEntries());
  const [history, setHistory] = useState<EntriesHistory>({ past: [], future: [] });
  const [museums, setMuseums] = useState<MuseumConfig[]>(() => loadMuseums());
  const [activeMuseumId, setActiveMuseumId] = useState<string>(() => loadActiveMuseumId());
  const [spotifyAuth, setSpotifyAuth] = useState<SpotifyAuthConfig | null>(() => loadSpotifyAuth());
  const [activeTab, setActiveTab] = useState<ActiveTab>('exhibition');
  const [viewMode, setViewMode] = useState<ViewMode>('gallery');
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [spotlights, setSpotlights] = useState<Record<string, string>>(() => loadSpotlights());
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [previewEntryId, setPreviewEntryId] = useState<string | null>(null);
  const [editingEntry, setEditingEntry] = useState<OstEntry | null | 'new'>(null);
  const [managingMuseum, setManagingMuseum] = useState<MuseumConfig | null | 'new' | 'closed'>(
    'closed',
  );
  const [importOpen, setImportOpen] = useState(false);
  const [importInitialTab, setImportInitialTab] = useState<ImportTab | undefined>(undefined);
  const [menuOpen, setMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; undo?: () => void } | null>(null);
  const [syncStatus, setSyncStatus] = useState<'connecting' | 'cloud' | 'local' | 'error'>(
    'connecting',
  );
  const [adminProtected, setAdminProtected] = useState(false);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const syncStatusRef = useRef(syncStatus);
  syncStatusRef.current = syncStatus;
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const historyRef = useRef(history);
  historyRef.current = history;

  const activeMuseum = useMemo(
    () => museums.find((m) => m.id === activeMuseumId) ?? museums[0] ?? DEFAULT_MUSEUM,
    [museums, activeMuseumId],
  );
  const isSongMuseum = activeMuseum.kind === 'song';
  const isClassicalMuseum = activeMuseum.kind === 'classical';

  const sortLabels = useMemo<Record<SortField, string>>(
    () => ({
      ...SORT_LABELS,
      sourceTitle: isClassicalMuseum
        ? 'Major Work'
        : isSongMuseum
          ? 'Album / Record'
          : 'Film / Source',
      composer: isSongMuseum ? 'Artist' : 'Composer',
    }),
    [isClassicalMuseum, isSongMuseum],
  );

  const museumCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of entries) {
      const mId = getEntryMuseumId(e);
      counts[mId] = (counts[mId] ?? 0) + 1;
    }
    return counts;
  }, [entries]);

  const museumEntries = useMemo(
    () => entries.filter((e) => getEntryMuseumId(e) === activeMuseum.id),
    [entries, activeMuseum.id],
  );

  const showToast = (message: string, undo?: () => void) => {
    setToast({ message, undo });
  };

  const handleApiWriteResult = <T,>(result: ApiResult<T>, context: string) => {
    if (result.status === 'ok') {
      if (syncStatusRef.current !== 'cloud') setSyncStatus('cloud');
      return;
    }
    if (result.status === 'unavailable') {
      setSyncStatus('local');
      return;
    }
    if (result.status === 'unauthorized') {
      showToast(`Admin key required to ${context} in MongoDB (set in ⋮ menu).`);
      return;
    }
    setSyncStatus('error');
    showToast(`Cloud sync error (${context}): ${result.message}`);
  };

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.undo ? 6000 : 3400);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    saveEntries(entries);
  }, [entries]);

  useEffect(() => {
    saveMuseums(museums);
  }, [museums]);

  useEffect(() => {
    saveActiveMuseumId(activeMuseum.id);
    document.title = activeMuseum.name;
  }, [activeMuseum.id, activeMuseum.name]);

  useEffect(() => {
    saveSpotifyAuth(spotifyAuth);
  }, [spotifyAuth]);

  useEffect(() => {
    saveSpotlights(spotlights);
  }, [spotlights]);

  // Hydrate from MongoDB API when deployed on Vercel (falls back to localStorage on static hosts)
  useEffect(() => {
    let cancelled = false;
    fetchRemoteEntries().then(async (result) => {
      if (cancelled) return;
      if (result.status === 'ok') {
        setSyncStatus('cloud');
        setAdminProtected(Boolean(result.data.adminProtected));
        if (result.data.initialized || result.data.entries.length > 0) {
          setEntries(result.data.entries);
        } else if (!result.data.adminProtected || loadAdminToken()) {
          const seed = loadEntries();
          if (seed.length > 0) {
            const seeded = await replaceRemoteEntries(seed);
            if (!cancelled && seeded.status !== 'ok') {
              handleApiWriteResult(seeded, 'initialize archive');
            }
          }
        }
        const museumRes = await fetchRemoteMuseums();
        if (!cancelled && museumRes.status === 'ok') {
          if (museumRes.data.initialized && museumRes.data.museums.length > 0) {
            setMuseums(ensureDefaultMuseum(museumRes.data.museums));
          } else if (!result.data.adminProtected || loadAdminToken()) {
            const localMuseums = loadMuseums();
            if (localMuseums.length > 1) {
              await saveRemoteMuseums(localMuseums);
            }
          }
        }
      } else if (result.status === 'unavailable') {
        setSyncStatus('local');
      } else if (result.status === 'error') {
        setSyncStatus('error');
        showToast(`Could not reach MongoDB: ${result.message}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Complete Spotify OAuth PKCE redirect callback if present in URL
  useEffect(() => {
    const saved = loadSpotifyAuth();
    if (!saved?.clientId) return;
    finishSpotifyPkceCallback(saved.clientId)
      .then((auth) => {
        if (auth) {
          setSpotifyAuth(auth);
          setImportOpen(true);
          showToast(
            auth.userDisplayName
              ? `Connected to Spotify as ${auth.userDisplayName}`
              : 'Connected to Spotify',
          );
        }
      })
      .catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : 'Spotify authorization failed.');
      });
  }, []);

  const syncEntriesDiff = (prev: OstEntry[], next: OstEntry[], context: string) => {
    if (syncStatusRef.current !== 'cloud') return;
    const prevMap = new Map(prev.map((item) => [item.id, item]));
    const nextIds = new Set(next.map((item) => item.id));
    const deleted = prev.filter((item) => !nextIds.has(item.id));
    const changed = next.filter((item) => prevMap.get(item.id) !== item);

    if (deleted.length === 1 && changed.length === 0) {
      void deleteRemoteEntry(deleted[0].id).then((res) => handleApiWriteResult(res, context));
    } else if (changed.length === 1 && deleted.length === 0) {
      void saveRemoteEntry(changed[0]).then((res) => handleApiWriteResult(res, context));
    } else if (changed.length > 0 || deleted.length > 0) {
      void replaceRemoteEntries(next).then((res) => handleApiWriteResult(res, context));
    }
  };

  const commitEntriesChange = (next: OstEntry[], label: string) => {
    const prev = entriesRef.current;
    const nextHistory: EntriesHistory = {
      past: [...historyRef.current.past.slice(-(MAX_HISTORY - 1)), { entries: prev, label }],
      future: [],
    };
    entriesRef.current = next;
    historyRef.current = nextHistory;
    setEntries(next);
    setHistory(nextHistory);
  };

  const clearEntriesHistory = () => {
    const empty: EntriesHistory = { past: [], future: [] };
    historyRef.current = empty;
    setHistory(empty);
  };

  const handleUndo = () => {
    const { past, future } = historyRef.current;
    if (past.length === 0) return;
    const snapshot = past[past.length - 1];
    const current = entriesRef.current;
    const nextHistory: EntriesHistory = {
      past: past.slice(0, -1),
      future: [{ entries: current, label: snapshot.label }, ...future.slice(0, MAX_HISTORY - 1)],
    };
    entriesRef.current = snapshot.entries;
    historyRef.current = nextHistory;
    setEntries(snapshot.entries);
    setHistory(nextHistory);
    if (selectedEntryId && !snapshot.entries.some((e) => e.id === selectedEntryId)) {
      setSelectedEntryId(null);
    }
    syncEntriesDiff(current, snapshot.entries, 'undo change');
    showToast(`Undid: ${snapshot.label}`);
  };

  const handleRedo = () => {
    const { past, future } = historyRef.current;
    if (future.length === 0) return;
    const snapshot = future[0];
    const current = entriesRef.current;
    const nextHistory: EntriesHistory = {
      past: [...past.slice(-(MAX_HISTORY - 1)), { entries: current, label: snapshot.label }],
      future: future.slice(1),
    };
    entriesRef.current = snapshot.entries;
    historyRef.current = nextHistory;
    setEntries(snapshot.entries);
    setHistory(nextHistory);
    if (selectedEntryId && !snapshot.entries.some((e) => e.id === selectedEntryId)) {
      setSelectedEntryId(null);
    }
    syncEntriesDiff(current, snapshot.entries, 'redo change');
    showToast(`Redid: ${snapshot.label}`);
  };

  // Close menus & modals on Escape / outside click, and support Undo / Redo shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (managingMuseum !== 'closed') {
          setManagingMuseum('closed');
        } else if (editingEntry !== null) {
          setEditingEntry(null);
        } else if (importOpen) {
          setImportOpen(false);
        } else if (selectedEntryId) {
          setSelectedEntryId(null);
        } else if (menuOpen) {
          setMenuOpen(false);
        } else if (switcherOpen) {
          setSwitcherOpen(false);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      const modalBlocksShortcuts =
        editingEntry !== null || managingMuseum !== 'closed' || importOpen;
      if (isTyping || modalBlocksShortcuts) return;

      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && key === 'z' && !e.shiftKey) {
        if (historyRef.current.past.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      } else if (
        (mod && !e.altKey && key === 'z' && e.shiftKey) ||
        (e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && key === 'y')
      ) {
        if (historyRef.current.future.length > 0) {
          e.preventDefault();
          handleRedo();
        }
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onClickOutside);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [managingMuseum, editingEntry, importOpen, selectedEntryId, menuOpen, switcherOpen]);

  // Facets & stats derived from active museum's collection
  const facets = useMemo(() => {
    const moods = new Set<string>();
    const genres = new Set<string>();
    const instruments = new Set<string>();
    const composers = new Set<string>();
    const eras = new Set<string>();
    let totalDurationMs = 0;

    for (const e of museumEntries) {
      e.moods.forEach((m) => moods.add(m));
      e.genres.forEach((g) => genres.add(g));
      e.instruments.forEach((i) => instruments.add(i));
      if (e.composer.trim()) composers.add(e.composer.trim());
      if (e.era?.trim()) eras.add(e.era.trim());
      if (e.durationMs) totalDurationMs += e.durationMs;
    }

    return {
      moods: Array.from(moods).sort((a, b) => a.localeCompare(b)),
      genres: Array.from(genres).sort((a, b) => a.localeCompare(b)),
      instruments: Array.from(instruments).sort((a, b) => a.localeCompare(b)),
      composers: Array.from(composers).sort((a, b) => a.localeCompare(b)),
      eras: Array.from(eras).sort((a, b) => a.localeCompare(b)),
      totalDurationMs,
    };
  }, [museumEntries]);

  const unannotatedEntries = useMemo(
    () => museumEntries.filter((e) => isNeedsContext(e, activeMuseum.kind)),
    [museumEntries, activeMuseum.kind],
  );

  // Spotlight hero selection (per museum)
  const activeSpotlightId = spotlights[activeMuseum.id] ?? '';
  const spotlightEntry = useMemo(() => {
    if (museumEntries.length === 0) return null;
    return museumEntries.find((e) => e.id === activeSpotlightId) ?? museumEntries[0];
  }, [museumEntries, activeSpotlightId]);

  const setActiveSpotlightId = (id: string) => {
    setSpotlights((prev) => ({ ...prev, [activeMuseum.id]: id }));
  };

  const handleSetSpotlight = (id: string) => {
    setActiveSpotlightId(id);
    const target = museumEntries.find((e) => e.id === id);
    if (target) {
      showToast(`Spotlight set to "${target.title}"`);
    }
  };

  const handleNextSpotlight = () => {
    if (!spotlightEntry || museumEntries.length <= 1) return;
    const currentIndex = museumEntries.findIndex((e) => e.id === spotlightEntry.id);
    const nextEntry = museumEntries[(currentIndex + 1) % museumEntries.length];
    setActiveSpotlightId(nextEntry.id);
  };

  // Filtered + sorted collection
  const filteredEntries = useMemo(() => {
    const q = filters.search.trim().toLowerCase();

    const base = museumEntries.filter((e) => {
      if (activeTab === 'unannotated' && !isNeedsContext(e, activeMuseum.kind)) return false;
      if (filters.needsContextOnly && !isNeedsContext(e, activeMuseum.kind)) return false;
      if (!isSongMuseum && !isClassicalMuseum && filters.mediaType && e.mediaType !== filters.mediaType) {
        return false;
      }
      if (
        isClassicalMuseum &&
        filters.era &&
        (e.era ?? '').toLowerCase() !== filters.era.toLowerCase()
      ) {
        return false;
      }
      if (filters.composer && e.composer.toLowerCase() !== filters.composer.toLowerCase()) {
        return false;
      }
      if (
        filters.moods.length > 0 &&
        !filters.moods.every((m) => e.moods.some((em) => em.toLowerCase() === m.toLowerCase()))
      ) {
        return false;
      }
      if (
        filters.genres.length > 0 &&
        !filters.genres.every((g) => e.genres.some((eg) => eg.toLowerCase() === g.toLowerCase()))
      ) {
        return false;
      }
      if (
        filters.instruments.length > 0 &&
        !filters.instruments.every((inst) =>
          e.instruments.some((ei) => ei.toLowerCase() === inst.toLowerCase()),
        )
      ) {
        return false;
      }

      if (q) {
        const haystack = [
          e.catalogNumber,
          e.title,
          e.sourceTitle,
          e.composer,
          e.album,
          e.sceneContext,
          e.songMeaning ?? '',
          e.lyrics ?? '',
          e.era ?? '',
          e.majorWork ?? '',
          e.keySignature,
          e.makingOfContext,
          e.soundDescription ?? '',
          e.playlistSource,
          ...e.moods,
          ...e.genres,
          ...e.instruments,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    const dir = filters.sortDir === 'asc' ? 1 : -1;

    return [...base].sort((a, b) => {
      switch (filters.sortBy) {
        case 'title':
          return a.title.localeCompare(b.title) * dir;
        case 'sourceTitle':
          return (
            (isClassicalMuseum
              ? a.majorWork || a.sourceTitle
              : isSongMuseum
                ? a.album || a.sourceTitle
                : a.sourceTitle
            ).localeCompare(
              isClassicalMuseum
                ? b.majorWork || b.sourceTitle
                : isSongMuseum
                  ? b.album || b.sourceTitle
                  : b.sourceTitle,
            ) * dir
          );
        case 'composer':
          return a.composer.localeCompare(b.composer) * dir;
        case 'genre': {
          const ga = a.genres[0]?.trim() ?? '';
          const gb = b.genres[0]?.trim() ?? '';
          if (!ga && !gb) return a.title.localeCompare(b.title);
          if (!ga) return 1;
          if (!gb) return -1;
          const cmp = ga.localeCompare(gb) * dir;
          return cmp !== 0 ? cmp : a.title.localeCompare(b.title);
        }
        case 'year':
          return ((a.year ?? 0) - (b.year ?? 0)) * dir;
        case 'durationMs':
          return ((a.durationMs ?? 0) - (b.durationMs ?? 0)) * dir;
        case 'catalogNumber':
          return a.catalogNumber.localeCompare(b.catalogNumber, undefined, { numeric: true }) * dir;
        case 'completeness':
          return (
            (completenessScore(a, activeMuseum.kind) - completenessScore(b, activeMuseum.kind)) *
            dir
          );
        case 'createdAt':
        default:
          return a.createdAt.localeCompare(b.createdAt) * dir;
      }
    });
  }, [museumEntries, filters, activeTab, activeMuseum.kind, isSongMuseum, isClassicalMuseum]);

  const selectedEntry = useMemo(
    () => museumEntries.find((e) => e.id === selectedEntryId) ?? null,
    [museumEntries, selectedEntryId],
  );

  const previewEntry = useMemo(
    () =>
      previewEntryId
        ? entries.find((e) => e.id === previewEntryId && Boolean(e.spotifyTrackId)) ?? null
        : null,
    [entries, previewEntryId],
  );

  const handleTogglePreview = (entry: OstEntry) => {
    if (!entry.spotifyTrackId) return;
    setPreviewEntryId((curr) => (curr === entry.id ? null : entry.id));
  };

  const selectedIndexInFiltered = useMemo(
    () => filteredEntries.findIndex((e) => e.id === selectedEntryId),
    [filteredEntries, selectedEntryId],
  );

  const activeFilterCount =
    filters.moods.length +
    filters.genres.length +
    filters.instruments.length +
    (filters.composer ? 1 : 0) +
    (!isSongMuseum && !isClassicalMuseum && filters.mediaType ? 1 : 0) +
    (isClassicalMuseum && filters.era ? 1 : 0) +
    (filters.needsContextOnly ? 1 : 0);

  // Museum switching & CRUD
  const handleSwitchMuseum = (id: string) => {
    setActiveMuseumId(id);
    setSwitcherOpen(false);
    setSelectedEntryId(null);
    setFilters(DEFAULT_FILTERS);
    setActiveTab('exhibition');
  };

  const handleSaveMuseum = (museum: MuseumConfig, isNew: boolean) => {
    const next = isNew
      ? [...museums, museum]
      : museums.map((m) => (m.id === museum.id ? museum : m));
    setMuseums(next);
    if (isNew) {
      setActiveMuseumId(museum.id);
      setActiveTab('exhibition');
      setFilters(DEFAULT_FILTERS);
      setSelectedEntryId(null);
    }
    showToast(isNew ? `Created "${museum.name}"` : `Updated "${museum.name}"`);
    if (syncStatusRef.current === 'cloud') {
      void saveRemoteMuseums(next).then((res) => {
        if (res.status !== 'unavailable') handleApiWriteResult(res, 'save museums');
      });
    }
  };

  const handleDeleteMuseum = (museumId: string) => {
    if (museums.length <= 1 || museumId === DEFAULT_MUSEUM_ID) return;
    const target = museums.find((m) => m.id === museumId);
    const nextMuseums = museums.filter((m) => m.id !== museumId);
    const nextEntries = entries.filter((e) => getEntryMuseumId(e) !== museumId);
    setMuseums(nextMuseums);
    entriesRef.current = nextEntries;
    setEntries(nextEntries);
    clearEntriesHistory();
    if (activeMuseumId === museumId) {
      setActiveMuseumId(nextMuseums[0]?.id ?? DEFAULT_MUSEUM_ID);
      setSelectedEntryId(null);
      setFilters(DEFAULT_FILTERS);
      setActiveTab('exhibition');
    }
    if (target) showToast(`Deleted "${target.name}"`);
    if (syncStatusRef.current === 'cloud') {
      void saveRemoteMuseums(nextMuseums).then((res) => {
        if (res.status !== 'unavailable') handleApiWriteResult(res, 'delete museum');
      });
      void replaceRemoteEntries(nextEntries).then((res) =>
        handleApiWriteResult(res, 'remove museum tracks'),
      );
    }
  };

  // Mutations
  const handleSaveEntry = (entry: OstEntry, isNew: boolean) => {
    const current = entriesRef.current;
    const next = isNew
      ? [entry, ...current]
      : current.map((item) => (item.id === entry.id ? entry : item));
    commitEntriesChange(next, `${isNew ? 'Added' : 'Updated'} "${entry.title}"`);
    showToast(
      isNew ? `Added "${entry.title}" (${entry.catalogNumber})` : `Updated "${entry.title}"`,
      handleUndo,
    );
    if (syncStatusRef.current === 'cloud') {
      void saveRemoteEntry(entry).then((res) => handleApiWriteResult(res, 'save exhibit'));
    }
  };

  const handleDeleteEntry = (id: string) => {
    const current = entriesRef.current;
    const target = current.find((e) => e.id === id);
    if (!target) return;
    const next = current.filter((item) => item.id !== id);
    commitEntriesChange(next, `Removed "${target.title}"`);
    if (selectedEntryId === id) setSelectedEntryId(null);
    if (syncStatusRef.current === 'cloud') {
      void deleteRemoteEntry(id).then((res) => handleApiWriteResult(res, 'delete exhibit'));
    }
    showToast(`Removed "${target.title}" from archive`, handleUndo);
  };

  const handleImportEntries = (newItems: OstEntry[], sourceLabel: string) => {
    const next = [...newItems, ...entriesRef.current];
    commitEntriesChange(
      next,
      `Imported ${newItems.length} track${newItems.length === 1 ? '' : 's'}`,
    );
    setActiveTab('unannotated');
    showToast(
      `Imported ${newItems.length} track${newItems.length === 1 ? '' : 's'} from ${sourceLabel}`,
      handleUndo,
    );
    if (syncStatusRef.current === 'cloud') {
      void upsertRemoteEntries(newItems).then((res) => handleApiWriteResult(res, 'import tracks'));
    }
  };

  const handleQuickAddEntry = (entry: OstEntry) => {
    const next = [entry, ...entriesRef.current];
    commitEntriesChange(next, `Added "${entry.title}"`);
    showToast(`Added "${entry.title}" (${entry.catalogNumber})`, handleUndo);
    if (syncStatusRef.current === 'cloud') {
      void saveRemoteEntry(entry).then((res) => handleApiWriteResult(res, 'add track'));
    }
  };

  const handleReplaceAllEntries = (next: OstEntry[], backupMuseums?: MuseumConfig[]) => {
    if (backupMuseums && backupMuseums.length > 0) {
      const cleanMuseums = ensureDefaultMuseum(backupMuseums);
      setMuseums(cleanMuseums);
      if (!cleanMuseums.some((m) => m.id === activeMuseumId)) {
        setActiveMuseumId(cleanMuseums[0].id);
      }
      entriesRef.current = next;
      setEntries(next);
      clearEntriesHistory();
      if (syncStatusRef.current === 'cloud') {
        void saveRemoteMuseums(cleanMuseums).then((res) => {
          if (res.status !== 'unavailable') handleApiWriteResult(res, 'restore museums');
        });
      }
    } else {
      commitEntriesChange(next, `Restored ${next.length} exhibits`);
    }
    showToast(`Loaded ${next.length} exhibits from backup`);
    if (syncStatusRef.current === 'cloud') {
      void replaceRemoteEntries(next).then((res) => handleApiWriteResult(res, 'restore backup'));
    }
  };

  const toggleFacet = (key: 'moods' | 'genres' | 'instruments', value: string) => {
    setFilters((prev) => {
      const exists = prev[key].includes(value);
      return {
        ...prev,
        [key]: exists ? prev[key].filter((v) => v !== value) : [...prev[key], value],
      };
    });
  };

  const handleFilterTagFromCard = (
    kind: 'mood' | 'genre' | 'instrument' | 'composer',
    value: string,
  ) => {
    if (!value) return;
    setActiveTab('exhibition');
    setFilters((prev) => {
      if (kind === 'composer') {
        return { ...prev, composer: prev.composer === value ? '' : value };
      }
      const key = kind === 'mood' ? 'moods' : kind === 'genre' ? 'genres' : 'instruments';
      const exists = prev[key].includes(value);
      return {
        ...prev,
        [key]: exists ? prev[key].filter((v) => v !== value) : [...prev[key], value],
      };
    });
  };

  const handleTableSort = (field: SortField) => {
    setFilters((prev) => ({
      ...prev,
      sortBy: field,
      sortDir: prev.sortBy === field && prev.sortDir === 'asc' ? 'desc' : 'asc',
    }));
  };

  const handleRestoreSamples = () => {
    setMenuOpen(false);
    if (
      window.confirm(
        'Restore the 8 starter Museum of OST exhibits? Existing entries with the same IDs will be replaced.',
      )
    ) {
      const seedIds = new Set(SEED_ENTRIES.map((s) => s.id));
      const others = entriesRef.current.filter((e) => !seedIds.has(e.id));
      const next = [...others, ...SEED_ENTRIES];
      commitEntriesChange(next, 'Restored starter exhibits');
      showToast('Starter museum exhibits restored', handleUndo);
      if (syncStatusRef.current === 'cloud') {
        void replaceRemoteEntries(next).then((res) =>
          handleApiWriteResult(res, 'restore starter exhibits'),
        );
      }
    }
  };

  const handleClearAll = () => {
    setMenuOpen(false);
    const label = museums.length > 1 ? `from "${activeMuseum.name}"` : 'from your museum';
    if (window.confirm(`Clear every track ${label}? Consider exporting JSON first.`)) {
      const remaining = entriesRef.current.filter((e) => getEntryMuseumId(e) !== activeMuseum.id);
      commitEntriesChange(remaining, `Cleared "${activeMuseum.name}"`);
      showToast(`Cleared "${activeMuseum.name}"`, handleUndo);
      if (syncStatusRef.current === 'cloud') {
        void replaceRemoteEntries(remaining).then((res) => handleApiWriteResult(res, 'clear archive'));
      }
    }
  };

  const handleConfigureAdminToken = () => {
    setMenuOpen(false);
    const current = loadAdminToken();
    const input = window.prompt(
      'Enter your ADMIN_TOKEN passphrase to allow saving changes to MongoDB (leave blank to clear):',
      current,
    );
    if (input === null) return;
    saveAdminToken(input);
    showToast(input.trim() ? 'Admin key saved in this browser.' : 'Admin key cleared.');
  };

  const handlePushLocalToCloud = async () => {
    setMenuOpen(false);
    if (!window.confirm(`Upload all ${entries.length} local exhibits and ${museums.length} museum(s) to MongoDB? This replaces the remote archive.`)) {
      return;
    }
    const res = await replaceRemoteEntries(entries);
    if (res.status === 'ok') {
      await saveRemoteMuseums(museums);
      setSyncStatus('cloud');
      showToast(`Synced ${entries.length} exhibits to MongoDB.`);
    } else {
      handleApiWriteResult(res, 'sync archive');
    }
  };

  const resetFilters = () => setFilters(DEFAULT_FILTERS);

  return (
    <div className={`app-shell ${previewEntry ? 'has-mini-player' : ''}`}>
      {/* Top Bar */}
      <header className="topbar">
        <div className="topbar-inner">
          <div className="museum-switcher" ref={switcherRef}>
            <button
              type="button"
              className="brand brand-switcher-btn"
              onClick={() => setSwitcherOpen((o) => !o)}
              aria-expanded={switcherOpen}
              aria-haspopup="menu"
              title="Switch or add a museum"
            >
              <div className="brand-mark">{getMuseumMonogram(activeMuseum)}</div>
              <div className="brand-text">
                <div className="brand-title-row">
                  <span className="brand-title">{activeMuseum.name}</span>
                  <ChevronsUpDown size={14} className="brand-chevron" />
                </div>
                <div className="brand-subtitle">{activeMuseum.subtitle}</div>
              </div>
            </button>

            {switcherOpen && (
              <div className="switcher-popover" role="menu" aria-label="Switch museum">
                <div className="switcher-label">Your Museums</div>
                <div className="switcher-list">
                  {museums.map((m) => {
                    const isActive = m.id === activeMuseum.id;
                    const count = museumCounts[m.id] ?? 0;
                    return (
                      <div key={m.id} className={`switcher-row ${isActive ? 'active' : ''}`}>
                        <button
                          type="button"
                          className="switcher-item"
                          onClick={() => handleSwitchMuseum(m.id)}
                          role="menuitem"
                        >
                          <div className="switcher-mark">{getMuseumMonogram(m)}</div>
                          <div className="switcher-meta">
                            <div className="switcher-name">
                              <span>{m.name}</span>
                              {isActive && <Check size={13} style={{ color: 'var(--gold-bright)', flexShrink: 0 }} />}
                            </div>
                            <div className="switcher-sub">
                              <span className="switcher-kind-pill">
                                {m.kind === 'ost'
                                  ? 'OST'
                                  : m.kind === 'classical'
                                    ? 'Classical'
                                    : 'Lyrical'}
                              </span>
                              <span>
                                {count} {count === 1 ? 'track' : 'tracks'}
                              </span>
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          className="switcher-edit-btn"
                          title={`Edit ${m.name}`}
                          aria-label={`Edit ${m.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSwitcherOpen(false);
                            setManagingMuseum(m);
                          }}
                        >
                          <Edit3 size={13} />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div className="menu-divider" />
                <button
                  type="button"
                  className="menu-item switcher-add-btn"
                  onClick={() => {
                    setSwitcherOpen(false);
                    setManagingMuseum('new');
                  }}
                >
                  <Plus size={15} /> New Genre Museum
                </button>
              </div>
            )}
          </div>

          <nav className="nav-tabs" aria-label="Museum wings">
            <button
              type="button"
              className={`nav-tab ${activeTab === 'exhibition' ? 'active' : ''}`}
              onClick={() => setActiveTab('exhibition')}
            >
              <BookOpen size={14} /> Exhibition
            </button>
            <button
              type="button"
              className={`nav-tab ${activeTab === 'composers' ? 'active' : ''}`}
              onClick={() => setActiveTab('composers')}
            >
              <UserRound size={14} /> {isSongMuseum ? 'Artists' : 'Composers'}
            </button>
            <button
              type="button"
              className={`nav-tab ${activeTab === 'unannotated' ? 'active' : ''}`}
              onClick={() => setActiveTab('unannotated')}
            >
              <Inbox size={14} /> Queue
              {unannotatedEntries.length > 0 && (
                <span className="nav-badge">{unannotatedEntries.length}</span>
              )}
            </button>
          </nav>

          <div className="topbar-actions">
            <div className="history-btn-group" role="group" aria-label="Undo and redo">
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={handleUndo}
                disabled={history.past.length === 0}
                title={
                  history.past.length > 0
                    ? `Undo: ${history.past[history.past.length - 1].label} (Ctrl+Z)`
                    : 'Undo (Ctrl+Z)'
                }
                aria-label="Undo"
              >
                <Undo2 size={15} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={handleRedo}
                disabled={history.future.length === 0}
                title={
                  history.future.length > 0
                    ? `Redo: ${history.future[0].label} (Ctrl+Y / Ctrl+Shift+Z)`
                    : 'Redo (Ctrl+Y / Ctrl+Shift+Z)'
                }
                aria-label="Redo"
              >
                <Redo2 size={15} />
              </button>
            </div>
            <button
              type="button"
              className="btn btn-spotify btn-sm"
              onClick={() => setImportOpen(true)}
            >
              <Disc3 size={14} /> Import Spotify
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setEditingEntry('new')}
            >
              <Plus size={14} />{' '}
              {isClassicalMuseum ? 'Add Work' : isSongMuseum ? 'Add Song' : 'Add OST'}
            </button>

            <div className="menu-wrapper" ref={menuRef}>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setMenuOpen((o) => !o)}
                title="Archive data & settings"
                aria-expanded={menuOpen}
              >
                <MoreVertical size={17} />
              </button>

              {menuOpen && (
                <div className="menu-popover">
                  <div
                    className="menu-item"
                    style={{ cursor: 'default', opacity: 0.85, fontSize: '0.78rem' }}
                  >
                    {syncStatus === 'cloud' ? (
                      <>
                        <Cloud size={14} style={{ color: 'var(--spotify)' }} /> MongoDB Sync Active
                      </>
                    ) : syncStatus === 'connecting' ? (
                      <>
                        <Cloud size={14} /> Connecting to MongoDB…
                      </>
                    ) : syncStatus === 'error' ? (
                      <>
                        <CloudOff size={14} style={{ color: 'var(--danger)' }} /> MongoDB Sync Error
                      </>
                    ) : (
                      <>
                        <CloudOff size={14} /> Local Storage Mode
                      </>
                    )}
                  </div>
                  {(syncStatus === 'cloud' || syncStatus === 'error') && (
                    <>
                      <button
                        type="button"
                        className="menu-item"
                        onClick={() => void handlePushLocalToCloud()}
                      >
                        <Cloud size={15} /> Push Local to MongoDB
                      </button>
                      {(adminProtected || loadAdminToken()) && (
                        <button
                          type="button"
                          className="menu-item"
                          onClick={handleConfigureAdminToken}
                        >
                          <KeyRound size={15} /> Set Admin Key
                        </button>
                      )}
                    </>
                  )}
                  <div className="menu-divider" />
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setManagingMuseum('new');
                    }}
                  >
                    <Plus size={15} /> New Genre Museum
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setManagingMuseum(activeMuseum);
                    }}
                  >
                    <Edit3 size={15} /> Edit This Museum
                  </button>
                  <div className="menu-divider" />
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      exportEntriesToJson(entries, museums, activeMuseum.id);
                      setMenuOpen(false);
                      showToast('Exported all museums JSON backup');
                    }}
                  >
                    <FileJson size={15} /> Export JSON Backup
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      exportEntriesToCsv(museumEntries, activeMuseum);
                      setMenuOpen(false);
                      showToast(`Exported ${activeMuseum.name} CSV`);
                    }}
                  >
                    <FileSpreadsheet size={15} /> Export CSV Catalog
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setImportOpen(true);
                    }}
                  >
                    <Download size={15} /> Restore / Import File
                  </button>
                  <div className="menu-divider" />
                  {activeMuseum.id === DEFAULT_MUSEUM_ID && (
                    <button type="button" className="menu-item" onClick={handleRestoreSamples}>
                      <RotateCcw size={15} /> Restore Starter Exhibits
                    </button>
                  )}
                  <button type="button" className="menu-item danger" onClick={handleClearAll}>
                    <Trash2 size={15} /> Clear This Museum
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="main-content">
        {/* Featured Exhibition Hero (on main Exhibition tab when no search/filter is active) */}
        {activeTab === 'exhibition' && spotlightEntry && activeFilterCount === 0 && !filters.search && (
          <section className="hero" aria-label="Featured exhibition">
            <div
              className="hero-ambient"
              style={{
                background: `
                  radial-gradient(ellipse 65% 95% at 15% 40%, hsla(${spotlightEntry.accentHue}, 58%, 38%, 0.24), transparent 62%),
                  radial-gradient(ellipse 50% 80% at 85% 50%, hsla(${(spotlightEntry.accentHue + 32) % 360}, 45%, 24%, 0.25), transparent 65%)
                `,
              }}
            />

            <div className="hero-body">
              <div>
                <div className="hero-eyebrow">
                  <span className="hero-dot" />
                  Spotlight · {spotlightEntry.catalogNumber}
                </div>
                <h1 className="hero-title">{spotlightEntry.title}</h1>
                <p className="hero-film">
                  {isClassicalMuseum
                    ? spotlightEntry.majorWork || (spotlightEntry.era ? `${spotlightEntry.era} Era` : '')
                    : isSongMuseum
                      ? spotlightEntry.album || spotlightEntry.sourceTitle
                      : spotlightEntry.sourceTitle}
                  {spotlightEntry.year ? ` (${spotlightEntry.year})` : ''}
                </p>
                <p className="hero-excerpt">
                  {(isClassicalMuseum
                    ? spotlightEntry.soundDescription || spotlightEntry.makingOfContext
                    : isSongMuseum
                      ? spotlightEntry.songMeaning ||
                        spotlightEntry.lyrics ||
                        spotlightEntry.soundDescription ||
                        spotlightEntry.makingOfContext
                      : spotlightEntry.sceneContext ||
                        spotlightEntry.soundDescription ||
                        spotlightEntry.makingOfContext) ||
                    'Open this track to listen on Spotify and read its notes.'}
                </p>
                <div className="hero-meta-row">
                  <span style={{ color: 'var(--ivory)' }}>{spotlightEntry.composer}</span>
                  <span>{formatDuration(spotlightEntry.durationMs)}</span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.32rem' }}>
                    {spotlightEntry.moods.slice(0, 2).map((m) => (
                      <span key={m} className="tag tag-mood">
                        {m}
                      </span>
                    ))}
                    {spotlightEntry.instruments.slice(0, 2).map((inst) => (
                      <span key={inst} className="tag tag-instrument">
                        {inst}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="hero-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setSelectedEntryId(spotlightEntry.id)}
                >
                  Open &amp; Listen
                </button>
                <select
                  className="select-control hero-spotlight-select"
                  value={spotlightEntry.id}
                  onChange={(e) => setActiveSpotlightId(e.target.value)}
                  aria-label="Choose spotlight track"
                  title="Choose which track is in Spotlight"
                >
                  {museumEntries.map((entry) => {
                    const sub = isClassicalMuseum
                      ? entry.majorWork || entry.era || ''
                      : isSongMuseum
                        ? entry.album || entry.sourceTitle
                        : entry.sourceTitle;
                    return (
                      <option key={entry.id} value={entry.id}>
                        {sub ? `${entry.title} (${sub})` : entry.title}
                      </option>
                    );
                  })}
                </select>
                {museumEntries.length > 1 && (
                  <button
                    type="button"
                    className="btn"
                    onClick={handleNextSpotlight}
                    title="Show next track in Spotlight"
                  >
                    <Shuffle size={14} /> Next
                  </button>
                )}
              </div>
            </div>

            <div className="hero-stage">
              <div
                className={`hero-poster-frame ${spotlightEntry.spotifyTrackId ? 'previewable' : ''} ${previewEntry?.id === spotlightEntry.id ? 'previewing' : ''}`}
                style={{ aspectRatio: '16 / 10', cursor: 'pointer', position: 'relative' }}
                onClick={() =>
                  spotlightEntry.spotifyTrackId
                    ? handleTogglePreview(spotlightEntry)
                    : setSelectedEntryId(spotlightEntry.id)
                }
                title={
                  spotlightEntry.spotifyTrackId
                    ? previewEntry?.id === spotlightEntry.id
                      ? `Stop preview of "${spotlightEntry.title}"`
                      : `Preview "${spotlightEntry.title}"`
                    : `Open "${spotlightEntry.title}"`
                }
              >
                <ArtworkPoster
                  artworkUrl={spotlightEntry.artworkUrl}
                  sourceTitle={
                    isClassicalMuseum
                      ? spotlightEntry.majorWork || spotlightEntry.era || ''
                      : isSongMuseum
                        ? spotlightEntry.album || spotlightEntry.sourceTitle
                        : spotlightEntry.sourceTitle
                  }
                  title={spotlightEntry.title}
                  accentHue={spotlightEntry.accentHue}
                />
                {spotlightEntry.spotifyTrackId && (
                  <button
                    type="button"
                    className="plate-play-overlay"
                    aria-label={
                      previewEntry?.id === spotlightEntry.id
                        ? `Stop preview of ${spotlightEntry.title}`
                        : `Preview ${spotlightEntry.title}`
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTogglePreview(spotlightEntry);
                    }}
                  >
                    <span className="plate-play-circle">
                      {previewEntry?.id === spotlightEntry.id ? (
                        <Square size={18} fill="currentColor" />
                      ) : (
                        <Play size={20} fill="currentColor" />
                      )}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Unannotated Queue Banner */}
        {activeTab === 'unannotated' && (
          <div className="curator-banner">
            <div>
              <h2>Annotation Queue</h2>
              <p>
                {isClassicalMuseum
                  ? 'Imported tracks missing era, history notes, moods, or instruments.'
                  : isSongMuseum
                    ? 'Imported Spotify tracks missing song meaning, making-of notes, moods, or genres.'
                    : 'Imported Spotify tracks missing scene context, making-of notes, moods, or instruments.'}
              </p>
            </div>
            <button type="button" className="btn btn-spotify btn-sm" onClick={() => setImportOpen(true)}>
              <Disc3 size={14} /> Import More Tracks
            </button>
          </div>
        )}

        {/* Composers / Artists Wing */}
        {activeTab === 'composers' ? (
          <ComposersView
            entries={museumEntries}
            museumKind={activeMuseum.kind}
            spotifyAuth={spotifyAuth}
            onUpdateSpotifyAuth={setSpotifyAuth}
            onOpenSpotifyConnect={() => {
              setImportInitialTab('spotify-api');
              setImportOpen(true);
            }}
            previewingEntryId={previewEntry?.id ?? null}
            onPreview={handleTogglePreview}
            onOpen={(entry) => {
              if (previewEntry?.id === entry.id) setPreviewEntryId(null);
              setSelectedEntryId(entry.id);
            }}
            onDelete={handleDeleteEntry}
            onFilterComposer={(composer) => {
              setFilters((prev) => ({ ...prev, composer }));
              setActiveTab('exhibition');
            }}
          />
        ) : (
          <>
            {/* Search / Filter / Sort Bar */}
            <section className="controls-shell" aria-label="Search, sort, and filter controls">
              <div className="controls-row">
                <div className="search-box">
                  <Search size={15} />
                  <input
                    className="search-input"
                    placeholder={
                      isClassicalMuseum
                        ? 'Search piece, major work, composer, era, key, instrument...'
                        : isSongMuseum
                          ? 'Search title, album, artist, meaning, lyrics, genre, mood...'
                          : 'Search title, film, composer, scene context, instrument, mood...'
                    }
                    value={filters.search}
                    onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                  />
                  {filters.search && (
                    <button
                      type="button"
                      className="search-clear"
                      onClick={() => setFilters((prev) => ({ ...prev, search: '' }))}
                      aria-label="Clear search"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                <select
                  className="select-control"
                  value={filters.sortBy}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, sortBy: e.target.value as SortField }))
                  }
                  aria-label="Sort by"
                >
                  {Object.entries(sortLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      Sort: {label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  className="btn btn-icon"
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      sortDir: prev.sortDir === 'asc' ? 'desc' : 'asc',
                    }))
                  }
                  title={filters.sortDir === 'asc' ? 'Ascending order' : 'Descending order'}
                >
                  {filters.sortDir === 'asc' ? (
                    <ArrowUpNarrowWide size={16} />
                  ) : (
                    <ArrowDownWideNarrow size={16} />
                  )}
                </button>

                <button
                  type="button"
                  className="btn btn-sm"
                  style={
                    filtersOpen || activeFilterCount > 0
                      ? { borderColor: 'var(--gold)', color: 'var(--gold-bright)' }
                      : undefined
                  }
                  onClick={() => setFiltersOpen((o) => !o)}
                >
                  <SlidersHorizontal size={13} />
                  Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                </button>

                <div className="view-toggle" role="group" aria-label="View mode">
                  <button
                    type="button"
                    className={viewMode === 'gallery' ? 'active' : ''}
                    onClick={() => setViewMode('gallery')}
                    title="Gallery cards"
                  >
                    <LayoutGrid size={15} />
                  </button>
                  <button
                    type="button"
                    className={viewMode === 'index' ? 'active' : ''}
                    onClick={() => setViewMode('index')}
                    title="Catalog index table"
                  >
                    <List size={15} />
                  </button>
                </div>
              </div>

              {filtersOpen && (
                <div className="filter-drawer">
                  <div>
                    <div className="filter-group-title">
                      <span>Moods</span>
                      {filters.moods.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setFilters((p) => ({ ...p, moods: [] }))}
                          style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: '0.68rem' }}
                        >
                          clear
                        </button>
                      )}
                    </div>
                    <div className="filter-chips">
                      {facets.moods.map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`filter-chip ${filters.moods.includes(m) ? 'selected' : ''}`}
                          onClick={() => toggleFacet('moods', m)}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="filter-group-title">
                      <span>Genres</span>
                      {filters.genres.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setFilters((p) => ({ ...p, genres: [] }))}
                          style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: '0.68rem' }}
                        >
                          clear
                        </button>
                      )}
                    </div>
                    <div className="filter-chips">
                      {facets.genres.map((g) => (
                        <button
                          key={g}
                          type="button"
                          className={`filter-chip ${filters.genres.includes(g) ? 'selected' : ''}`}
                          onClick={() => toggleFacet('genres', g)}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="filter-group-title">
                      <span>Instruments</span>
                      {filters.instruments.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setFilters((p) => ({ ...p, instruments: [] }))}
                          style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: '0.68rem' }}
                        >
                          clear
                        </button>
                      )}
                    </div>
                    <div className="filter-chips">
                      {facets.instruments.map((inst) => (
                        <button
                          key={inst}
                          type="button"
                          className={`filter-chip ${filters.instruments.includes(inst) ? 'selected' : ''}`}
                          onClick={() => toggleFacet('instruments', inst)}
                        >
                          {inst}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ gridColumn: '1 / -1', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <select
                      className="select-control"
                      value={filters.composer}
                      onChange={(e) => setFilters((p) => ({ ...p, composer: e.target.value }))}
                    >
                      <option value="">{isSongMuseum ? 'All Artists' : 'All Composers'}</option>
                      {facets.composers.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>

                    {isClassicalMuseum && (
                      <select
                        className="select-control"
                        value={filters.era}
                        onChange={(e) => setFilters((p) => ({ ...p, era: e.target.value }))}
                      >
                        <option value="">All Eras</option>
                        {facets.eras.map((eraName) => (
                          <option key={eraName} value={eraName}>
                            {eraName}
                          </option>
                        ))}
                      </select>
                    )}

                    {!isSongMuseum && !isClassicalMuseum && (
                      <select
                        className="select-control"
                        value={filters.mediaType}
                        onChange={(e) =>
                          setFilters((p) => ({ ...p, mediaType: e.target.value as MediaType | '' }))
                        }
                      >
                        <option value="">All Media Types</option>
                        <option value="Film">Film</option>
                        <option value="Series">Series</option>
                        <option value="Anime">Anime</option>
                        <option value="Game">Game</option>
                        <option value="Other">Other</option>
                      </select>
                    )}

                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.45rem',
                        fontSize: '0.8rem',
                        color: 'var(--stone)',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={filters.needsContextOnly}
                        onChange={(e) =>
                          setFilters((p) => ({ ...p, needsContextOnly: e.target.checked }))
                        }
                        style={{ accentColor: 'var(--gold)' }}
                      />
                      {isClassicalMuseum
                        ? 'Needs era / notes only'
                        : isSongMuseum
                          ? 'Needs meaning / notes only'
                          : 'Needs context notes only'}
                    </label>
                  </div>
                </div>
              )}

              {(activeFilterCount > 0 || filters.search) && (
                <div className="active-filters-bar">
                  <span>Active:</span>
                  {filters.composer && (
                    <span className="active-pill">
                      {isSongMuseum ? 'Artist' : 'Composer'}: {filters.composer}
                      <button
                        type="button"
                        onClick={() => setFilters((p) => ({ ...p, composer: '' }))}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  )}
                  {isClassicalMuseum && filters.era && (
                    <span className="active-pill">
                      Era: {filters.era}
                      <button
                        type="button"
                        onClick={() => setFilters((p) => ({ ...p, era: '' }))}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  )}
                  {!isSongMuseum && !isClassicalMuseum && filters.mediaType && (
                    <span className="active-pill">
                      {filters.mediaType}
                      <button
                        type="button"
                        onClick={() => setFilters((p) => ({ ...p, mediaType: '' }))}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  )}
                  {filters.moods.map((m) => (
                    <span key={m} className="active-pill">
                      {m}
                      <button type="button" onClick={() => toggleFacet('moods', m)}>
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  {filters.genres.map((g) => (
                    <span key={g} className="active-pill">
                      {g}
                      <button type="button" onClick={() => toggleFacet('genres', g)}>
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  {filters.instruments.map((inst) => (
                    <span key={inst} className="active-pill">
                      {inst}
                      <button type="button" onClick={() => toggleFacet('instruments', inst)}>
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  {filters.needsContextOnly && (
                    <span className="active-pill">
                      Needs Context
                      <button
                        type="button"
                        onClick={() => setFilters((p) => ({ ...p, needsContextOnly: false }))}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={resetFilters}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--gold)',
                      fontSize: '0.75rem',
                      marginLeft: '0.25rem',
                      textDecoration: 'underline',
                    }}
                  >
                    Reset all
                  </button>
                </div>
              )}
            </section>

            <div className="results-bar">
              <div className="results-count">
                Showing <strong>{filteredEntries.length}</strong> of{' '}
                <strong>
                  {activeTab === 'unannotated' ? unannotatedEntries.length : museumEntries.length}
                </strong>{' '}
                {filteredEntries.length === 1
                  ? isClassicalMuseum
                    ? 'work'
                    : isSongMuseum
                      ? 'song'
                      : 'exhibit'
                  : isClassicalMuseum
                    ? 'works'
                    : isSongMuseum
                      ? 'songs'
                      : 'exhibits'}
                {activeTab === 'exhibition' && museumEntries.length > 0 && (
                  <>
                    {' · '}
                    {facets.composers.length}{' '}
                    {isSongMuseum
                      ? facets.composers.length === 1
                        ? 'artist'
                        : 'artists'
                      : facets.composers.length === 1
                        ? 'composer'
                        : 'composers'}
                    {facets.totalDurationMs > 0 &&
                      ` · ${Math.round(facets.totalDurationMs / 60000)} min`}
                  </>
                )}
              </div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.68rem' }}>
                SORTED BY {sortLabels[filters.sortBy].toUpperCase()} ({filters.sortDir.toUpperCase()})
              </div>
            </div>

            {filteredEntries.length === 0 ? (
              <div className="empty-state">
                <Music size={34} style={{ color: 'var(--gold)', opacity: 0.75 }} />
                <h3>
                  {activeTab === 'unannotated' && unannotatedEntries.length === 0
                    ? 'No tracks need notes'
                    : museumEntries.length === 0
                      ? `Welcome to ${activeMuseum.name}`
                      : `No ${isClassicalMuseum ? 'works' : isSongMuseum ? 'songs' : 'soundtracks'} match this view`}
                </h3>
                <p>
                  {activeTab === 'unannotated' && unannotatedEntries.length === 0
                    ? isClassicalMuseum
                      ? 'All archived works have an era, notes, moods, and instruments.'
                      : isSongMuseum
                        ? 'All archived songs have meaning, making-of notes, moods, and genres.'
                        : 'All archived tracks have scene context, making-of notes, moods, and instruments.'
                    : museumEntries.length === 0
                      ? isClassicalMuseum
                        ? 'Add your first classical piece with its era, key signature, and optional major work or sheet music.'
                        : isSongMuseum
                          ? 'Add your first song with its meaning and lyrics, or import a Spotify playlist.'
                          : 'Add your first exhibit or import a Spotify playlist to start this museum.'
                      : 'Try clearing a filter, broadening your search, or importing a new track from Spotify.'}
                </p>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                  {(activeFilterCount > 0 || filters.search) && (
                    <button type="button" className="btn" onClick={resetFilters}>
                      Clear Filters
                    </button>
                  )}
                  <button type="button" className="btn btn-spotify" onClick={() => setImportOpen(true)}>
                    <Disc3 size={14} /> Import Spotify Playlist
                  </button>
                  <button type="button" className="btn btn-primary" onClick={() => setEditingEntry('new')}>
                    <Plus size={14} />{' '}
                    {isClassicalMuseum ? 'Add Work' : isSongMuseum ? 'Add Song' : 'Add Exhibit'}
                  </button>
                </div>
              </div>
            ) : viewMode === 'gallery' ? (
              <div className="gallery-grid">
                {filteredEntries.map((entry) => (
                  <ExhibitCard
                    key={entry.id}
                    entry={entry}
                    museumKind={activeMuseum.kind}
                    isPreviewing={previewEntry?.id === entry.id}
                    onPreview={handleTogglePreview}
                    onOpen={(e) => {
                      if (previewEntry?.id === e.id) setPreviewEntryId(null);
                      setSelectedEntryId(e.id);
                    }}
                    onEdit={(e) => setEditingEntry(e)}
                    onDelete={handleDeleteEntry}
                    onFilterTag={handleFilterTagFromCard}
                  />
                ))}
              </div>
            ) : (
              <ArchiveIndexTable
                entries={filteredEntries}
                museumKind={activeMuseum.kind}
                previewingEntryId={previewEntry?.id ?? null}
                onPreview={handleTogglePreview}
                sortBy={filters.sortBy}
                sortDir={filters.sortDir}
                onSort={handleTableSort}
                onOpen={(e) => {
                  if (previewEntry?.id === e.id) setPreviewEntryId(null);
                  setSelectedEntryId(e.id);
                }}
                onDelete={handleDeleteEntry}
              />
            )}
          </>
        )}
      </main>

      <footer className="site-footer">
        {syncStatus === 'cloud'
          ? `${activeMuseum.name} · Synced with MongoDB`
          : `${activeMuseum.name} · Stored locally in this browser`}
      </footer>

      {/* Detail Modal */}
      {selectedEntry && (
        <ExhibitDetailModal
          entry={selectedEntry}
          museumKind={activeMuseum.kind}
          isSpotlight={spotlightEntry?.id === selectedEntry.id}
          onSetSpotlight={handleSetSpotlight}
          onClose={() => setSelectedEntryId(null)}
          onEdit={(e) => {
            setSelectedEntryId(null);
            setEditingEntry(e);
          }}
          onDelete={handleDeleteEntry}
          onFilterTag={handleFilterTagFromCard}
          onNavigatePrev={
            selectedIndexInFiltered > 0
              ? () => setSelectedEntryId(filteredEntries[selectedIndexInFiltered - 1].id)
              : undefined
          }
          onNavigateNext={
            selectedIndexInFiltered >= 0 && selectedIndexInFiltered < filteredEntries.length - 1
              ? () => setSelectedEntryId(filteredEntries[selectedIndexInFiltered + 1].id)
              : undefined
          }
        />
      )}

      {/* Editor Modal */}
      {editingEntry !== null && (
        <ExhibitEditorModal
          existingEntry={editingEntry === 'new' ? null : editingEntry}
          allEntries={museumEntries}
          museum={activeMuseum}
          spotifyAuth={spotifyAuth}
          onUpdateSpotifyAuth={setSpotifyAuth}
          onOpenSpotifyConnect={() => {
            setEditingEntry(null);
            setImportInitialTab('spotify-api');
            setImportOpen(true);
          }}
          onClose={() => setEditingEntry(null)}
          onSave={handleSaveEntry}
          onDelete={handleDeleteEntry}
        />
      )}

      {/* Museum Manager Modal */}
      {managingMuseum !== 'closed' && (
        <MuseumManagerModal
          existingMuseum={managingMuseum === 'new' ? null : managingMuseum}
          trackCount={
            !managingMuseum || managingMuseum === 'new'
              ? 0
              : museumCounts[managingMuseum.id] ?? 0
          }
          canDelete={museums.length > 1}
          onClose={() => setManagingMuseum('closed')}
          onSave={handleSaveMuseum}
          onDelete={handleDeleteMuseum}
        />
      )}

      {/* Spotify Import Hub */}
      {importOpen && (
        <ImportModal
          museum={activeMuseum}
          existingEntries={museumEntries}
          spotifyAuth={spotifyAuth}
          initialTab={importInitialTab}
          onUpdateSpotifyAuth={setSpotifyAuth}
          onImportEntries={handleImportEntries}
          onQuickAddEntry={handleQuickAddEntry}
          onReplaceAllEntries={handleReplaceAllEntries}
          onClose={() => {
            setImportOpen(false);
            setImportInitialTab(undefined);
          }}
        />
      )}

      {previewEntry && !selectedEntry && (
        <aside className="mini-player-bar" aria-label={`Now previewing ${previewEntry.title}`}>
          <div className="mini-player-inner">
            <div className="mini-player-info">
              <button
                type="button"
                className="mini-player-title-btn"
                onClick={() => {
                  setSelectedEntryId(previewEntry.id);
                  setPreviewEntryId(null);
                }}
                title="Open full exhibit notes"
              >
                <span className="catalog-badge">{previewEntry.catalogNumber}</span>
                <span className="mini-player-title">{previewEntry.title}</span>
                {previewEntry.composer && (
                  <span className="mini-player-artist">· {previewEntry.composer}</span>
                )}
              </button>
            </div>
            <div className="mini-player-embed">
              <SpotifyMiniEmbed
                trackId={previewEntry.spotifyTrackId}
                title={`Preview ${previewEntry.title}`}
                autoPlay
                height={80}
              />
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-icon mini-player-close"
              onClick={() => setPreviewEntryId(null)}
              title="Close preview player"
              aria-label="Close preview player"
            >
              <X size={16} />
            </button>
          </div>
        </aside>
      )}

      {toast && (
        <div className={`toast ${previewEntry && !selectedEntry ? 'above-mini-player' : ''}`} role="status" aria-live="polite">
          <Check size={14} />
          <span>{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              className="toast-undo-btn"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
