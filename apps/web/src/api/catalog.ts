import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './client';

export interface CatalogSourceSummary {
  key: string;
  displayName: string;
  description?: string;
  games: string[];
  providesExternalIds: string[];
  /** Whether the source can fill the local catalog (bulk ingest). */
  canIngest: boolean;
  /** Secret field names this source needs, e.g. CardTrader's `["token"]`. Empty for a public source. */
  secretFields: string[];
}

export interface CatalogCandidate {
  sourceKey: string;
  sourceId: string;
  name: string;
  game?: string;
  setName?: string;
  imageUrl?: string;
  collectorNumber?: string;
  /** Keyed by platform. A key is absent when the source has no id for it. */
  externalIds: Record<string, string>;
  marketPrice?: number;
  printings?: string[];
  language?: string;
}

export interface CatalogSearchResponse {
  candidates: CatalogCandidate[];
  /** Sources that were unreachable. The search still returns what did answer. */
  failures: Array<{ sourceKey: string; message: string }>;
}

export function useCatalogSources() {
  return useQuery({
    queryKey: ['catalog', 'sources'],
    queryFn: () => apiFetch<CatalogSourceSummary[]>('/catalog/sources'),
    staleTime: 5 * 60_000,
  });
}

export function useCatalogSearch(text: string, game?: string, setName?: string) {
  const trimmed = text.trim();
  const set = setName?.trim();
  return useQuery({
    queryKey: ['catalog', 'search', trimmed, game, set],
    queryFn: () => {
      const params = new URLSearchParams({ text: trimmed, limit: '25' });
      if (game) params.set('game', game);
      // tcgcsv cannot answer without one — it has no search endpoint and would
      // otherwise have to download a whole category.
      if (set) params.set('setName', set);
      return apiFetch<CatalogSearchResponse>(`/catalog/search?${params.toString()}`);
    },
    // Catalog sources are third-party services under someone else's rate
    // limits; only ask once the operator has typed something meaningful.
    enabled: trimmed.length >= 3,
    staleTime: 60_000,
  });
}

// ---------------------------------------------------------------------------
// The local catalog — what has been ingested, served from our own database.
// ---------------------------------------------------------------------------

export interface LocalSetSummary {
  game: string | null;
  setName: string;
  items: number;
}

/**
 * What a clear would remove, or did remove.
 *
 * `protectedCount` is shown alongside `clearable` deliberately: the reassuring
 * fact here is not the number that goes away, it is the number that provably
 * cannot — because it holds a SKU, at any quantity.
 */
export interface CatalogClearPreview {
  clearable: number;
  protectedCount: number;
}

export interface CatalogClearReport extends CatalogClearPreview {
  externalRefsRemoved: number;
}

/**
 * Fetched only when requested, and with no cached staleness window: the
 * operator asked what a destructive action would do right now, not a few
 * minutes ago.
 */
export function useCatalogClearPreview(game: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['catalog', 'local', 'clear-preview', game],
    queryFn: () => {
      const params = new URLSearchParams();
      if (game) params.set('game', game);
      const qs = params.toString();
      return apiFetch<CatalogClearPreview>(`/catalog/local/clear-preview${qs ? `?${qs}` : ''}`);
    },
    enabled,
    staleTime: 0,
  });
}

export function useClearCatalog() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { game?: string }) =>
      apiFetch<CatalogClearReport>('/catalog/local/clear', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['catalog', 'local'] }),
  });
}

export interface GameMergePair {
  collectorNumber: string;
  fromId: string;
  fromName: string;
  intoId: string;
  intoName: string;
  skuCount: number;
  allocationCount: number;
}

export interface GameMergePreview {
  fromGame: string;
  intoGame: string;
  pairs: GameMergePair[];
  skipped: Array<{ collectorNumber: string | null; name: string; reason: string }>;
}

export interface GameMergeReport extends GameMergePreview {
  merged: number;
  problems: Array<{ collectorNumber: string; message: string }>;
}

/** Preview only on request — the operator asked what a merge would do right now. */
export function useGameMergePreview(fromGame: string, intoGame: string, enabled: boolean) {
  return useQuery({
    queryKey: ['catalog', 'local', 'merge-games-preview', fromGame, intoGame],
    queryFn: () => {
      const params = new URLSearchParams({ fromGame, intoGame });
      return apiFetch<GameMergePreview>(`/catalog/local/merge-games/preview?${params.toString()}`);
    },
    enabled,
    staleTime: 0,
  });
}

