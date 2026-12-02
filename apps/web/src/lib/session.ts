import type { AuthSession } from '@brewmez/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';

export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<AuthSession>('/api/s/auth/me'),
    retry: false,
  });
}
