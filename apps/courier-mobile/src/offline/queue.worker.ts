import { collectCod } from '../features/cod/cod.api';
import type { CollectCodPayload } from '../features/cod/cod.types';
import { submitDeliveryFailAction } from '../features/delivery/delivery-fail.api';
import { submitDeliverySuccessAction } from '../features/delivery/delivery-success.api';
import type { DeliveryFailPayload, DeliverySuccessPayload } from '../features/delivery/delivery.types';
import { submitHubScanAction } from '../features/scan/hub.api';
import type { HubScanCommand } from '../features/scan/hub.types';
import { submitPickupScanAction } from '../features/scan/pickup.api';
import type { PickupScanCommand } from '../features/scan/pickup.types';
import { tasksApi } from '../features/tasks/tasks.api';
import type { OfflineQueueItem } from './queue.types';

async function bestEffortUpdateTaskStatus(
  accessToken: string,
  taskId: string | null | undefined,
  status: 'COMPLETED' | 'CANCELLED',
): Promise<void> {
  if (!taskId) {
    return;
  }

  try {
    await tasksApi.updateTaskStatus(accessToken, taskId, status);
  } catch {
    // Task may already be completed or closed server-side.
  }
}

export async function executeOfflineQueueItem(
  accessToken: string,
  item: OfflineQueueItem,
): Promise<void> {
  switch (item.actionType) {
    case 'SCAN_PICKUP':
      await submitPickupScanAction(accessToken, item.payload as PickupScanCommand);
      return;
    case 'SCAN_INBOUND':
      await submitHubScanAction(accessToken, {
        ...(item.payload as HubScanCommand),
        mode: 'INBOUND',
      });
      return;
    case 'SCAN_OUTBOUND':
      await submitHubScanAction(accessToken, {
        ...(item.payload as HubScanCommand),
        mode: 'OUTBOUND',
      });
      return;
    case 'DELIVERY_SUCCESS': {
      const payload = item.payload as DeliverySuccessPayload;
      await submitDeliverySuccessAction(accessToken, payload);
      await bestEffortUpdateTaskStatus(accessToken, payload.taskId, 'COMPLETED');
      return;
    }
    case 'DELIVERY_FAIL': {
      const payload = item.payload as DeliveryFailPayload;
      await submitDeliveryFailAction(accessToken, payload);
      await bestEffortUpdateTaskStatus(accessToken, payload.taskId, 'CANCELLED');
      return;
    }
    case 'COD_COLLECT':
      await collectCod(item.payload as CollectCodPayload, accessToken);
      return;
    default:
      throw new Error(`Unsupported offline queue action: ${item.actionType}`);
  }
}