export function useMergeGames() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { fromGame: string; intoGame: string }) =>
      apiFetch<GameMergeReport>('/catalog/local/merge-games', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['catalog', 'local'] }),
  });
}

export function useLocalSets(game?: string) {
  return useQuery({
    queryKey: ['catalog', 'local', 'sets', game],
    queryFn: () => {
      const params = new URLSearchParams();
      if (game) params.set('game', game);
      const qs = params.toString();
      return apiFetch<LocalSetSummary[]>(`/catalog/local/sets${qs ? `?${qs}` : ''}`);
    },
    staleTime: 60_000,
  });
}

export function useLocalSearch(text: string, game?: string, setName?: string) {
  const trimmed = text.trim();
  const set = setName?.trim();
  return useQuery({
    queryKey: ['catalog', 'local', 'search', trimmed, game, set],
    queryFn: () => {
      const params = new URLSearchParams({ text: trimmed, limit: '100' });
      if (game) params.set('game', game);
      if (set) params.set('setName', set);
      return apiFetch<{ candidates: CatalogCandidate[] }>(
        `/catalog/local/search?${params.toString()}`,
      );
    },
    // Unlike the remote search this is our own database, so a set alone — the
    // browse case — is a valid query and there is no rate limit to protect.
    enabled: trimmed.length >= 2 || Boolean(set),
    staleTime: 30_000,
  });
}

/**
 * The local catalog item holding a TCGPlayer product id — the number in a
 * product page's address. Product level, not the SKU-level `TCGplayer Id` of a
 * pricing export, which names one condition of one printing and is not found.
 */
export function useLocalById(externalId: string) {
  const id = externalId.trim();
  return useQuery({
    queryKey: ['catalog', 'local', 'by-id', id],
    queryFn: () =>
      apiFetch<{ candidates: CatalogCandidate[] }>(
        `/catalog/local/search?${new URLSearchParams({ externalId: id }).toString()}`,
      ),
    enabled: id.length >= 3,
    staleTime: 30_000,
  });
}

// ---------------------------------------------------------------------------
// Credentials — for a source that declares secretFields, e.g. CardTrader.
// Admin only. Never returns a value, only which fields are set.
// ---------------------------------------------------------------------------

export interface CatalogCredentialStatus {
  secretFieldsRequired: string[];
  secretsSet: string[];
}

export function useCatalogCredentialStatus(sourceKey: string, enabled: boolean) {
  return useQuery({
    queryKey: ['catalog', 'sources', sourceKey, 'credentials'],
    queryFn: () => apiFetch<CatalogCredentialStatus>(`/catalog/sources/${sourceKey}/credentials`),
    enabled,
    staleTime: 30_000,
  });
}

export function useSetCatalogCredentials(sourceKey: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (secrets: Record<string, string>) =>
      apiFetch<CatalogCredentialStatus>(`/catalog/sources/${sourceKey}/credentials`, {
        method: 'PUT',
        body: JSON.stringify({ secrets }),
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['catalog', 'sources', sourceKey, 'credentials'] }),
  });
}

// ---------------------------------------------------------------------------
// Ingest — filling the local catalog from a source. Admin only.
// ---------------------------------------------------------------------------

export interface IngestableSet {
  setId: string;
  name: string;
  game?: string;
  releasedAt?: string;
}

export function useIngestableSets(sourceKey: string, game: string, enabled: boolean) {
  return useQuery({
    queryKey: ['catalog', 'ingest', 'sets', sourceKey, game],
    queryFn: () => {
      const params = new URLSearchParams({ sourceKey });
      if (game) params.set('game', game);
      return apiFetch<IngestableSet[]>(`/catalog/ingest/sets?${params.toString()}`);
    },
    // Listing a source's sets is a third-party call; only on request.
    enabled,
    staleTime: 5 * 60_000,
  });
}

export interface IngestReport {
  sourceKey: string;
  sets: number;
  products: number;
  created: number;
  refreshed: number;
  unchanged: number;
  problems: Array<{ set: string; message: string }>;
  durationMs: number;
}

export function useRunIngest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { sourceKey: string; game?: string; setIds?: string[]; maxSets?: number }) =>
      apiFetch<IngestReport>('/catalog/ingest', { method: 'POST', body: JSON.stringify(body) }),
    // The local catalog just changed; every local view is stale.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['catalog', 'local'] }),
  });
}

