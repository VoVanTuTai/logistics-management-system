import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';

import { shouldQueueOffline } from '../services/api/client';
import { useAppStore } from '../store/appStore';
import { queryClient } from '../store/queryClient';
import { offlineQueueRepository } from './queue.repository';
import type {
  OfflineQueueItem,
  OfflineQueuePreviewItem,
  OfflineQueueSnapshot,
} from './queue.types';
import { executeOfflineQueueItem } from './queue.worker';

export type AccessTokenProvider = () => Promise<string | null> | string | null;

let isFlushingQueue = false;
let stopAutoRetryListener: (() => void) | null = null;
let autoRetryIntervalId: ReturnType<typeof setInterval> | null = null;
let currentTokenProvider: AccessTokenProvider | null = null;

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }

  return 'Đồng bộ hàng đợi ngoại tuyến thất bại.';
}

function extractShipmentCode(item: OfflineQueueItem): string | null {
  const payload = item.payload as { shipmentCode?: unknown } | null | undefined;
  return typeof payload?.shipmentCode === 'string' && payload.shipmentCode.trim().length > 0
    ? payload.shipmentCode.trim()
    : null;
}

function buildPreview(items: OfflineQueueItem[]): OfflineQueuePreviewItem[] {
  return items.slice(0, 10).map((item) => ({
    id: item.id,
    actionType: item.actionType,
    shipmentCode: extractShipmentCode(item),
    status: item.status,
    attemptCount: item.attemptCount,
    lastError: item.lastError,
  }));
}

function isOnline(state: NetInfoState): boolean {
  return Boolean(state.isConnected) && state.isInternetReachable !== false;
}

async function resolveToken(
  tokenOrProvider: string | null | AccessTokenProvider,
): Promise<string | null> {
  if (typeof tokenOrProvider === 'function') {
    try {
      return await tokenOrProvider();
    } catch {
      return useAppStore.getState().session?.tokens.accessToken ?? null;
    }
  }

  return tokenOrProvider;
}

async function syncOfflineQueueStore(): Promise<OfflineQueueSnapshot> {
  const snapshot = await offlineQueueRepository.getSnapshot();
  useAppStore.getState().setOfflineQueueState({
    pendingCount: snapshot.stats.total,
    failedCount: snapshot.stats.failed,
    previewItems: buildPreview(snapshot.items),
  });
  return snapshot;
}

export async function hydrateOfflineQueueState(): Promise<OfflineQueueSnapshot> {
  return syncOfflineQueueStore();
}

export async function listOfflineQueueItems(): Promise<OfflineQueueItem[]> {
  const snapshot = await syncOfflineQueueStore();
  return snapshot.items;
}

export async function enqueueOfflineQueueItem(
  item: OfflineQueueItem,
): Promise<void> {
  await offlineQueueRepository.enqueue(item);
  await syncOfflineQueueStore();
}

export async function removeOfflineQueueItem(itemId: string): Promise<void> {
  await offlineQueueRepository.remove(itemId);
  await syncOfflineQueueStore();
}

export interface FlushOfflineQueueResult {
  processed: number;
  succeeded: number;
  failed: number;
  deferredOffline: boolean;
}

