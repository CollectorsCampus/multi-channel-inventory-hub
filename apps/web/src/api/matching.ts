import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './client';

/**
 * Linking a channel's existing listings to inventory.
 *
 * `propose` is a mutation rather than a query, even though it writes nothing: it
 * names a set, downloads a set file and walks a page of the channel, and the
 * operator triggers it deliberately. Modelling it as a query would have React
 * Query refetch it on focus, which means re-downloading a set file because
 * someone switched tabs.
 */

export type MatchConfidence = 'certain' | 'probable' | 'possible';

export type MatchReason =
  | 'barcode'
  /** The listing's SKU is a code this hub wrote, naming this exact printing. */
  | 'hub-sku'
  | 'external-id'
  | 'external-id-embedded'
  | 'name-and-set'
  | 'name'
  | 'name-partial';

export interface ChannelListing {
  externalListingId: string;
  title: string;
  sku?: string;
  barcode?: string;
  price?: number;
  currency?: string;
  active?: boolean;
}

export interface MatchTarget {
  id: string;
  name: string;
  setName?: string;
  game?: string;
  externalIds?: Record<string, string>;
}

export interface MatchCandidate {
  target: MatchTarget;
  reason: MatchReason;
  confidence: MatchConfidence;
  detail: string;
}

export interface DerivedDimensions {
  condition: string;
  printing: string;
  language: string;
}

export type MatchProposal = {
  listing: ChannelListing;
  /** What the listing title implied. Absent when it implied nothing. */
  derived?: DerivedDimensions;
} & (
  | { status: 'matched'; candidate: MatchCandidate }
  | { status: 'ambiguous'; candidates: MatchCandidate[] }
  | { status: 'unmatched' }
);

export interface ProposalSummary {
  matched: number;
  ambiguous: number;
  unmatched: number;
  certain: number;
}

export interface ProposeResponse {
  proposals: MatchProposal[];
  summary: ProposalSummary;
  skipped: number;
  nextCursor?: string;
  candidateCount: number;
}

export interface ProposeRequest {
  channelInstanceId: string;
  sourceKey: string;
  setName: string;
  game?: string;
  cursor?: string;
  limit?: number;
}

export interface ConfirmLink {
  externalListingId: string;
  sourceKey: string;
  sourceId: string;
  condition: string;
  printing?: string;
  language?: string;
  price?: number;
}

export interface ConfirmResult {
  linked: number;
  unchanged: number;
  /** Channel listings whose seller-SKU field was rewritten. */
  skuWritten: number;
  problems: Array<{ externalListingId: string; message: string }>;
}

export interface ConfirmRequest {
  links: ConfirmLink[];
  /** Overwrites the seller SKU on the channel. Off unless the operator asks. */
  writeSkuToChannel?: boolean;
}

export function useProposeMatches() {
  return useMutation({
    mutationFn: ({ channelInstanceId, ...body }: ProposeRequest) =>
      apiFetch<ProposeResponse>(`/channels/${channelInstanceId}/match/propose`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  });
}

export function useConfirmMatches(channelInstanceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ConfirmRequest) =>
      apiFetch<ConfirmResult>(`/channels/${channelInstanceId}/match/confirm`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    // Confirmation creates inventory items and allocations, so both browse
    // views are stale afterwards.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inventory', 'list'] });
      void queryClient.invalidateQueries({ queryKey: ['channels'] });
    },
  });
}

/** Short label for a match reason, for a chip in the review list. */
export function describeReason(reason: MatchReason): string {
  switch (reason) {
    case 'barcode':
      return 'barcode';
    case 'hub-sku':
      return 'our SKU code';
    case 'external-id':
      return 'id match';
    case 'external-id-embedded':
      return 'id in SKU';
    case 'name-and-set':
      return 'name + set';
    case 'name':
      return 'name';
    case 'name-partial':
      return 'partial name';
  }
}

// ---------------------------------------------------------------------------
// Comparing a platform's own export against the ledger
// ---------------------------------------------------------------------------

export type CompareScope = 'non-singles' | 'all';
export type CompareStatus = 'linked' | 'proposed' | 'ambiguous' | 'unmatched';

