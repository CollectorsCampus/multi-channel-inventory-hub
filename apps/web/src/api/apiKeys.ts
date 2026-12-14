import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './client';
import type { UserRole } from './users';

/** One of your API keys, as listed. The secret was shown once and is not stored. */
export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  role: UserRole;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

const keysKey = ['auth', 'api-keys'] as const;

export function useApiKeys() {
  return useQuery({ queryKey: keysKey, queryFn: () => apiFetch<ApiKey[]>('/auth/api-keys') });
}

/** Create a key. The response carries the secret — the only time it ever exists in the clear. */
export function useCreateApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; role: UserRole }) =>
      apiFetch<{ id: string; prefix: string; role: UserRole; key: string }>('/auth/api-keys', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keysKey }),
  });
}

export function useRevokeApiKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ ok: true }>(`/auth/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keysKey }),
  });
}