export async function flushOfflineQueue(
  tokenOrProvider: string | null | AccessTokenProvider,
): Promise<FlushOfflineQueueResult> {
  if (isFlushingQueue) {
    return { processed: 0, succeeded: 0, failed: 0, deferredOffline: false };
  }

  // Refresh connectivity state from OS before attempting sync so we don't mark items failed while offline.
  try {
    const netState = await NetInfo.fetch();
    const onlineNow = isOnline(netState);
    useAppStore.getState().setIsOffline(!onlineNow);
    if (!onlineNow) {
      return { processed: 0, succeeded: 0, failed: 0, deferredOffline: true };
    }
  } catch {
    if (useAppStore.getState().isOffline) {
      return { processed: 0, succeeded: 0, failed: 0, deferredOffline: true };
    }
  }

  const accessToken = await resolveToken(tokenOrProvider);
  if (!accessToken) {
    return { processed: 0, succeeded: 0, failed: 0, deferredOffline: false };
  }

  const initialSnapshot = await offlineQueueRepository.getSnapshot();
  if (initialSnapshot.items.length === 0) {
    await syncOfflineQueueStore();
    return { processed: 0, succeeded: 0, failed: 0, deferredOffline: false };
  }

  isFlushingQueue = true;
  useAppStore.getState().setOfflineSyncing(true);

  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let deferredOffline = false;

  try {
    for (const queueItem of initialSnapshot.items) {
      if (useAppStore.getState().isOffline) {
        deferredOffline = true;
        break;
      }

      processed += 1;
      const now = new Date().toISOString();
      await offlineQueueRepository.update(queueItem.id, {
        status: 'PROCESSING',
        attemptCount: queueItem.attemptCount + 1,
        lastAttemptAt: now,
        updatedAt: now,
        lastError: null,
      });

      await syncOfflineQueueStore();

      try {
        await executeOfflineQueueItem(accessToken, queueItem);
        await offlineQueueRepository.remove(queueItem.id);
        succeeded += 1;
      } catch (error) {
        if (shouldQueueOffline(error)) {
          // Network dropped mid-flush: keep item QUEUED for next reconnect instead of FAILED.
          await offlineQueueRepository.update(queueItem.id, {
            status: 'QUEUED',
            updatedAt: new Date().toISOString(),
            lastError: 'Chờ kết nối mạng ổn định để tự động đồng bộ lại.',
          });
          deferredOffline = true;
          await syncOfflineQueueStore();
          break;
        }

        failed += 1;
        await offlineQueueRepository.update(queueItem.id, {
          status: 'FAILED',
          updatedAt: new Date().toISOString(),
          lastError: toErrorMessage(error),
        });
      }

      await syncOfflineQueueStore();
    }

    if (succeeded > 0) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['tasks'] }),
        queryClient.invalidateQueries({ queryKey: ['cod'] }),
        queryClient.invalidateQueries({ queryKey: ['shipment'] }),
      ]);
    }
  } finally {
    useAppStore.getState().setOfflineSyncing(false);
    isFlushingQueue = false;
    await syncOfflineQueueStore();
  }

  return { processed, succeeded, failed, deferredOffline };
}

export function triggerOfflineQueueSyncIfOnline(): void {
  if (!currentTokenProvider) {
    return;
  }

  const pendingCount = useAppStore.getState().offlinePendingCount;
  if (pendingCount <= 0) {
    return;
  }

  void flushOfflineQueue(currentTokenProvider);
}

export function startOfflineQueueAutoRetry(
  getAccessToken: AccessTokenProvider,
): void {
  currentTokenProvider = getAccessToken;

  if (stopAutoRetryListener) {
    return;
  }

  const handleNetState = (state: NetInfoState) => {
    const online = isOnline(state);
    const wasOffline = useAppStore.getState().isOffline;
    useAppStore.getState().setIsOffline(!online);

    if (online) {
      if (wasOffline) {
        useAppStore.getState().clearGlobalError();
        void queryClient.invalidateQueries({ queryKey: ['tasks'] });
        void queryClient.invalidateQueries({ queryKey: ['cod'] });
      }
      if (currentTokenProvider) {
        void flushOfflineQueue(currentTokenProvider);
      }
    }
  };

  try {
    stopAutoRetryListener = NetInfo.addEventListener(handleNetState);
    void NetInfo.fetch()
      .then(handleNetState)
      .catch(() => {
        // Ignore network bootstrap error and rely on listener callbacks.
      });
  } catch {
    // NetInfo unavailable on this platform; fall back to periodic flush below.
  }

  // Fallback periodic retry every 20s in case Android misses a NetInfo transition event
  autoRetryIntervalId = setInterval(() => {
    if (
      currentTokenProvider &&
      !useAppStore.getState().isOffline &&
      useAppStore.getState().offlinePendingCount > 0
    ) {
      void flushOfflineQueue(currentTokenProvider);
    }
  }, 20_000);
}

export function stopOfflineQueueAutoRetry(): void {
  currentTokenProvider = null;

  if (autoRetryIntervalId) {
    clearInterval(autoRetryIntervalId);
    autoRetryIntervalId = null;
  }

  if (!stopAutoRetryListener) {
    return;
  }

  stopAutoRetryListener();
  stopAutoRetryListener = null;
}
