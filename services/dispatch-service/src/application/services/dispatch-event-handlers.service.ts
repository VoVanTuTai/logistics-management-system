import { Injectable } from '@nestjs/common';

import { TasksService } from './tasks.service';

export interface PickupApprovedPayload {
  shipment_code?: string | null;
  data?: Record<string, unknown>;
}

export interface ShipmentCreatedPayload {
  shipment_code?: string | null;
  data?: Record<string, unknown>;
}

export interface DeliveryFailedPayload {
  shipment_code?: string | null;
  occurred_at?: string | null;
  data?: Record<string, unknown>;
}

export interface NdrEventPayload {
  shipment_code?: string | null;
  data?: Record<string, unknown>;
}

export interface ReturnStartedPayload {
  shipment_code?: string | null;
  data?: Record<string, unknown>;
}

export interface DeliveryDeliveredPayload {
  shipment_code?: string | null;
  data?: Record<string, unknown>;
}

@Injectable()
export class DispatchEventHandlersService {
  constructor(private readonly tasksService: TasksService) {}

  async handleShipmentCreated(payload: ShipmentCreatedPayload): Promise<void> {
    const shipment = this.readObject(payload.data?.shipment);
    const metadata = this.readObject(shipment?.metadata);
    const createdByType = this.readString(shipment?.createdByType);
    const currentStatus = this.readString(shipment?.currentStatus);
    const intakeType = this.readString(metadata?.intakeType);
    const pickupClassification = this.readString(metadata?.pickupClassification);
    const source = this.readString(metadata?.source) ?? '';
    const platform = this.readString(metadata?.platform) ?? '';
    const skipCourierPickup = metadata?.skipCourierPickup === true;

    const isCounterOrder =
      intakeType === 'COUNTER_WALK_IN' ||
      pickupClassification === 'COUNTER_DROP_OFF' ||
      metadata?.pickupType === 'COUNTER' ||
      skipCourierPickup ||
      createdByType === 'OPS' ||
      currentStatus === 'PICKUP_COMPLETED' ||
      source.startsWith('ops-web') ||
      platform.startsWith('OPS_');

    if (isCounterOrder) {
      // Đơn hàng tạo tại quầy từ OPS-Web đã tiếp nhận trực tiếp tại quầy bưu cục.
      // Không tạo/bắn task PICKUP cho Courier App!
      return;
    }

    await this.tasksService.createTaskFromPickupApproved({
      shipment_code: payload.shipment_code ?? null,
      note: this.readString(payload.data?.note),
    });
  }

  async handlePickupRequested(payload: PickupApprovedPayload): Promise<void> {
    await this.createPickupTask(payload);
  }

  async handlePickupApproved(payload: PickupApprovedPayload): Promise<void> {
    await this.createPickupTask(payload);
  }

  private async createPickupTask(payload: PickupApprovedPayload): Promise<void> {
    const pickupRequest = this.readObject(payload.data?.pickup_request);
    const pickupRequestId =
      this.readString(payload.data?.pickup_request_id) ??
      this.readString(pickupRequest?.id);
    const pickupItems = Array.isArray(pickupRequest?.items)
      ? pickupRequest.items
      : [];
    const firstPickupItem = this.readObject(pickupItems[0]);
    const pickupRequestShipmentCode = this.readString(
      firstPickupItem?.shipmentCode,
    );

    await this.tasksService.createTaskFromPickupApproved({
      pickup_request_id: pickupRequestId,
      shipment_code: payload.shipment_code ?? pickupRequestShipmentCode ?? null,
      note: this.readString(payload.data?.note),
    });
  }

  async handleDeliveryFailed(payload: DeliveryFailedPayload): Promise<void> {
    const attempt = this.readObject(payload.data?.deliveryAttempt) ?? this.readObject(payload.data?.delivery_attempt);
    const shipmentCode =
      payload.shipment_code ??
      this.readString(attempt?.shipmentCode) ??
      this.readString(attempt?.shipment_code) ??
      null;

    await this.tasksService.handleDeliveryFailed({
      shipment_code: shipmentCode,
      taskId: this.readString(attempt?.taskId) ?? this.readString(attempt?.task_id),
      occurredAt: payload.occurred_at ?? this.readString(attempt?.updatedAt) ?? this.readString(attempt?.occurredAt),
      note: this.readString(attempt?.note) ?? this.readString(payload.data?.note),
    });
  }