export interface CompareCandidate {
  kind: 'inventory' | 'catalog';
  catalogItemId: string;
  name: string;
  setName: string | null;
  game: string | null;
  collectorNumber?: string;
  evidence: 'name-and-set' | 'name';
  inventoryItemId?: string;
  onHand?: number;
  forSale?: number;
  attribution?: { sourceKey: string; sourceId: string };
  alreadyLinkedTo?: string;
}

export interface CompareRow {
  externalListingId: string;
  title: string;
  setName?: string;
  productLine?: string;
  collectorNumber?: string;
  condition?: string;
  printing?: string;
  language?: string;
  platformQuantity: number;
  platformPrice?: number;
  status: CompareStatus;
  item?: {
    inventoryItemId: string;
    name: string;
    setName: string | null;
    onHand: number;
    /** What this channel should list: on hand less the reserve and other fixed shares. */
    forSale: number;
    /** False where a fixed share or cap means a count cannot be set from here. */
    settable: boolean;
    /** Other channels this item drives a listing on — a count set here reaches them too. */
    alsoOn: string[];
  };
  quantityDiffers?: boolean;
  /** Linked, and TCGPlayer holds fewer than are for sale: a sale the hub never heard about. */
  likelySold?: boolean;
  candidates: CompareCandidate[];
}

export interface HubOnlyItem {
  inventoryItemId: string;
  name: string;
  setName: string | null;
  game: string | null;
  condition: string;
  printing: string;
  language: string;
  onHand: number;
  forSale: number;
  linkedListingId: string | null;
  linkedElsewhere: boolean;
}

/** An export the hub has kept: uploaded here, or sent by the browser extension. */
export interface ExportSummary {
  id: string;
  filename: string;
  source: 'upload' | 'extension';
  rows: number;
  receivedAt: string;
  comparedAt: string | null;
}

export interface ExportStatus {
  latest: ExportSummary | null;
  lastCompared: ExportSummary | null;
}

export interface ReductionRow {
  externalListingId: string;
  inventoryItemId: string;
  name: string;
  setName: string | null;
  condition: string;
  printing: string;
  language: string;
  platformQuantity: number;
  target: number;
  by: number;
  soldElsewhere: number;
  lastSoldAt?: string;
  awaitingPickup: number;
  suggested: boolean;
  blocked?: string;
}

/** The upload file that lowers the chosen listings; the amounts are the server's. */
export function useReductionFile(channelInstanceId: string) {
  return useMutation({
    mutationFn: ({ exportId, listingIds }: { exportId: string; listingIds: string[] }) =>
      apiFetch<string>(`/channels/${channelInstanceId}/exports/${exportId}/reductions`, {
        method: 'POST',
        body: JSON.stringify({ listingIds }),
      }),
  });
}

export interface ComparisonReport {
  reductions: ReductionRow[];
  /** The stored export this report was read from. */
  export: ExportSummary;
  filename: string;
  scope: CompareScope;
  problems: Array<{ line?: number; message: string }>;
  rows: CompareRow[];
  hubOnly: HubOnlyItem[];
  summary: {
    rows: number;
    linked: number;
    differing: number;
    likelySold: number;
    proposed: number;
    ambiguous: number;
    unmatched: number;
    hubOnly: number;
    outOfScope: number;
  };
}

/** Compare an uploaded inventory export with the ledger. Reads only. */
/** When this channel's export was last received and last compared. */
export function useExportStatus(channelInstanceId: string) {
  return useQuery({
    queryKey: ['channels', channelInstanceId, 'exports', 'status'],
    queryFn: () => apiFetch<ExportStatus>(`/channels/${channelInstanceId}/exports/status`),
    // The extension can deliver one while this screen is open.
    refetchInterval: 60_000,
  });
}

/** Compare the newest export the hub already holds — one the extension sent. */
export function useCompareLatest(channelInstanceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ scope }: { scope: CompareScope }) =>
      apiFetch<ComparisonReport>(
        `/channels/${channelInstanceId}/match/compare/latest?${new URLSearchParams({ scope })}`,
        { method: 'POST' },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['channels', channelInstanceId, 'exports', 'status'],
      });
    },
  });
}

export function useCompareExport(channelInstanceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ file, scope }: { file: File; scope: CompareScope }) =>
      apiFetch<ComparisonReport>(
        `/channels/${channelInstanceId}/match/compare?${new URLSearchParams({
          scope,
          filename: file.name,
        })}`,
        {
          method: 'POST',
          // Set explicitly: an OS may report a .csv as application/vnd.ms-excel,
          // and the server only parses text/csv.
          headers: { 'Content-Type': 'text/csv' },
          body: file,
        },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['channels', channelInstanceId, 'exports', 'status'],
      });
    },
  });
}

