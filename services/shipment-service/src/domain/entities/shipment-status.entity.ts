export const SHIPMENT_CURRENT_STATUSES = [
  'AWAITING_PAYMENT',
  'CREATED',
  'UPDATED',
  'PICKUP_COMPLETED',
  'TASK_ASSIGNED',
  'MANIFEST_SEALED',
  'MANIFEST_RECEIVED',
  'MANIFEST_UNSEALED',
  'SEND_GOODS',
  'IN_TRANSIT',
  'INVENTORY_CHECK',
  'SCAN_INBOUND',
  'SCAN_OUTBOUND',
  'DELIVERED',
  'DELIVERY_FAILED',
  'NDR_CREATED',
  'EXCEPTION',
  'RETURN_STARTED',
  'RETURN_COMPLETED',
  'CANCELLED',
] as const;

export type ShipmentCurrentStatus = (typeof SHIPMENT_CURRENT_STATUSES)[number];

export const SHIPMENT_CONSUMED_EVENT_TYPES = [
  'pickup.requested',
  'pickup.approved',
  'scan.pickup_confirmed',
  'task.assigned',
  'manifest.sealed',
  'manifest.received',
  'manifest.unsealed',
  'scan.inbound',
  'scan.outbound',
  'delivery.attempted',
  'delivery.delivered',
  'delivery.failed',
  'ndr.created',
  'ndr.rescheduled',
  'return.started',
  'return.completed',
] as const;

export type ShipmentConsumedEventType =
  (typeof SHIPMENT_CONSUMED_EVENT_TYPES)[number];