  async handleNdrCreated(payload: NdrEventPayload): Promise<void> {
    const ndrCase =
      this.readObject(payload.data?.ndrCase) ??
      this.readObject(payload.data?.ndr_case);
    const shipmentCode =
      payload.shipment_code ??
      this.readString(ndrCase?.shipmentCode) ??
      this.readString(ndrCase?.shipment_code) ??
      null;

    await this.tasksService.handleNdrCreated({
      shipment_code: shipmentCode,
      ndrCase,
    });
  }

  async handleNdrRescheduled(payload: NdrEventPayload): Promise<void> {
    const ndrCase =
      this.readObject(payload.data?.ndrCase) ??
      this.readObject(payload.data?.ndr_case);
    const shipmentCode =
      payload.shipment_code ??
      this.readString(ndrCase?.shipmentCode) ??
      this.readString(ndrCase?.shipment_code) ??
      null;

    await this.tasksService.handleNdrRescheduled({
      shipment_code: shipmentCode,
      ndrCase,
    });
  }

  async handleReturnStarted(payload: ReturnStartedPayload): Promise<void> {
    const returnCase = this.readObject(payload.data?.returnCase) ?? this.readObject(payload.data?.return_case);
    const shipmentCode =
      payload.shipment_code ??
      this.readString(returnCase?.shipmentCode) ??
      this.readString(returnCase?.shipment_code);
    const note =
      this.readString(returnCase?.note) ??
      this.readString(payload.data?.note) ??
      'generated_from_return_started';

    await this.tasksService.handleReturnStarted({
      shipment_code: shipmentCode,
      note,
    });
  }

  async handleDeliveryDelivered(payload: DeliveryDeliveredPayload): Promise<void> {
    const taskId = this.readDeliveryTaskId(payload.data);
    if (taskId) {
      await this.tasksService.updateStatus(taskId, { status: 'COMPLETED' });
      return;
    }

    const shipmentCode =
      payload.shipment_code ?? this.readDeliveryShipmentCode(payload.data);
    if (!shipmentCode) {
      return;
    }

    const assignedDeliveryTasks = await this.tasksService.list({
      shipmentCode,
      taskType: 'DELIVERY',
      status: 'ASSIGNED',
    });

    const taskToComplete = assignedDeliveryTasks[0];
    if (!taskToComplete) {
      return;
    }

    await this.tasksService.updateStatus(taskToComplete.id, {
      status: 'COMPLETED',
    });
  }

  async handleScanInbound(payload: Record<string, any>): Promise<void> {
    const shipmentCode =
      this.readString(payload?.shipment_code) ||
      this.readString(payload?.shipmentCode) ||
      this.readString(payload?.data?.scanEvent?.shipmentCode) ||
      null;

    const locationCode =
      this.readString(payload?.location?.location_code) ||
      this.readString(payload?.location?.locationCode) ||
      (typeof payload?.location === 'string' ? payload.location.trim() : null) ||
      this.readString(payload?.data?.scanEvent?.locationCode) ||
      this.readString(payload?.data?.locationCode) ||
      null;

    if (!shipmentCode || !locationCode) {
      return;
    }

    const hasFutureReschedule = await this.tasksService.hasFutureRescheduledNdr(
      shipmentCode,
    );
    if (hasFutureReschedule) {
      return;
    }

    await this.tasksService.autoAssignDeliveryTask(shipmentCode, locationCode);
  }

  private readDeliveryTaskId(data: Record<string, unknown> | undefined): string | null {
    const deliveryAttempt = this.readDeliveryAttempt(data);
    if (!deliveryAttempt) {
      return null;
    }

    return this.readString(deliveryAttempt.taskId) ?? this.readString(deliveryAttempt.task_id);
  }

  private readDeliveryShipmentCode(
    data: Record<string, unknown> | undefined,
  ): string | null {
    const deliveryAttempt = this.readDeliveryAttempt(data);
    if (!deliveryAttempt) {
      return null;
    }

    return (
      this.readString(deliveryAttempt.shipmentCode) ??
      this.readString(deliveryAttempt.shipment_code)
    );
  }

  private readDeliveryAttempt(
    data: Record<string, unknown> | undefined,
  ): Record<string, unknown> | null {
    if (!data) {
      return null;
    }

    return (
      this.readObject(data.deliveryAttempt) ?? this.readObject(data.delivery_attempt)
    );
  }

  private readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null;
  }

  private readObject(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }

    return value as Record<string, unknown>;
  }
}