/** Link a listing to an inventory item the hub already holds. Credits no stock. */
export function useLinkItem(channelInstanceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { externalListingId: string; inventoryItemId: string; price?: number }) =>
      apiFetch<{ outcome: 'linked' | 'unchanged' }>(
        `/channels/${channelInstanceId}/match/link-item`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['inventory', 'list'] });
      void queryClient.invalidateQueries({ queryKey: ['channels'] });
    },
  });
}

/** One storefront listing offered for a hub item. */
export interface CrossLinkListing {
  externalListingId: string;
  title: string;
  sku?: string;
  /** What the channel shows now. Linking replaces it with the hub's count. */
  quantity?: number;
  price?: number;
  confidence: 'certain' | 'probable' | 'possible';
  reason: string;
  detail: string;
  /** Resembles another item at least as well. */
  contested: boolean;
}

export interface CrossLinkRow {
  inventoryItemId: string;
  name: string;
  setName: string | null;
  condition: string;
  printing: string;
  language: string;
  onHand: number;
  /** What linking would list: on hand less the reserve and fixed shares. */
  forSale: number;
  fromListingId: string;
  status: 'proposed' | 'ambiguous';
  listings: CrossLinkListing[];
}

export interface CrossLinkReport {
  channel: { id: string; name: string };
  from: { id: string; name: string };
  checked: number;
  alreadyLinked: number;
  listingsScanned: number;
  quantitiesKnown: boolean;
  rows: CrossLinkRow[];
  notFound: number;
}

/** Look for the items linked on `fromChannelId` among this channel's listings. Reads only. */
export function useCrossLink(channelInstanceId: string) {
  return useMutation({
    mutationFn: (fromChannelId: string) =>
      apiFetch<CrossLinkReport>(`/channels/${channelInstanceId}/match/cross-link`, {
        method: 'POST',
        body: JSON.stringify({ fromChannelId }),
      }),
  });
}

/** A listing on a channel that nothing in the hub is linked to. */
export interface UnlinkedListing {
  externalListingId: string;
  title: string;
  sku?: string;
  barcode?: string;
  /** Cents. */
  price?: number;
  currency?: string;
  /** False for a draft or archived product. Absent where the channel does not say. */
  active?: boolean;
  /** The seller SKU is a code this hub wrote, so a link existed once. */
  hubCode: boolean;
  /** Where the platform's own admin shows this listing, when the channel can say. */
  adminUrl?: string;
}

export interface UnlinkedReport {
  channel: { id: string; name: string };
  scanned: number;
  linked: number;
  unlinked: UnlinkedListing[];
}

/**
 * Scan a channel for listings nothing is linked to.
 *
 * A mutation for the reason `propose` is one: it reads a whole storefront, which
 * takes seconds and spends the channel's rate limit, and a query would be
 * refetched whenever someone switched tabs.
 */
export function useScanUnlinked() {
  return useMutation({
    mutationFn: (channelInstanceId: string) =>
      apiFetch<UnlinkedReport>(`/channels/${channelInstanceId}/match/unlinked`, {
        method: 'POST',
      }),
  });
}

/** The singles in the latest export that the hub does not have yet. */
export interface SinglesPlan {
  exportId: string;
  filename: string;
  receivedAt: string;
  listings: number;
  cards: number;
  linked: number;
  sets: Array<{ game: string; setName: string; listings: number; cards: number }>;
}

export interface SinglesSetResult {
  added: number;
  cards: number;
  linkedHeld: number;
  skipped: Array<{ externalListingId: string; title: string; reason: string }>;
}

export function useSinglesPlan(channelInstanceId: string) {
  return useMutation({
    mutationFn: () => apiFetch<SinglesPlan>(`/channels/${channelInstanceId}/singles`),
  });
}

/** One set per call, so a whole store is many short requests. */
export function importSinglesSet(
  channelInstanceId: string,
  set: { exportId: string; game: string; setName: string },
): Promise<SinglesSetResult> {
  return apiFetch<SinglesSetResult>(`/channels/${channelInstanceId}/singles`, {
    method: 'POST',
    body: JSON.stringify(set),
  });
}