export interface IngestRunStatus {
  sourceKey: string;
  game?: string;
  state: 'running' | 'paused' | 'stopped' | 'finished';
  haltReason?: string;
  total: number;
  done: number;
  products: number;
  created: number;
  refreshed: number;
  unchanged: number;
  problems: Array<{ setId: string; set: string; message: string }>;
  currentSet?: string;
  secondsLeft?: number;
  startedAt: string;
  finishedAt?: string;
}

const INGEST_RUN_KEY = ['catalog', 'ingest', 'run'];

/** The background ingest, polled while it is going. */
export function useIngestRun() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: INGEST_RUN_KEY,
    queryFn: async () => {
      const { run } = await apiFetch<{ run: IngestRunStatus | null }>('/catalog/ingest/run');
      const before = queryClient.getQueryData<IngestRunStatus | null>(INGEST_RUN_KEY);
      // Sets have landed since the last look, so the local views are stale.
      if (before && run && run.done !== before.done) {
        void queryClient.invalidateQueries({ queryKey: ['catalog', 'local'] });
      }
      return run;
    },
    refetchInterval: (query) => (query.state.data?.state === 'running' ? 3000 : false),
  });
}

function useIngestRunAction<T>(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: T) =>
      apiFetch<{ run: IngestRunStatus }>(`/catalog/ingest/${path}`, {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      }),
    onSuccess: ({ run }) => queryClient.setQueryData(INGEST_RUN_KEY, run),
  });
}

export function useStartIngestRun() {
  return useIngestRunAction<{ sourceKey: string; game?: string; setIds: string[] }>('run');
}
export function usePauseIngestRun() {
  return useIngestRunAction<void>('run/pause');
}
export function useResumeIngestRun() {
  return useIngestRunAction<void>('run/resume');
}
export function useStopIngestRun() {
  return useIngestRunAction<void>('run/stop');
}

export interface CatalogImportItem {
  /** Id unique within the namespace, e.g. a collector number. */
  id: string;
  name: string;
  setName?: string;
  collectorNumber?: string;
  imageUrl?: string;
}

export interface CatalogImportReport {
  namespace: string;
  items: number;
  created: number;
  refreshed: number;
  imagesRefreshed: number;
  problems: Array<{ id: string; message: string }>;
  durationMs: number;
}

/** Mirrors the server's refuse-not-truncate ceiling on one import. */
export const IMPORT_MAX_ITEMS = 1000;

export function useRunImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      namespace: string;
      game: string;
      setName?: string;
      items: CatalogImportItem[];
    }) =>
      apiFetch<CatalogImportReport>('/catalog/import', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['catalog', 'local'] }),
  });
}

export interface IntakeRequest {
  sourceKey: string;
  sourceId: string;
  condition: string;
  printing?: string;
  language?: string;
  quantity: number;
  costBasis?: number;
}

export interface IntakeResult {
  ledger: { inventoryItemId: string; quantityOnHand: number; pool: number };
  catalogItemId: string;
  skuId: string;
  createdCatalogItem: boolean;
  createdSku: boolean;
  externalIds: Record<string, string>;
}

export function useIntake() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: IntakeRequest) =>
      apiFetch<IntakeResult>('/inventory/intake', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['inventory', 'list'] }),
  });
}

/** One row of a suspected-duplicate group. */
export interface DuplicateItem {
  id: string;
  name: string;
  setName: string | null;
  collectorNumber: string | null;
  imageUrl: string | null;
  createdAt: string;
  refs: Array<{ source: string; externalId: string }>;
  skuCount: number;
  allocationCount: number;
}

export interface DuplicateGroup {
  game: string | null;
  name: string;
  confidence: 'number' | 'image' | 'name';
  items: DuplicateItem[];
}

/**
 * Same-named items whose refs share no namespace — convergence failures, for
 * the operator to merge or dismiss. Loaded only when the panel is opened: it
 * walks every repeated name in the catalogue, which is a few seconds, not a
 * page-load cost.
 */
export function useCatalogDuplicates(enabled: boolean) {
  return useQuery({
    queryKey: ['catalog', 'duplicates'],
    queryFn: () => apiFetch<DuplicateGroup[]>('/catalog/local/duplicates'),
    enabled,
    retry: false,
  });
}

export interface MergeReport {
  winnerId: string;
  loserId: string;
  movedSkus: number;
  discardedSkus: number;
  movedRefs: Array<{ source: string; externalId: string }>;
}

export function useMergeCatalogItems() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { winnerId: string; loserId: string }) =>
      apiFetch<MergeReport>('/catalog/local/merge', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      // The group list, the set counts and any browse of the loser are stale.
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}
