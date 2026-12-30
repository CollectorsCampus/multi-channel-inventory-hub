import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './client';

/**
 * Repricing: the review queue and the on-demand sweep.
 *
 * The policy itself is channel data and travels through the channels API
 * (`repricingPolicy` on PATCH), the same as listing defaults.
 */

export interface RepricingPolicy {
  enabled?: boolean;
  conditionPercents?: Record<string, number>;
  rounding?: 'none' | '99';
  floorCents?: number;
  /** Minimums for particular rarities, each replacing `floorCents` for them. */
  rarityFloors?: Array<{ rarity: string; floorCents: number }>;
  /**
   * The single threshold this began as. Still read, as the fallback for a
   * direction with no line of its own, so a policy stored before the split is
   * unchanged — but the form writes the pair below instead.
   */
  autoApplyMaxPct?: number;
  /** Largest rise applied without a human. Absent (and no fallback) reviews all. */
  autoApplyMaxUpPct?: number;
  /** Largest drop applied without a human. Absent (and no fallback) reviews all. */
  autoApplyMaxDownPct?: number;
  minDeltaCents?: number;
  /** Only reprice items with stock on hand; market figures are still recorded. */
  inStockOnly?: boolean;
}

export interface RepriceProposal {
  id: string;
  allocationId: string;
  channelInstanceId: string;
  channelName: string;
  name: string;
  setName: string | null;
  /**
   * The catalogue's external ids, keyed by source. Ids rather than URLs: which
   * sources have a linkable public page is `externalLinks`' judgement, and the
   * server deliberately does not hold a second copy of it.
   */
  externalIds: Record<string, string>;
  condition: string;
  printing: string;
  currentPrice: number | null;
  proposedPrice: number;
  marketPrice: number;
  source: string;
  basis: string;
  createdAt: string;
}

export interface SweepReport {
  itemsConsidered: number;
  pricesRecorded: number;
  autoApplied: number;
  proposed: number;
  problems: string[];
}

const proposalKeys = { list: ['pricing', 'proposals'] as const };

export function useRepriceProposals(enabled: boolean) {
  return useQuery({
    queryKey: proposalKeys.list,
    queryFn: () => apiFetch<RepriceProposal[]>('/pricing/proposals'),
    enabled,
  });
}

export function useRepriceSweep() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<SweepReport>('/pricing/sweep', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: proposalKeys.list });
      void queryClient.invalidateQueries({ queryKey: ['pricing', 'rarities'] });
      // Auto-applied prices change allocations the inventory views show.
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

function useProposalAction(action: 'apply' | 'dismiss') {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<void>(`/pricing/proposals/${id}/${action}`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: proposalKeys.list });
      void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
}

export function useApplyProposal() {
  return useProposalAction('apply');
}

export function useDismissProposal() {
  return useProposalAction('dismiss');
}

export function useRarities(enabled: boolean) {
  return useQuery({
    queryKey: ['pricing', 'rarities'],
    queryFn: () =>
      apiFetch<Array<{ rarity: string; game: string | null; items: number }>>('/pricing/rarities'),
    enabled,
  });
}
