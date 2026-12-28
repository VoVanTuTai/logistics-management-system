import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { useAppStore } from './appStore';

function isNetworkErrorLike(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const record = error as { isNetworkError?: unknown; status?: unknown; name?: unknown };
  return record.isNetworkError === true || (record.name === 'ApiClientError' && record.status === null);
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error) => {
      if (isNetworkErrorLike(error) || useAppStore.getState().isOffline) {
        return;
      }
      useAppStore
        .getState()
        .setGlobalError(
          error instanceof Error ? error.message : 'Tải dữ liệu thất bại.',
        );
    },
  }),
  mutationCache: new MutationCache({
    onMutate: () => {
      useAppStore.getState().setGlobalLoading('Đang xử lý...');
    },
    onSettled: () => {
      useAppStore.getState().clearGlobalLoading();
    },
    onError: (error) => {
      if (isNetworkErrorLike(error) || useAppStore.getState().isOffline) {
        return;
      }
      useAppStore
        .getState()
        .setGlobalError(
          error instanceof Error ? error.message : 'Gửi yêu cầu thất bại.',
        );
    },
  }),
  defaultOptions: {
    queries: {
      retry: 0,
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: true,
    },
    mutations: {
      retry: 0,
    },
  },
});
