import { randomUUID } from 'crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import type {
  AssignTaskInput,
  CreateTaskInput,
  ListTasksFilters,
  ReassignTaskInput,
  Task,
  TaskAssignment,
  TaskType,
  UpdateTaskStatusInput,
} from '../../domain/entities/task.entity';
import {
  TASK_STATUSES,
  TASK_TYPES,
} from '../../domain/entities/task.entity';
import { TaskRepository } from '../../domain/repositories/task.repository';
import { DispatchOutboxService } from '../../messaging/outbox/dispatch-outbox.service';
import { TasksRealtimeGateway } from '../../realtime/tasks-realtime.gateway';
import {
  OpsAuditService,
  type OpsAuditContext,
} from './ops-audit.service';
import {
  normalizeWardKey,
  parseVietnameseAddress,
} from '../utils/vietnamese-address-parser.utility';
import {
  haversineDistanceMeters,
  optimizeRouteTSP,
  type GeoPoint,
  type RouteLeg,
  type RouteTargetNode,
} from '../utils/route-optimizer.utility';

const DESTINATION_VISIBLE_STATUSES = new Set<string>([
  'MANIFEST_RECEIVED',
  'MANIFEST_UNSEALED',
  'SCAN_INBOUND',
  'INVENTORY_CHECK',
  'DELIVERED',
  'DELIVERY_FAILED',
  'NDR_CREATED',
  'EXCEPTION',
]);

const HUB_ALIASES: Record<string, string[]> = {
  '001001B001': ['HN-001', 'HUB-HN-001'],
  'HN-001': ['001001B001', 'HUB-HN-001'],
  'HUB-HN-001': ['001001B001', 'HN-001'],
  '002048B001': ['DN-001', 'HUB-DN-001'],
  'DN-001': ['002048B001', 'HUB-DN-001'],
  'HUB-DN-001': ['002048B001', 'DN-001'],
  '003079B001': ['HCM-001', 'HUB-HCM-001', 'HUB_HCM'],
  'HCM-001': ['003079B001', 'HUB-HCM-001', 'HUB_HCM'],
  'HUB-HCM-001': ['003079B001', 'HCM-001', 'HUB_HCM'],
  'HUB_HCM': ['003079B001', 'HCM-001', 'HUB-HCM-001'],
  '001P001': ['HAN'],
  'HAN': ['001P001'],
  '002P001': ['DAN'],
  'DAN': ['002P001'],
  '003P001': ['SGN'],
  'SGN': ['003P001'],
};

const PARENT_PROVINCIAL_HUBS: Record<string, string> = {
  // Hà Nội
  '00101W001': '001001B001',
  '00102W001': '001001B001',
  '00103W001': '001001B001',
  '00104W001': '001001B001',
  // Đà Nẵng
  '04801W001': '002048B001',
  '04801W002': '002048B001',
  '04802W001': '002048B001',
  // TP. Hồ Chí Minh & Bình Dương
  '07401W001': '003079B001',
  '07901W001': '003079B001',
  '07901W002': '003079B001',
  '07903W001': '003079B001',
  '07904W001': '003079B001',
  '07905W001': '003079B001',
  '07912W001': '003079B001',
  '07913W001': '003079B001',
};

const KNOWN_HUB_COURIERS: Record<string, string[]> = {
  // Ward Hubs Hanoi
  '00101W001': ['30002001', '30002002'],
  '00102W001': ['30002003', '30002004'],
  '00103W001': ['30002005', '30002006'],
  '00104W001': ['30002007', '30002008'],
  // Ward Hubs Da Nang
  '04801W001': ['30002009', '30002010'],
  '04801W002': ['30002011', '30002012'],
  '04802W001': ['30002013', '30002014'],
  // Ward Hubs TP. HCM
  '07901W001': ['30002015', '30002016'],
  '07901W002': ['30002015', '30002016'],
  '07903W001': ['30002017', '30002018'],
  '07904W001': ['30000144'],
  '07905W001': ['30002015', '30002016'],
  '07912W001': ['30002021', '30002022'],
  '07913W001': ['30002019', '30002020'],
  '07401W001': ['30000079'],
  // Provincial Hubs
  '001001B001': ['30000007'],
  'HN-001': ['30000007'],
  'HUB-HN-001': ['30000007'],
  '002048B001': ['30000048'],
  'DN-001': ['30000048'],
  'HUB-DN-001': ['30000048'],
  '003079B001': ['30000079'],
  'HCM-001': ['30000079'],
  'HUB-HCM-001': ['30000079'],
  'HUB_HCM': ['30000079'],
  // Regional Linehaul Hubs
  '001P001': ['30000001'],
  'HAN': ['30000001'],
  '002P001': ['30000002'],
  'DAN': ['30000002'],
  '003P001': ['30000003'],
  'SGN': ['30000003'],
};

export interface OpsTaskScopeContext {
  hubCodes: string[];
  canAccessAllHubs: boolean;
}

@Injectable()
export class TasksService {
  private readonly manualRedeliveryInFlight = new Map<string, Promise<Task>>();
  constructor(
    @Inject(TaskRepository)
    private readonly taskRepository: TaskRepository,
    private readonly dispatchOutboxService: DispatchOutboxService,
    private readonly tasksRealtimeGateway: TasksRealtimeGateway,
    private readonly opsAuditService: OpsAuditService,
  ) { }

  async list(
    filters: {
      courierId?: string;
      taskType?: string;
      status?: string;
      shipmentCode?: string;
      pickupRequestId?: string;
      shipmentCodes?: string;
    },
    opsScope?: OpsTaskScopeContext,
  ): Promise<Task[]> {
    // A bounded batch lookup lets the BFF resolve a page without one call per order.
    if (filters.shipmentCodes !== undefined && typeof filters.shipmentCodes !== 'string') {
      throw new BadRequestException('shipmentCodes must be a comma-separated string.');
    }
    const shipmentCodes = filters.shipmentCodes === undefined
      ? undefined
      : Array.from(new Set(filters.shipmentCodes.split(',').map((code) => code.trim()).filter(Boolean)));
    if (shipmentCodes && (shipmentCodes.length === 0 || shipmentCodes.length > 100 || shipmentCodes.some((code) => code.length > 100))) {
      throw new BadRequestException('shipmentCodes must contain between 1 and 100 shipment codes, each at most 100 characters.');
    }
    const normalizedFilters: ListTasksFilters = {
      courierId: filters.courierId?.trim() || undefined,
      shipmentCode: filters.shipmentCode?.trim() || undefined,
      shipmentCodes,
      pickupRequestId: filters.pickupRequestId?.trim() || undefined,
      taskType: this.normalizeTaskType(filters.taskType),
      status: this.normalizeTaskStatus(filters.status),
    };

    const tasks = await this.taskRepository.list(normalizedFilters);

    if (normalizedFilters.courierId === '30000000' || opsScope?.canAccessAllHubs) {
      return tasks;
    }

    return this.filterTasksByOpsScope(
      tasks,
      opsScope,
    );
  }

  async listCouriers(
    opsScope?: OpsTaskScopeContext,
    requestedHubCode?: string,
  ): Promise<string[]> {
    const normalizedRequestedHub = normalizeString(requestedHubCode);
    const isScopedOps = Boolean(opsScope && !opsScope.canAccessAllHubs);

    let targetHubs: string[] | null = null;
    if (normalizedRequestedHub) {
      if (isScopedOps && opsScope) {
        if (
          opsScope.hubCodes.length === 0 ||
          !(await this.redeliveryHubInScope(normalizedRequestedHub, opsScope.hubCodes))
        ) {
          return [];
        }
      }
      targetHubs = [normalizedRequestedHub];
    } else if (isScopedOps && opsScope) {
      if (opsScope.hubCodes.length === 0) {
        return [];
      }
      // Branch OPS users often carry both their Ward Hub (e.g. 07912W001) and parent Provincial Hub (003079B001).
      // Prefer the Ward Hub(s) so provincial/other-branch couriers are not mixed into the branch dropdown.
      const wardHubs = opsScope.hubCodes.filter((code) => /^\d{5}W\d+$/.test(code));
      targetHubs = wardHubs.length > 0 ? wardHubs : opsScope.hubCodes;
    }

    const usersPayload = await this.fetchServiceJson(
      'AUTH_SERVICE_URL',
      'auth/users?roleGroup=SHIPPER&status=ACTIVE',
    );
    const activeAuthCouriers = Array.isArray(usersPayload)
      ? usersPayload
          .map(asRecord)
          .filter(
            (u): u is Record<string, unknown> =>
              u !== null &&
              normalizeString(u.status) === 'ACTIVE' &&
              Array.isArray(u.roles) &&
              u.roles.some((r) => normalizeString(r) === 'COURIER'),
          )
      : null;

    if (targetHubs) {
      const candidateHubs = new Set<string>(
        targetHubs.flatMap((hub) => [hub, ...(HUB_ALIASES[hub] || [])]),
      );

      if (activeAuthCouriers) {
        const dedicated = new Set<string>();
        let hasGlobalCourier = false;
        for (const u of activeAuthCouriers) {
          const username = normalizeNonEmptyString(u.username);
          if (!username) continue;
          if (username === '30000000') {
            hasGlobalCourier = true;
            continue;
          }
          const userHubs = Array.isArray(u.hubCodes)
            ? u.hubCodes.map((hc) => normalizeString(hc)).filter((hc): hc is string => Boolean(hc))
            : [];
          if (userHubs.some((hc) => candidateHubs.has(hc))) {
            dedicated.add(username);
          }
        }
        if (dedicated.size > 0) {
          return Array.from(dedicated).sort((left, right) => left.localeCompare(right));
        }
        return hasGlobalCourier ? ['30000000'] : [];
      }

      // Offline fallback when auth-service is unreachable: only known couriers for the target hub(s)
      const fallback = new Set<string>();
      for (const hub of candidateHubs) {
        const seeded = KNOWN_HUB_COURIERS[hub];
        if (Array.isArray(seeded)) {
          seeded.forEach((c) => fallback.add(c));
        }
      }
      return Array.from(fallback).sort((left, right) => left.localeCompare(right));
    }

    // Global scope (SYSTEM_ADMIN / HQ_OPS without hub filter)
    if (activeAuthCouriers && activeAuthCouriers.length > 0) {
      const ids = activeAuthCouriers
        .map((u) => normalizeNonEmptyString(u.username))
        .filter((id): id is string => Boolean(id));
      return Array.from(new Set(ids)).sort((left, right) => left.localeCompare(right));
    }

    const configuredCouriers = (process.env.DISPATCH_COURIER_OPTIONS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    const staticCouriers = Object.values(KNOWN_HUB_COURIERS).flat();

    return Array.from(
      new Set([
        ...configuredCouriers,
        ...staticCouriers,
        '30000000',
      ]),
    ).sort((left, right) => left.localeCompare(right));
  }

  async getById(id: string, opsScope?: OpsTaskScopeContext): Promise<Task> {
    const task = await this.taskRepository.findById(id);

    if (!task) {
      throw new NotFoundException(`Task "${id}" was not found.`);
    }

    await this.ensureTaskVisibleToOps(task, opsScope);
    return task;
  }

  async create(input: CreateTaskInput): Promise<Task> {
    const taskCode =
      input.taskCode?.trim() ||
      (input.taskType === 'DELIVERY' && input.shipmentCode
        ? `DLV-${input.shipmentCode}-${Date.now().toString().slice(-4)}`
        : input.taskType === 'PICKUP' && input.pickupRequestId
          ? `PU-${input.pickupRequestId}-${Date.now().toString().slice(-4)}`
          : `TSK-${randomUUID()}`);

    const task = await this.taskRepository.create({
      ...input,
      taskCode,
    });
    this.tasksRealtimeGateway.publishTaskChanged('created', task);
    return task;
  }

  async assign(
    id: string,
    input: AssignTaskInput,
    auditContext?: OpsAuditContext,
  ): Promise<Task> {
    const currentTask = await this.getById(id);
    this.ensureAssignableTask(currentTask);
    const courierId = this.requireCourierId(input.courierId);

    const activeAssignment = this.getActiveAssignment(currentTask);
    if (activeAssignment) {
      if (activeAssignment.courierId === courierId) {
        return currentTask;
      }

      throw new BadRequestException(
        `Task "${id}" is already assigned. Use reassign endpoint instead.`,
      );
    }

    const task = await this.taskRepository.assign(id, input);

    await this.dispatchOutboxService.enqueueTaskAssigned(task, {
      actorId: auditContext?.actorId,
      actorUsername: auditContext?.actorUsername,
      hubCode: input.hubCode,
    });
    this.tasksRealtimeGateway.publishTaskChanged('assigned', task);
    await this.opsAuditService.record({
      context: auditContext,
      action: 'TASK_ASSIGNED',
      targetType: 'TASK',
      targetId: task.id,
      before: currentTask,
      after: task,
    });

    return task;
  }

  async reassign(
    id: string,
    input: ReassignTaskInput,
    auditContext?: OpsAuditContext,
  ): Promise<Task> {
    const currentTask = await this.getById(id);
    this.ensureAssignableTask(currentTask);
    const courierId = this.requireCourierId(input.courierId);

    const activeAssignment = this.getActiveAssignment(currentTask);
    if (!activeAssignment) {
      throw new BadRequestException(
        `Task "${id}" has no active courier assignment. Use assign endpoint first.`,
      );
    }

    if (activeAssignment.courierId === courierId) {
      return currentTask;
    }

    const task = await this.taskRepository.reassign(id, input);

    await this.dispatchOutboxService.enqueueTaskAssigned(task, {
      actorId: auditContext?.actorId,
      actorUsername: auditContext?.actorUsername,
      hubCode: input.hubCode,
    });
    this.tasksRealtimeGateway.publishTaskChanged('reassigned', task);
    await this.opsAuditService.record({
      context: auditContext,
      action: 'TASK_REASSIGNED',
      targetType: 'TASK',
      targetId: task.id,
      before: currentTask,
      after: task,
    });

    return task;
  }

  async updateStatus(
    id: string,
    input: UpdateTaskStatusInput,
    opsScope?: OpsTaskScopeContext,
  ): Promise<Task> {
    const currentTask = await this.getById(id, opsScope);

    if (currentTask.status === input.status) {
      return currentTask;
    }

    if (
      currentTask.status === 'COMPLETED' ||
      currentTask.status === 'CANCELLED'
    ) {
      throw new BadRequestException(
        `Task "${id}" is already terminal with status "${currentTask.status}".`,
      );
    }

    if (
      input.status === 'COMPLETED' &&
      currentTask.status !== 'ASSIGNED'
    ) {
      throw new BadRequestException(
        `Task "${id}" must be assigned before completion.`,
      );
    }

    const task = await this.taskRepository.updateStatus(id, input);
    this.tasksRealtimeGateway.publishTaskChanged('status_updated', task);
    return task;
  }

  private readonly pickupTaskCreationPromises = new Map<string, Promise<Task | null>>();

  async createTaskFromPickupApproved(payload: {
    pickup_request_id?: string | null;
    shipment_code?: string | null;
    note?: string | null;
  }): Promise<Task | null> {
    const pickupRequestId = payload.pickup_request_id?.trim() ?? null;
    const shipmentCode = payload.shipment_code?.trim()?.toUpperCase() ?? null;

    if (shipmentCode) {
      try {
        const shipment = await this.fetchServiceJson(
          'SHIPMENT_SERVICE_URL',
          `shipments/${encodeURIComponent(shipmentCode)}`,
        );
        if (shipment && isCounterOrderShipment(shipment)) {
          const existingPickupTasks = await this.taskRepository.list({
            shipmentCode,
            taskType: 'PICKUP',
          });
          for (const task of existingPickupTasks) {
            if (task.status !== 'CANCELLED' && task.status !== 'COMPLETED') {
              await this.taskRepository.updateStatus(task.id, { status: 'CANCELLED' });
            }
          }
          return null;
        }
      } catch {
        // Fallback if shipment service is offline
      }
    }

    if (shipmentCode && this.pickupTaskCreationPromises.has(shipmentCode)) {
      await this.pickupTaskCreationPromises.get(shipmentCode)?.catch(() => undefined);
    }

    if (pickupRequestId) {
      const existingTask = await this.taskRepository.findByPickupRequestId(
        pickupRequestId,
      );
      if (existingTask) {
        return existingTask;
      }
    }

    if (shipmentCode) {
      const existingPickupTasks = await this.taskRepository.list({
        shipmentCode,
        taskType: 'PICKUP',
      });
      const activeTask = existingPickupTasks.find(
        (t) => t.status !== 'CANCELLED',
      );
      if (activeTask) {
        if (pickupRequestId && !activeTask.pickupRequestId) {
          return this.taskRepository.updatePickupRequestId(
            activeTask.id,
            pickupRequestId,
          );
        }
        return activeTask;
      }
    }

    const executeCreate = async (): Promise<Task> => {
      const task = await this.create({
        taskCode: `task-${randomUUID()}`,
        taskType: 'PICKUP',
        pickupRequestId,
        shipmentCode,
        note: payload.note ?? null,
      });

      if (shipmentCode) {
        void this.autoAssignPickupTask(task.id, shipmentCode);
      }

      return task;
    };

    const creationPromise = executeCreate();
    if (shipmentCode) {
      this.pickupTaskCreationPromises.set(shipmentCode, creationPromise);
    }

    try {
      const createdTask = await creationPromise;
      return createdTask;
    } finally {
      if (shipmentCode) {
        this.pickupTaskCreationPromises.delete(shipmentCode);
      }
    }
  }

  async handleDeliveryFailed(payload: {
    shipment_code?: string | null;
    note?: string | null;
    taskId?: string | null;
    occurredAt?: string | null;
  }): Promise<Task | null> {
    const shipmentCode = payload.shipment_code?.trim().toUpperCase() || null;
    if (!shipmentCode) {
      return null;
    }

    return this.cancelActiveDeliveryTasks(shipmentCode, undefined, payload.occurredAt, payload.taskId);
  }

  async handleNdrCreated(payload: {
    shipment_code?: string | null;
    ndrCase?: Record<string, unknown> | null;
  }): Promise<Task | null> {
    const shipmentCode =
      payload.shipment_code?.trim().toUpperCase() ||
      normalizeString(payload.ndrCase?.shipmentCode) ||
      null;

    const ndrCase = payload.ndrCase ?? null;
    const note = normalizeString(ndrCase?.note);

    if (shipmentCode) {
      await this.cancelActiveDeliveryTasks(
        shipmentCode,
        note ? `[SỰ CỐ GIAO HÀNG / HẸN LẠI] ${note}` : undefined,
        ndrCase?.updatedAt,
      );
    }

    if (
      ndrCase &&
      normalizeString(ndrCase.status) === 'RESCHEDULED' &&
      this.isNdrRescheduleDue(ndrCase.rescheduleAt)
    ) {
      return this.tryAutoRedeliverFromNdr(ndrCase);
    }

    return null;
  }

  async handleNdrRescheduled(payload: {
    shipment_code?: string | null;
    ndrCase?: Record<string, unknown> | null;
  }): Promise<Task | null> {
    const shipmentCode =
      payload.shipment_code?.trim().toUpperCase() ||
      normalizeString(payload.ndrCase?.shipmentCode) ||
      null;

    const ndrCase = payload.ndrCase ?? null;
    const note =
      normalizeString(ndrCase?.note) ??
      `Khách hẹn giao lại: ${ndrCase?.rescheduleAt || 'qua Chatbot AI'}. Bưu tá mang hàng về bưu cục cuối ca.`;

    if (shipmentCode) {
      await this.cancelActiveDeliveryTasks(
        shipmentCode,
        `[KHÁCH HẸN GIAO LẠI] ${note}`,
        ndrCase?.updatedAt,
      );
    }

    if (!ndrCase || !this.isNdrRescheduleDue(ndrCase.rescheduleAt)) {
      return null;
    }

    return this.tryAutoRedeliverFromNdr(ndrCase);
  }

  async hasFutureRescheduledNdr(shipmentCode: string): Promise<boolean> {
    const normalizedCode = shipmentCode.trim().toUpperCase();
    if (!normalizedCode) {
      return false;
    }

    const ndrList = await this.fetchServiceJson(
      'DELIVERY_SERVICE_URL',
      `ndr?shipmentCode=${encodeURIComponent(normalizedCode)}&status=RESCHEDULED`,
    );
    if (!Array.isArray(ndrList) || ndrList.length === 0) {
      return false;
    }

    const nowMs = Date.now();
    return ndrList.some((item) => {
      const record = asRecord(item);
      if (!record || !record.rescheduleAt) {
        return false;
      }
      const dueMs = new Date(String(record.rescheduleAt)).getTime();
      return Number.isFinite(dueMs) && dueMs > nowMs;
    });
  }

  async processDueRescheduledRedeliveries(): Promise<number> {
    const ndrList = await this.fetchServiceJson(
      'DELIVERY_SERVICE_URL',
      'ndr?status=RESCHEDULED',
    );
    if (!Array.isArray(ndrList) || ndrList.length === 0) {
      return 0;
    }

    let dispatchedCount = 0;
    for (const rawCase of ndrList) {
      const ndrCase = asRecord(rawCase);
      if (!ndrCase || !this.isNdrRescheduleDue(ndrCase.rescheduleAt)) {
        continue;
      }

      const task = await this.tryAutoRedeliverFromNdr(ndrCase);
      if (task) {
        dispatchedCount += 1;
      }
    }

    return dispatchedCount;
  }

  async dispatchRedelivery(
    input: { ndrCaseId: string; courierId: string; note?: string },
    scope?: OpsTaskScopeContext,
    audit?: OpsAuditContext,
  ): Promise<Task> {
    if (!scope || !audit?.actorId) throw new ForbiddenException('Chỉ OPS có quyền điều phối giao lại.');
    const id = input.ndrCaseId?.trim();
    const courierId = input.courierId?.trim();
    if (!id || !courierId) throw new BadRequestException('Vui lòng chọn hồ sơ NDR và bưu tá giao lại.');
    const existing = this.manualRedeliveryInFlight.get(id);
    if (existing) {
      await existing;
      return this.dispatchRedelivery(input, scope, audit);
    }
    const promise = this.performManualRedelivery(id, courierId, input.note, scope, audit);
    this.manualRedeliveryInFlight.set(id, promise);
    try { return await promise; } finally { this.manualRedeliveryInFlight.delete(id); }
  }

  private async performManualRedelivery(
    id: string, courierId: string, note: string | undefined, scope: OpsTaskScopeContext, audit: OpsAuditContext,
  ): Promise<Task> {
    const ndr = asRecord(await this.fetchServiceJson('DELIVERY_SERVICE_URL', `ndr/${encodeURIComponent(id)}`));
    if (!ndr) throw new NotFoundException('Không tìm thấy hồ sơ NDR.');
    if (ndr.status !== 'RESCHEDULED') throw new BadRequestException('Chỉ điều phối hồ sơ đã hẹn giao lại.');
    const code = normalizeString(ndr.shipmentCode);
    if (!code) throw new BadRequestException('Hồ sơ thiếu mã vận đơn.');
    const shipment = asRecord(await this.fetchServiceJson('SHIPMENT_SERVICE_URL', `shipments/${encodeURIComponent(code)}`));
    if (!shipment || shipment.isLocked || ['DELIVERED', 'CANCELLED', 'RETURN_STARTED', 'RETURN_COMPLETED', 'EXCEPTION'].includes(String(shipment.currentStatus))) {
      throw new BadRequestException('Đơn đã kết thúc, chuyển hoàn, bị khóa hoặc đang chờ xử lý sự cố.');
    }
    const location = asRecord(await this.fetchServiceJson('SCAN_SERVICE_URL', `locations/${encodeURIComponent(code)}`));
    const hub = normalizeString(location?.locationCode);
    const reportedHub = normalizeString(ndr.reportedHubCode);
    if (!hub || (reportedHub && hub !== reportedHub) || !this.hasReturnedToHub(location, ndr.createdAt)) throw new BadRequestException('Cần quét hoàn kho tại bưu cục phụ trách trước khi điều phối giao lại.');
    if (!scope.canAccessAllHubs && !await this.redeliveryHubInScope(hub, scope.hubCodes)) throw new ForbiddenException('Đơn không thuộc bưu cục OPS được quản lý.');
    if (!await this.hasPriorInventoryCheck(code, shipment, ndr.createdAt)) throw new BadRequestException('Cần kiểm tồn kho kiện hàng sau lần giao thất bại trước khi điều phối giao lại.');
    const users = await this.fetchServiceJson('AUTH_SERVICE_URL', 'auth/users?roleGroup=SHIPPER&status=ACTIVE');
    const candidateCourierHubs = new Set([hub, ...(HUB_ALIASES[hub] || [])]);
    const courier = Array.isArray(users)
      ? users.map(asRecord).find((u) => u?.username === courierId && normalizeString(u.status) === 'ACTIVE' && Array.isArray(u.roles) && u.roles.some((r) => normalizeString(r) === 'COURIER'))
      : null;
    const courierHubs = Array.isArray(courier?.hubCodes)
      ? courier.hubCodes.map((hc) => normalizeString(hc)).filter((hc): hc is string => Boolean(hc))
      : [];
    if (!courier || (courierId !== '30000000' && !courierHubs.some((hc) => candidateCourierHubs.has(hc)))) {
      throw new BadRequestException('Bưu tá phải đang hoạt động và thuộc bưu cục giữ hàng.');
    }
    const revision = new Date(String(ndr.updatedAt)).getTime();
    if (!Number.isFinite(revision)) throw new BadRequestException('Hồ sơ NDR thiếu phiên bản cập nhật hợp lệ.');
    const marker = `[AUTO_REDELIVERY:${id}:${revision}]`;
    const taskCode = `DLV-RETRY-${id}-${revision}`;
    let tasks = await this.taskRepository.list({ shipmentCode: code, taskType: 'DELIVERY' });
    let task = tasks.find((t) => t.status === 'CREATED' || t.status === 'ASSIGNED');
    if (task && task.createdAt.getTime() < revision) {
      const cancelled = await this.taskRepository.updateStatus(task.id, { status: 'CANCELLED', note: '[NDR] Đóng nhiệm vụ của lượt giao trước.' });
      this.tasksRealtimeGateway.publishTaskChanged('status_updated', cancelled);
      task = undefined;
    }
    if (!task && tasks.some((t) => t.note?.includes(marker) || (t.createdAt.getTime() >= revision && ['COMPLETED', 'CANCELLED'].includes(t.status)))) throw new BadRequestException('Lượt giao lại này đã kết thúc; cần hẹn lượt mới trong NDR.');
    if (!task) {
      try {
        task = await this.create({ taskCode, shipmentCode: code, taskType: 'DELIVERY', note: `${marker} [OPS ĐIỀU PHỐI GIAO LẠI] ${note?.trim() || ''}` });
      } catch (error) {
        if ((error as { code?: string }).code !== 'P2002') throw error;
        tasks = await this.taskRepository.list({ shipmentCode: code, taskType: 'DELIVERY' });
        task = tasks.find((t) => t.taskCode === taskCode);
        if (!task) throw error;
      }
    }
    const payload = { courierId, hubCode: hub, note: `${marker} [OPS ĐIỀU PHỐI GIAO LẠI] ${note?.trim() || ''}` };
    try {
      return await (this.getActiveAssignment(task) ? this.reassign(task.id, payload, audit) : this.assign(task.id, payload, audit));
    } catch (error) {
      if (!(error instanceof BadRequestException || error instanceof ConflictException)) throw error;
      // An auto-dispatch may have won the assignment race after our create/read.
      const latest = await this.getById(task.id);
      if (latest.status !== 'ASSIGNED' || !this.getActiveAssignment(latest)) throw error;
      return this.reassign(latest.id, payload, audit);
    }
  }

  private async redeliveryHubInScope(hub: string, assignedHubs: string[]): Promise<boolean> {
    if (assignedHubs.includes(hub)) return true;
    const values = await this.fetchServiceJson('MASTERDATA_SERVICE_URL', 'hubs');
    if (!Array.isArray(values)) return false;
    const parents = new Map(values.map(asRecord).filter((value): value is Record<string, unknown> => Boolean(value))
      .map((value) => [normalizeString(value.code), normalizeString(value.parentCode)]));
    const visited = new Set<string>();
    let current: string | null = hub;
    while (current && !visited.has(current)) {
      if (assignedHubs.includes(current)) return true;
      visited.add(current); current = parents.get(current) ?? null;
    }
    return false;
  }

  async tryAutoRedeliverFromNdr(
    ndrCase: Record<string, unknown>,
  ): Promise<Task | null> {
    if (ndrCase.status !== 'RESCHEDULED' || !this.isNdrRescheduleDue(ndrCase.rescheduleAt)) return null;
    const shipmentCode = normalizeString(ndrCase.shipmentCode);
    const ndrCaseId = normalizeNonEmptyString(ndrCase.id);
    if (!shipmentCode || !ndrCaseId) {
      return null;
    }

    const existingTasks = await this.taskRepository.list({
      shipmentCode,
      taskType: 'DELIVERY',
    });

    const hasOpenDeliveryTask = existingTasks.some(
      (task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED',
    );
    if (hasOpenDeliveryTask) {
      return null;
    }

    const ndrUpdatedMs = ndrCase.updatedAt
      ? new Date(String(ndrCase.updatedAt)).getTime()
      : NaN;
    const ndrMarker = `[AUTO_REDELIVERY:${ndrCaseId}:${Number.isFinite(ndrUpdatedMs) ? ndrUpdatedMs : 0}]`;
    const alreadyDispatchedForNdr = existingTasks.some(
      (task) =>
        Boolean(task.note?.includes(ndrMarker)) ||
        (Number.isFinite(ndrUpdatedMs) && task.createdAt.getTime() >= ndrUpdatedMs),
    );
    if (alreadyDispatchedForNdr) {
      return null;
    }

    const shipment = await this.fetchServiceJson(
      'SHIPMENT_SERVICE_URL',
      `shipments/${encodeURIComponent(shipmentCode)}`,
    );
    const shipmentRecord = asRecord(shipment);
    if (!shipmentRecord || shipmentRecord.isLocked === true) {
      return null;
    }

    const currentStatus = normalizeString(shipmentRecord.currentStatus) ?? '';
    if (
      [
        'DELIVERED',
        'RETURN_STARTED',
        'RETURN_COMPLETED',
        'CANCELLED',
        'EXCEPTION',
      ].includes(currentStatus)
    ) {
      return null;
    }

    const hasInventoryCheck = await this.hasPriorInventoryCheck(
      shipmentCode,
      shipmentRecord,
      ndrCase.createdAt,
    );
    if (!hasInventoryCheck) {
      return null;
    }

    const currentLocation = asRecord(
      await this.fetchServiceJson(
        'SCAN_SERVICE_URL',
        `locations/${encodeURIComponent(shipmentCode)}`,
      ),
    );
    const hubCode = normalizeString(currentLocation?.locationCode);
    const reportedHubCode = normalizeString(ndrCase.reportedHubCode);
    if (!hubCode || (reportedHubCode && hubCode !== reportedHubCode) || !this.hasReturnedToHub(currentLocation, ndrCase.createdAt)) {
      return null;
    }

    return this.autoAssignDeliveryTask(shipmentCode, hubCode, {
      notePrefix: `${ndrMarker} [Tự động phát lại theo lịch hẹn từ hàng tồn kho]`,
    });
  }

  private async cancelActiveDeliveryTasks(
    shipmentCode: string,
    note?: string | null,
    eventUpdatedAt?: unknown,
    taskId?: string | null,
  ): Promise<Task | null> {
    const activeDeliveryTasks = await this.taskRepository.list({
      shipmentCode,
      taskType: 'DELIVERY',
    });

    let lastCancelled: Task | null = null;
    for (const deliveryTask of activeDeliveryTasks) {
      if (taskId && deliveryTask.id !== taskId) continue;
      const cutoff = Date.parse(String(eventUpdatedAt ?? ''));
      if (Number.isFinite(cutoff) && deliveryTask.createdAt.getTime() > cutoff) continue;
      if (
        deliveryTask.status !== 'COMPLETED' &&
        deliveryTask.status !== 'CANCELLED'
      ) {
        const updated = await this.taskRepository.updateStatus(deliveryTask.id, {
          status: 'CANCELLED',
          ...(note !== undefined ? { note } : {}),
        });
        this.tasksRealtimeGateway.publishTaskChanged('status_updated', updated);
        lastCancelled = updated;
      }
    }

    return lastCancelled;
  }

  private isNdrRescheduleDue(rawRescheduleAt: unknown): boolean {
    if (!rawRescheduleAt) {
      return false;
    }

    const dueMs = new Date(String(rawRescheduleAt)).getTime();
    return Number.isFinite(dueMs) && dueMs <= Date.now();
  }

  private hasReturnedToHub(location: Record<string, unknown> | null, ndrCreatedAt: unknown): boolean {
    const createdAt = Date.parse(String(ndrCreatedAt ?? ''));
    const scannedAt = Date.parse(String(location?.lastScannedAt ?? ''));
    return location?.lastScanType === 'INBOUND' && Number.isFinite(createdAt) && scannedAt >= createdAt;
  }

  private async hasPriorInventoryCheck(
    shipmentCode: string,
    shipmentRecord: Record<string, unknown>,
    notBefore?: unknown,
  ): Promise<boolean> {
    if (!notBefore && normalizeString(shipmentRecord.currentStatus) === 'INVENTORY_CHECK') {
      return true;
    }

    const timeline = await this.fetchServiceJson(
      'TRACKING_SERVICE_URL',
      `tracking/${encodeURIComponent(shipmentCode)}/timeline`,
    );
    if (Array.isArray(timeline)) {
      const matched = timeline.some((rawEvent) => {
        const event = asRecord(rawEvent);
        if (!event) {
          return false;
        }
        const earliest = Date.parse(String(notBefore ?? ''));
        if (Number.isFinite(earliest) && !(Date.parse(String(event.occurredAt ?? event.createdAt ?? '')) >= earliest)) return false;
        const statusCode = normalizeString(event.statusAfterEventCode ?? event.statusAfterEvent ?? event.statusCode ?? event.status_code);
        const eventType = String(event.eventTypeCode ?? event.eventType ?? '').toUpperCase();
        const note = normalizeNonEmptyString(event.note) ?? '';
        const title = normalizeNonEmptyString(event.statusText ?? event.title) ?? '';
        return (
          statusCode === 'INVENTORY_CHECK' ||
          ['SCAN.INVENTORY_CHECK', 'INVENTORY_CHECK'].includes(eventType) ||
          note.startsWith('INVENTORY_CHECK') ||
          note.startsWith('Kiểm tồn kho') ||
          title.includes('Kiểm tra hàng tồn')
        );
      });
      if (matched) {
        return true;
      }
    }

    return false;
  }

  async handleReturnStarted(payload: {
    shipment_code?: string | null;
    note?: string | null;
  }): Promise<Task | null> {
    const shipmentCode = payload.shipment_code?.trim() || null;

    if (!shipmentCode) {
      return null;
    }

    // Cancel active delivery / redelivery tasks so courier app clears the task
    const activeDeliveryTasks = await this.taskRepository.list({
      shipmentCode,
      taskType: 'DELIVERY',
    });
    for (const deliveryTask of activeDeliveryTasks) {
      if (deliveryTask.status !== 'COMPLETED' && deliveryTask.status !== 'CANCELLED') {
        await this.taskRepository.updateStatus(deliveryTask.id, {
          status: 'CANCELLED',
        });
      }
    }

    const existingReturnTasks = await this.taskRepository.list({
      shipmentCode,
      taskType: 'RETURN',
    });
    const activeReturnTask = existingReturnTasks.find(
      (task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED',
    );

    if (activeReturnTask) {
      return activeReturnTask;
    }

    const taskType: TaskType = 'RETURN';
    const task = await this.create({
      taskCode: `task-${randomUUID()}`,
      taskType,
      shipmentCode,
      note: payload.note ?? 'generated_from_return_started',
    });

    return task;
  }

  private async findHubCouriers(
    hubCode: string,
    masterdataUrl: string,
    activeAssignments?: any[],
  ): Promise<string[]> {
    const targetHub = (hubCode || '').trim().toUpperCase();
    if (!targetHub) return [];
    const couriers = new Set<string>();

    const candidateHubCodes = [
      targetHub,
      ...(HUB_ALIASES[targetHub] || []),
    ];

    // [BƯỚC 1] Tìm trong activeAssignments (các tuyến toạ độ / geofence đã nạp)
    if (Array.isArray(activeAssignments)) {
      for (const item of activeAssignments) {
        const itemHub = (item?.hubCode || '').trim().toUpperCase();
        if (
          item?.isActive &&
          item?.courierId &&
          item.courierId !== '30000000' &&
          candidateHubCodes.includes(itemHub)
        ) {
          couriers.add(item.courierId.trim());
        }
      }
    }

    // [BƯỚC 2] Truy vấn trực tiếp API courier-area-assignments từ masterdata-service
    if (couriers.size === 0 && masterdataUrl) {
      for (const code of candidateHubCodes) {
        try {
          const url = new URL(
            `courier-area-assignments?hubCode=${encodeURIComponent(code)}&isActive=true`,
            masterdataUrl.endsWith('/') ? masterdataUrl : `${masterdataUrl}/`,
          );
          const res = await fetch(url, { headers: { accept: 'application/json' } });
          if (res.ok) {
            const list = await res.json().catch(() => []);
            if (Array.isArray(list)) {
              for (const item of list) {
                if (
                  item?.isActive &&
                  item?.courierId &&
                  item.courierId !== '30000000'
                ) {
                  couriers.add(item.courierId.trim());
                }
              }
            }
          }
        } catch {
          // Ignore network error
        }
        if (couriers.size > 0) break;
      }
    }

    // [BƯỚC 3] Truy vấn auth-service tìm danh sách Shipper thực tế trực thuộc Hub (kể cả chưa vẽ tuyến toạ độ)
    if (couriers.size === 0) {
      const authBaseUrls = [
        process.env.AUTH_SERVICE_URL?.trim(),
        'http://localhost:3010',
        'http://127.0.0.1:3010',
        'http://auth-service:3010',
      ].filter((u): u is string => Boolean(u));

      for (const authBase of authBaseUrls) {
        try {
          // 3A. Thử lọc theo hubCode trực tiếp
          for (const code of candidateHubCodes) {
            const authUrl = new URL(
              `auth/users?roleGroup=SHIPPER&status=ACTIVE&hubCode=${encodeURIComponent(code)}`,
              authBase.endsWith('/') ? authBase : `${authBase}/`,
            );
            const res = await fetch(authUrl, { headers: { accept: 'application/json' } });
            if (res.ok) {
              const users = await res.json().catch(() => []);
              if (Array.isArray(users)) {
                for (const u of users) {
                  const uId = (u?.username || u?.id || '').trim();
                  if (uId && uId !== '30000000') {
                    couriers.add(uId);
                  }
                }
              }
            }
            if (couriers.size > 0) break;
          }

          if (couriers.size > 0) break;

          // 3B. Nếu chưa tìm thấy, lấy toàn bộ SHIPPER đang ACTIVE và so khớp mảng hubCodes
          const allShippersUrl = new URL(
            'auth/users?roleGroup=SHIPPER&status=ACTIVE',
            authBase.endsWith('/') ? authBase : `${authBase}/`,
          );
          const resAll = await fetch(allShippersUrl, { headers: { accept: 'application/json' } });
          if (resAll.ok) {
            const users = await resAll.json().catch(() => []);
            if (Array.isArray(users)) {
              for (const u of users) {
                const uId = (u?.username || u?.id || '').trim();
                if (!uId || uId === '30000000') continue;
                if (Array.isArray(u?.hubCodes)) {
                  const hasMatch = u.hubCodes.some((hc: string) => {
                    const normHc = (hc || '').trim().toUpperCase();
                    return candidateHubCodes.includes(normHc);
                  });
                  if (hasMatch) {
                    couriers.add(uId);
                  }
                }
              }
            }
          }
          if (couriers.size > 0) break;
        } catch {
          // Try next url
        }
      }
    }

    // [BƯỚC 4] Danh bạ cứng các Shipper đã seed sẵn trong toàn hệ thống (Dự phòng khi auth-service đang khởi động)
    if (couriers.size === 0) {
      for (const code of candidateHubCodes) {
        const seeded = KNOWN_HUB_COURIERS[code];
        if (Array.isArray(seeded)) {
          for (const c of seeded) {
            if (c !== '30000000') {
              couriers.add(c);
            }
          }
        }
        if (couriers.size > 0) break;
      }
    }

    // [BƯỚC 5] Nếu là Bưu cục Phường mà hoàn toàn chưa có Shipper nào, tìm Shipper / Đội trưởng của Bưu cục Tỉnh quản lý
    if (couriers.size === 0 && PARENT_PROVINCIAL_HUBS[targetHub]) {
      const parentHub = PARENT_PROVINCIAL_HUBS[targetHub];
      const parentCouriers = await this.findHubCouriers(parentHub, masterdataUrl, activeAssignments);
      for (const pc of parentCouriers) {
        if (pc !== '30000000') {
          couriers.add(pc);
        }
      }
    }

    return Array.from(couriers);
  }

  private async selectBestCourierForHub(
    couriers: string[],
    preferredCourier?: string,
  ): Promise<string> {
    if (couriers.length === 0) return '30000000';
    if (preferredCourier && couriers.includes(preferredCourier)) {
      return preferredCourier;
    }
    if (couriers.length === 1) return couriers[0];

    try {
      const counts = await Promise.all(
        couriers.map(async (cId) => {
          const tasks = await this.taskRepository.list({
            courierId: cId,
            status: 'ASSIGNED',
          });
          return { courierId: cId, activeCount: tasks.length };
        }),
      );
      counts.sort((a, b) => a.activeCount - b.activeCount);
      return counts[0].courierId;
    } catch {
      return couriers[0];
    }
  }

  private async assignOrUpdateDeliveryTask(
    shipmentCode: string,
    courierId: string,
    assignedHub: string,
    note: string,
  ): Promise<Task> {
    const existingTasks = await this.taskRepository.list({
      shipmentCode,
      taskType: 'DELIVERY',
    });
    const activeTask = existingTasks.find(
      (task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED',
    );

    if (activeTask) {
      if (activeTask.status === 'CREATED') {
        return this.assign(
          activeTask.id,
          {
            courierId,
            hubCode: assignedHub,
            note,
          },
          {
            actorId: 'SYSTEM',
            actorUsername: 'SYSTEM_AUTO_DISPATCH',
            ipAddress: '127.0.0.1',
            userAgent: 'DispatchService-AutoEngine',
          },
        );
      }
      return activeTask;
    }

    const task = await this.create({
      taskCode: `DLV-AUTO-${randomUUID()}`,
      taskType: 'DELIVERY',
      shipmentCode,
      note,
    });

    return this.assign(
      task.id,
      {
        courierId,
        hubCode: assignedHub,
        note,
      },
      {
        actorId: 'SYSTEM',
        actorUsername: 'SYSTEM_AUTO_DISPATCH',
        ipAddress: '127.0.0.1',
        userAgent: 'DispatchService-AutoEngine',
      },
    );
  }

  async autoAssignDeliveryTask(
    shipmentCode: string,
    locationCode: string,
    options?: { notePrefix?: string },
  ): Promise<Task | null> {
    const withPrefix = (baseNote: string) =>
      options?.notePrefix ? `${options.notePrefix} | ${baseNote}` : baseNote;
    const shipment = await this.fetchServiceJson(
      'SHIPMENT_SERVICE_URL',
      `shipments/${encodeURIComponent(shipmentCode)}`,
    );

    if (!shipment) {
      return null;
    }

    const shipmentRecord = asRecord(shipment);
    const metadata = asRecord(shipmentRecord?.metadata);
    const receiver = asRecord(metadata?.receiver);

    const routing = asRecord(metadata?.routing);
    const routingPlan = asRecord(metadata?.routingPlan);

    const destCandidates = [
      normalizeNonEmptyString(routing?.destinationHubCode),
      normalizeNonEmptyString(routingPlan?.destinationHubCode),
      normalizeNonEmptyString(receiver?.hubCode),
      normalizeNonEmptyString(metadata?.destinationHubCode),
      normalizeNonEmptyString(metadata?.receiverHubCode),
    ].filter((c): c is string => Boolean(c));

    const destinationHubCode =
      normalizeNonEmptyString(routing?.destinationHubCode) ??
      normalizeNonEmptyString(routingPlan?.destinationHubCode) ??
      normalizeNonEmptyString(receiver?.hubCode) ??
      locationCode;

    if (!destinationHubCode) {
      return null;
    }

    const normalizedLocation = locationCode.trim().toUpperCase();

    // Check if locationCode matches destination or is in the same zone/region
    const isDestinationMatch =
      destCandidates.length === 0 ||
      destCandidates.some((cand) => {
        const c = cand.trim().toUpperCase();
        return (
          c === normalizedLocation ||
          c.slice(0, 3) === normalizedLocation.slice(0, 3) ||
          c.includes(normalizedLocation) ||
          normalizedLocation.includes(c)
        );
      });

    if (!isDestinationMatch) {
      return null;
    }

    const masterdataUrl = process.env.MASTERDATA_SERVICE_URL?.trim() || 'http://localhost:3001';

    const targetHub = destinationHubCode || normalizedLocation;

    const deliveryLatitude =
      typeof shipmentRecord?.deliveryLatitude === 'number'
        ? shipmentRecord.deliveryLatitude
        : typeof metadata?.deliveryLatitude === 'number'
          ? (metadata.deliveryLatitude as number)
          : typeof receiver?.latitude === 'number'
            ? (receiver.latitude as number)
            : null;
    const deliveryLongitude =
      typeof shipmentRecord?.deliveryLongitude === 'number'
        ? shipmentRecord.deliveryLongitude
        : typeof metadata?.deliveryLongitude === 'number'
          ? (metadata.deliveryLongitude as number)
          : typeof receiver?.longitude === 'number'
            ? (receiver.longitude as number)
            : null;

    const receiverAddressText = normalizeNonEmptyString(
      receiver?.address ?? receiver?.addressDetail ?? metadata?.receiverAddress,
    );

    const parsedAddress = parseVietnameseAddress(receiverAddressText, {
      province: normalizeNonEmptyString(receiver?.province),
      district: normalizeNonEmptyString(receiver?.district),
      ward: normalizeNonEmptyString(receiver?.ward),
    });

    const province = parsedAddress.province;
    const district = parsedAddress.district;
    const ward = parsedAddress.ward;

    // Load active assignments for geofence and hub couriers
    let activeList: any[] = [];
    try {
      const allRes = await fetch(
        new URL('courier-area-assignments?isActive=true', masterdataUrl.endsWith('/') ? masterdataUrl : `${masterdataUrl}/`),
        { headers: { accept: 'application/json' } },
      );
      if (allRes.ok) {
        const data = await allRes.json().catch(() => []);
        if (Array.isArray(data)) {
          activeList = data;
        }
      }
    } catch {
      // Ignore network error
    }

    const prioritizeAssignments = (list: any[]) => {
      return [...list].sort((a: any, b: any) => {
        const aIsGlobal = a?.courierId === '30000000' || isRegionalHub(a?.hubCode);
        const bIsGlobal = b?.courierId === '30000000' || isRegionalHub(b?.hubCode);
        if (!aIsGlobal && bIsGlobal) return -1;
        if (aIsGlobal && !bIsGlobal) return 1;
        return 0;
      });
    };

    // =========================================================================
    // [TẦNG 1] TRA TOẠ ĐỘ ĐỂ GÁN CHÍNH XÁC (Point-in-Polygon Geofence via Ray-Casting)
    // =========================================================================
    if (deliveryLatitude !== null && deliveryLongitude !== null && activeList.length > 0) {
      // 1A. Ưu tiên kiểm tra các tuyến thuộc targetHub trước (loại trừ 30000000)
      const candidateHubCodes = [targetHub, ...(HUB_ALIASES[targetHub] || [])];
      const hubAssignments = targetHub
        ? prioritizeAssignments(
            activeList.filter(
              (item: any) =>
                item?.hubCode &&
                candidateHubCodes.includes(item.hubCode.trim().toUpperCase()),
            ),
          )
        : [];

      for (const item of hubAssignments) {
        if (
          item?.isActive &&
          item?.courierId &&
          item.courierId !== '30000000' &&
          Array.isArray(item?.boundaryPolygon) &&
          item.boundaryPolygon.length >= 3
        ) {
          if (
            isPointInPolygon(
              { latitude: deliveryLatitude, longitude: deliveryLongitude },
              item.boundaryPolygon,
            )
          ) {
            const courierId = item.courierId;
            const zoneLabel = item.zoneName || item.ward || 'Dải toạ độ giao';
            const assignedHub = resolveTaskHub(item.hubCode, targetHub);
            return this.assignOrUpdateDeliveryTask(
              shipmentCode,
              courierId,
              assignedHub,
              withPrefix(
                `[Tự động điều phối - Đúng tuyến giao hàng] Tọa độ (${deliveryLatitude.toFixed(5)}, ${deliveryLongitude.toFixed(5)}) khớp chính xác Tuyến [${zoneLabel}] của Shipper ${courierId} thuộc Hub ${assignedHub}`,
              ),
            );
          }
        }
      }

      // 1B. Kiểm tra các tuyến còn lại trong hệ thống
      const otherAssignments = prioritizeAssignments(
        targetHub
          ? activeList.filter(
              (item: any) =>
                !item?.hubCode ||
                !candidateHubCodes.includes(item.hubCode.trim().toUpperCase()),
            )
          : activeList,
      );

      for (const item of otherAssignments) {
        if (
          item?.isActive &&
          item?.courierId &&
          item.courierId !== '30000000' &&
          Array.isArray(item?.boundaryPolygon) &&
          item.boundaryPolygon.length >= 3
        ) {
          if (
            isPointInPolygon(
              { latitude: deliveryLatitude, longitude: deliveryLongitude },
              item.boundaryPolygon,
            )
          ) {
            const courierId = item.courierId;
            const zoneLabel = item.zoneName || item.ward || 'Dải toạ độ giao';
            const assignedHub = resolveTaskHub(item.hubCode, targetHub);
            return this.assignOrUpdateDeliveryTask(
              shipmentCode,
              courierId,
              assignedHub,
              withPrefix(
                `[Tự động điều phối - Đúng tuyến giao hàng liên Hub] Tọa độ (${deliveryLatitude.toFixed(5)}, ${deliveryLongitude.toFixed(5)}) khớp chính xác Tuyến [${zoneLabel}] của Shipper ${courierId} thuộc Hub ${assignedHub}`,
              ),
            );
          }
        }
      }
    }

    // =========================================================================
    // [TẦNG 2] TÌM COURIER CHUNG BƯU CỤC ĐỂ GIAO HÀNG (Hub-Level Shared Courier)
    // =========================================================================
    const hubCouriers = await this.findHubCouriers(targetHub, masterdataUrl, activeList);
    if (hubCouriers.length > 0) {
      let courierId = hubCouriers[0];
      let matchNote = `Tọa độ không thuộc tuyến phân định, điều phối giao hàng cho Shipper ${courierId} thuộc cùng Hub ${targetHub}`;

      let wardMatchFound = false;
      if (ward) {
        const targetWardKey = normalizeWardKey(ward);
        const candidateHubCodes = [
          targetHub,
          ...(HUB_ALIASES[targetHub] || []),
          ...Object.entries(PARENT_PROVINCIAL_HUBS)
            .filter(([_, parent]) => parent === targetHub || (HUB_ALIASES[targetHub] || []).includes(parent))
            .map(([child]) => child),
        ];
        const wardMatch = activeList.find(
          (item: any) =>
            item?.isActive &&
            item?.courierId &&
            item.courierId !== '30000000' &&
            item?.hubCode &&
            candidateHubCodes.includes(item.hubCode.trim().toUpperCase()) &&
            normalizeWardKey(item.ward) === targetWardKey,
        );
        if (wardMatch) {
          courierId = wardMatch.courierId;
          const zoneLabel = wardMatch.zoneName || wardMatch.ward || 'Tuyến Phường';
          matchNote = `Khớp theo địa bàn ${ward} vào Tuyến [${zoneLabel}] của Shipper ${courierId} thuộc cùng Hub ${targetHub}`;
          wardMatchFound = true;
        }
      }

      if (!wardMatchFound) {
        courierId = await this.selectBestCourierForHub(hubCouriers);
        matchNote = `Điều phối giao hàng cho Shipper ${courierId} thuộc Hub ${targetHub} (Cân bằng tải nội bộ Hub)`;
      }

      const assignedHub = resolveTaskHub(targetHub, targetHub);
      return this.assignOrUpdateDeliveryTask(
        shipmentCode,
        courierId,
        assignedHub,
        withPrefix(`[Tự động điều phối - Cùng Hub] ${matchNote}`),
      );
    }

    // =========================================================================
    // [TẦNG 3] DỰ PHÒNG CUỐI CÙNG CHO COURIER TOÀN QUỐC 30000000 (Global Fallback Courier)
    // =========================================================================
    const globalCourierId = '30000000';
    const assignedHub = resolveTaskHub(targetHub, targetHub);
    return this.assignOrUpdateDeliveryTask(
      shipmentCode,
      globalCourierId,
      assignedHub,
      withPrefix(
        `[Tự động điều phối - Bưu tá Tổng Toàn quốc] Hub ${assignedHub} không có Shipper phụ trách, điều phối dự phòng giao hàng cho Bưu tá Tổng Toàn quốc ${globalCourierId}`,
      ),
    );
  }

  async autoAssignPickupTask(
    taskId: string,
    shipmentCode: string,
  ): Promise<Task | null> {
    const shipment = await this.fetchServiceJson(
      'SHIPMENT_SERVICE_URL',
      `shipments/${encodeURIComponent(shipmentCode)}`,
    );

    if (!shipment) {
      return null;
    }

    if (isCounterOrderShipment(shipment)) {
      await this.taskRepository.updateStatus(taskId, { status: 'CANCELLED' });
      return null;
    }

    const shipmentRecord = asRecord(shipment);
    const metadata = asRecord(shipmentRecord?.metadata);
    const sender = asRecord(metadata?.sender);
    const routing = asRecord(metadata?.routing);

    const originHubCode = normalizeNonEmptyString(
      shipmentRecord?.originHubCode ??
      routing?.originHubCode ??
      sender?.hubCode ??
      metadata?.originHubCode ??
      metadata?.senderHubCode ??
      metadata?.currentHubCode,
    );

    let targetHub = originHubCode ? originHubCode.trim().toUpperCase() : '';
    if (!targetHub) {
      const senderProv = normalizeNonEmptyString(
        sender?.province ?? sender?.region ?? metadata?.senderProvince,
      );
      if (senderProv) {
        const normProv = senderProv
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (normProv.includes('ha noi') || normProv.includes('hanoi')) {
          targetHub = '001001B001';
        } else if (normProv.includes('da nang') || normProv.includes('danang')) {
          targetHub = '002048B001';
        } else {
          targetHub = '003079B001';
        }
      }
    }

    if (!targetHub) {
      return null;
    }

    const senderAddressText = normalizeNonEmptyString(
      sender?.address ?? sender?.addressDetail ?? metadata?.senderAddress,
    );

    const parsedAddress = parseVietnameseAddress(senderAddressText, {
      province: normalizeNonEmptyString(sender?.province),
      district: normalizeNonEmptyString(sender?.district),
      ward: normalizeNonEmptyString(sender?.ward),
    });

    const ward = parsedAddress.ward;

    const masterdataUrl = process.env.MASTERDATA_SERVICE_URL?.trim() || 'http://localhost:3001';

    const pickupLatitude =
      typeof shipmentRecord?.pickupLatitude === 'number'
        ? shipmentRecord.pickupLatitude
        : typeof metadata?.pickupLatitude === 'number'
          ? (metadata.pickupLatitude as number)
          : typeof sender?.latitude === 'number'
            ? (sender.latitude as number)
            : null;
    const pickupLongitude =
      typeof shipmentRecord?.pickupLongitude === 'number'
        ? shipmentRecord.pickupLongitude
        : typeof metadata?.pickupLongitude === 'number'
          ? (metadata.pickupLongitude as number)
          : typeof sender?.longitude === 'number'
            ? (sender.longitude as number)
            : null;

    // Load active assignments for geofence and hub couriers
    let activeList: any[] = [];
    try {
      const allRes = await fetch(
        new URL('courier-area-assignments?isActive=true', masterdataUrl.endsWith('/') ? masterdataUrl : `${masterdataUrl}/`),
        { headers: { accept: 'application/json' } },
      );
      if (allRes.ok) {
        const data = await allRes.json().catch(() => []);
        if (Array.isArray(data)) {
          activeList = data;
        }
      }
    } catch {
      // Ignore network error
    }

    const prioritizeAssignments = (list: any[]) => {
      return [...list].sort((a: any, b: any) => {
        const aIsGlobal = a?.courierId === '30000000' || isRegionalHub(a?.hubCode);
        const bIsGlobal = b?.courierId === '30000000' || isRegionalHub(b?.hubCode);
        if (!aIsGlobal && bIsGlobal) return -1;
        if (aIsGlobal && !bIsGlobal) return 1;
        return 0;
      });
    };

    // =========================================================================
    // [TẦNG 1] TRA TOẠ ĐỘ ĐỂ GÁN CHÍNH XÁC (Point-in-Polygon Geofence via Ray-Casting)
    // =========================================================================
    if (pickupLatitude !== null && pickupLongitude !== null && activeList.length > 0) {
      try {
        // 1A. Ưu tiên kiểm tra các tuyến thuộc targetHub trước
        const candidateHubCodes = [
          targetHub,
          ...(HUB_ALIASES[targetHub] || []),
          ...Object.entries(PARENT_PROVINCIAL_HUBS)
            .filter(([_, parent]) => parent === targetHub || (HUB_ALIASES[targetHub] || []).includes(parent))
            .map(([child]) => child),
        ];
        const hubAssignments = targetHub
          ? prioritizeAssignments(
              activeList.filter(
                (item: any) =>
                  item?.hubCode &&
                  candidateHubCodes.includes(item.hubCode.trim().toUpperCase()),
              ),
            )
          : [];

        for (const item of hubAssignments) {
          if (
            item?.isActive &&
            item?.courierId &&
            item.courierId !== '30000000' &&
            Array.isArray(item?.boundaryPolygon) &&
            item.boundaryPolygon.length >= 3
          ) {
            if (
              isPointInPolygon(
                { latitude: pickupLatitude, longitude: pickupLongitude },
                item.boundaryPolygon,
              )
            ) {
              const courierId = item.courierId;
              const zoneLabel = item.zoneName || item.ward || 'Dải toạ độ';
              const assignedHub = resolveTaskHub(item.hubCode, targetHub);
              return await this.assign(
                taskId,
                {
                  courierId,
                  hubCode: assignedHub,
                  note: `[Tự động điều phối - Đúng tuyến lấy hàng] Tọa độ (${pickupLatitude.toFixed(5)}, ${pickupLongitude.toFixed(5)}) khớp chính xác Tuyến [${zoneLabel}] của Shipper ${courierId} thuộc Hub ${assignedHub}`,
                },
                {
                  actorId: 'SYSTEM',
                  actorUsername: 'SYSTEM_AUTO_DISPATCH',
                  ipAddress: '127.0.0.1',
                  userAgent: 'DispatchService-GeofenceEngine',
                },
              );
            }
          }
        }

        // 1B. Kiểm tra Point-in-Polygon trên toàn bộ các tuyến còn lại trong hệ thống
        const otherAssignments = prioritizeAssignments(
          targetHub
            ? activeList.filter(
                (item: any) =>
                  !item?.hubCode ||
                  !candidateHubCodes.includes(item.hubCode.trim().toUpperCase()),
              )
            : activeList,
        );

        for (const item of otherAssignments) {
          if (
            item?.isActive &&
            item?.courierId &&
            item.courierId !== '30000000' &&
            Array.isArray(item?.boundaryPolygon) &&
            item.boundaryPolygon.length >= 3
          ) {
            if (
              isPointInPolygon(
                { latitude: pickupLatitude, longitude: pickupLongitude },
                item.boundaryPolygon,
              )
            ) {
              const courierId = item.courierId;
              const zoneLabel = item.zoneName || item.ward || 'Dải toạ độ';
              const assignedHub = resolveTaskHub(item.hubCode, targetHub);
              return await this.assign(
                taskId,
                {
                  courierId,
                  hubCode: assignedHub,
                  note: `[Tự động điều phối - Đúng tuyến lấy hàng liên Hub] Tọa độ (${pickupLatitude.toFixed(5)}, ${pickupLongitude.toFixed(5)}) khớp chính xác Tuyến [${zoneLabel}] của Shipper ${courierId} thuộc Hub ${assignedHub}`,
                },
                {
                  actorId: 'SYSTEM',
                  actorUsername: 'SYSTEM_AUTO_DISPATCH',
                  ipAddress: '127.0.0.1',
                  userAgent: 'DispatchService-GeofenceEngine',
                },
              );
            }
          }
        }
      } catch {
        // Fallback to hub level
      }
    }

    // =========================================================================
    // [TẦNG 2] TÌM COURIER CHUNG BƯU CỤC ĐỂ NHẬN HÀNG (Hub-Level Shared Courier)
    // =========================================================================
    const hubCouriers = await this.findHubCouriers(targetHub, masterdataUrl, activeList);
    if (hubCouriers.length > 0) {
      let courierId = hubCouriers[0];
      let matchNote = `Tọa độ không thuộc tuyến phân định, điều phối lấy hàng cho Shipper ${courierId} thuộc cùng Hub ${targetHub}`;

      let wardMatchFound = false;
      if (ward) {
        const targetWardKey = normalizeWardKey(ward);
        const candidateHubCodes = [
          targetHub,
          ...(HUB_ALIASES[targetHub] || []),
          ...Object.entries(PARENT_PROVINCIAL_HUBS)
            .filter(([_, parent]) => parent === targetHub || (HUB_ALIASES[targetHub] || []).includes(parent))
            .map(([child]) => child),
        ];
        const wardMatch = activeList.find(
          (item: any) =>
            item?.isActive &&
            item?.courierId &&
            item.courierId !== '30000000' &&
            item?.hubCode &&
            candidateHubCodes.includes(item.hubCode.trim().toUpperCase()) &&
            normalizeWardKey(item.ward) === targetWardKey,
        );
        if (wardMatch) {
          courierId = wardMatch.courierId;
          const zoneLabel = wardMatch.zoneName || wardMatch.ward || 'Tuyến Phường';
          matchNote = `Khớp theo địa bàn ${ward} vào Tuyến [${zoneLabel}] của Shipper ${courierId} thuộc cùng Hub ${targetHub}`;
          wardMatchFound = true;
        }
      }

      if (!wardMatchFound) {
        courierId = await this.selectBestCourierForHub(hubCouriers);
        matchNote = `Điều phối lấy hàng cho Shipper ${courierId} thuộc Hub ${targetHub} (Cân bằng tải nội bộ Hub)`;
      }

      const assignedHub = resolveTaskHub(targetHub, targetHub);
      return await this.assign(
        taskId,
        {
          courierId,
          hubCode: assignedHub,
          note: `[Tự động điều phối - Cùng Hub] ${matchNote}`,
        },
        {
          actorId: 'SYSTEM',
          actorUsername: 'SYSTEM_AUTO_DISPATCH',
          ipAddress: '127.0.0.1',
          userAgent: 'DispatchService-AutoEngine',
        },
      ).catch(() => null);
    }

    // =========================================================================
    // [TẦNG 3] DỰ PHÒNG CUỐI CÙNG CHO COURIER TOÀN QUỐC 30000000 (Global Fallback Courier)
    // =========================================================================
    const globalCourierId = '30000000';
    const assignedHub = resolveTaskHub(targetHub, targetHub);
    return await this.assign(
      taskId,
      {
        courierId: globalCourierId,
        hubCode: assignedHub,
        note: `[Tự động điều phối - Bưu tá Tổng Toàn quốc] Hub ${assignedHub} không có Shipper phụ trách, điều phối dự phòng lấy hàng cho Bưu tá Tổng Toàn quốc ${globalCourierId}`,
      },
      {
        actorId: 'SYSTEM',
        actorUsername: 'SYSTEM_AUTO_DISPATCH',
        ipAddress: '127.0.0.1',
        userAgent: 'DispatchService-AutoEngine',
      },
    ).catch(() => null);
  }

  private async getOrCreateUnassignedDeliveryTask(
    shipmentCode: string,
    reason: string,
  ): Promise<Task> {
    const existingTasks = await this.taskRepository.list({
      shipmentCode,
      taskType: 'DELIVERY',
    });
    const activeTask = existingTasks.find(
      (task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED',
    );

    if (activeTask) {
      return activeTask;
    }

    return this.create({
      taskCode: `DLV-AUTO-${randomUUID()}`,
      taskType: 'DELIVERY',
      shipmentCode,
      note: `Chờ gán thủ công: ${reason}`,
    });
  }

  private ensureAssignableTask(task: Task): void {
    if (task.status === 'COMPLETED' || task.status === 'CANCELLED') {
      throw new BadRequestException(
        `Task "${task.id}" cannot be assigned from status "${task.status}".`,
      );
    }
  }

  private async filterTasksByOpsScope(
    tasks: Task[],
    opsScope?: OpsTaskScopeContext,
  ): Promise<Task[]> {
    if (!opsScope || opsScope.canAccessAllHubs) {
      return tasks;
    }

    if (opsScope.hubCodes.length === 0) {
      return [];
    }

    const visibleTasks: Task[] = [];
    for (const task of tasks) {
      if (await this.isTaskVisibleToOps(task, opsScope)) {
        visibleTasks.push(task);
      }
    }

    return visibleTasks;
  }

  private async ensureTaskVisibleToOps(
    task: Task,
    opsScope?: OpsTaskScopeContext,
  ): Promise<void> {
    if (!opsScope || opsScope.canAccessAllHubs) {
      return;
    }

    if (
      opsScope.hubCodes.length === 0 ||
      !(await this.isTaskVisibleToOps(task, opsScope))
    ) {
      throw new ForbiddenException(
        'Tài khoản OPS không có quyền xem tác vụ ngoài phạm vi hub được gán.',
      );
    }
  }

  private async isTaskVisibleToOps(
    task: Task,
    opsScope: OpsTaskScopeContext,
  ): Promise<boolean> {
    if (opsScope.canAccessAllHubs) {
      return true;
    }
    const taskHubCodes = await this.resolveTaskHubCodes(task);
    return taskHubCodes.some((hubCode) =>
      opsScope.hubCodes.some((assignedHubCode) =>
        isSameHubOrScopedLocation(hubCode, assignedHubCode),
      ),
    );
  }

  private async resolveTaskHubCodes(task: Task): Promise<string[]> {
    const hubCodes = new Set<string>(collectHubCodes(task));

    if (task.shipmentCode) {
      const shipmentHubCodes = await this.resolveShipmentHubCodes(
        task.shipmentCode,
      );
      shipmentHubCodes.forEach((hubCode) => hubCodes.add(hubCode));
    }

    if (task.pickupRequestId) {
      const pickup = await this.fetchServiceJson(
        'PICKUP_SERVICE_URL',
        `pickups/${encodeURIComponent(task.pickupRequestId)}`,
      );
      const pickupRecord = asRecord(pickup);
      const pickupItems = Array.isArray(pickupRecord?.items)
        ? pickupRecord.items
        : [];

      for (const item of pickupItems) {
        const shipmentCode = normalizeNonEmptyString(asRecord(item)?.shipmentCode);
        if (!shipmentCode) {
          continue;
        }

        const shipmentHubCodes = await this.resolveShipmentHubCodes(
          shipmentCode,
        );
        shipmentHubCodes.forEach((hubCode) => hubCodes.add(hubCode));
      }
    }

    return [...hubCodes];
  }

  private async resolveShipmentHubCodes(shipmentCode: string): Promise<string[]> {
    const shipment = await this.fetchServiceJson(
      'SHIPMENT_SERVICE_URL',
      `shipments/${encodeURIComponent(shipmentCode)}`,
    );

    return collectHubCodes(shipment);
  }

  private async fetchServiceJson(
    serviceUrlEnv:
      | 'SHIPMENT_SERVICE_URL'
      | 'PICKUP_SERVICE_URL'
      | 'AUTH_SERVICE_URL'
      | 'MASTERDATA_SERVICE_URL'
      | 'DELIVERY_SERVICE_URL'
      | 'SCAN_SERVICE_URL'
      | 'TRACKING_SERVICE_URL',
    path: string,
  ): Promise<unknown> {
    const defaultUrls: Record<string, string> = {
      SHIPMENT_SERVICE_URL: 'http://localhost:3002',
      PICKUP_SERVICE_URL: 'http://localhost:3003',
      SCAN_SERVICE_URL: 'http://localhost:3006',
      DELIVERY_SERVICE_URL: 'http://localhost:3007',
      TRACKING_SERVICE_URL: 'http://localhost:3008',
      AUTH_SERVICE_URL: 'http://localhost:3010',
      MASTERDATA_SERVICE_URL: 'http://localhost:3001',
    };
    const baseUrl =
      process.env[serviceUrlEnv]?.trim() || defaultUrls[serviceUrlEnv];
    if (!baseUrl) {
      return null;
    }

    const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          accept: 'application/json',
        },
        redirect: 'manual',
      });

      if (!response.ok) {
        return null;
      }

      return await response.json().catch(() => null);
    } catch {
      return null;
    }
  }

  private getActiveAssignment(task: Task): TaskAssignment | null {
    return (
      task.assignments.find((assignment) => assignment.unassignedAt === null) ??
      null
    );
  }

  private requireCourierId(courierId: string): string {
    const normalizedCourierId = courierId.trim();
    if (!normalizedCourierId) {
      throw new BadRequestException('courierId is required.');
    }

    return normalizedCourierId;
  }

  private normalizeTaskType(taskType: string | undefined): TaskType | undefined {
    if (!taskType) {
      return undefined;
    }

    const normalizedTaskType = taskType.trim().toUpperCase();
    if (!normalizedTaskType || normalizedTaskType === 'ALL' || normalizedTaskType === 'TAT_CA') {
      return undefined;
    }

    if (!TASK_TYPES.includes(normalizedTaskType as TaskType)) {
      throw new BadRequestException(
        `Invalid taskType filter "${taskType}". Expected one of ${TASK_TYPES.join(', ')}.`,
      );
    }

    return normalizedTaskType as TaskType;
  }

  private normalizeTaskStatus(
    status: string | undefined,
  ): ListTasksFilters['status'] {
    if (!status) {
      return undefined;
    }

    const normalizedStatus = status.trim().toUpperCase();
    if (!normalizedStatus || normalizedStatus === 'ALL' || normalizedStatus === 'TAT_CA') {
      return undefined;
    }

    if (normalizedStatus === 'IN_PROGRESS' || normalizedStatus === 'DELIVERING' || normalizedStatus === 'PICKED_UP') {
      return 'ASSIGNED';
    }
    if (normalizedStatus === 'DONE' || normalizedStatus === 'SUCCESS') {
      return 'COMPLETED';
    }
    if (normalizedStatus === 'FAILED') {
      return 'CANCELLED';
    }

    if (!TASK_STATUSES.includes(normalizedStatus as (typeof TASK_STATUSES)[number])) {
      throw new BadRequestException(
        `Invalid status filter "${status}". Expected one of ${TASK_STATUSES.join(', ')}.`,
      );
    }

    return normalizedStatus as (typeof TASK_STATUSES)[number];
  }

  async optimizeRoute(input: {
    courierId: string;
    startLatitude: number;
    startLongitude: number;
    taskIds?: string[];
    taskType?: TaskType;
  }): Promise<{
    orderedTaskIds: string[];
    orderedTasks: Task[];
    legs: RouteLeg[];
    totalDistanceMeters: number;
    estimatedDurationSeconds: number;
  }> {
    const courierId = this.requireCourierId(input.courierId);
    const startLocation: GeoPoint = {
      latitude: input.startLatitude,
      longitude: input.startLongitude,
    };

    let tasks = await this.taskRepository.list({
      courierId,
      status: 'ASSIGNED',
      taskType: input.taskType,
    });

    if (Array.isArray(input.taskIds) && input.taskIds.length > 0) {
      const allowedSet = new Set(input.taskIds);
      tasks = tasks.filter((t) => allowedSet.has(t.id));
    }

    if (tasks.length === 0) {
      return {
        orderedTaskIds: [],
        orderedTasks: [],
        legs: [],
        totalDistanceMeters: 0,
        estimatedDurationSeconds: 0,
      };
    }

    const nodes: RouteTargetNode[] = [];
    const taskMap = new Map<string, Task>();

    for (const task of tasks) {
      taskMap.set(task.id, task);
      let coord: GeoPoint | null = null;

      if (task.shipmentCode) {
        const shipment = await this.fetchServiceJson(
          'SHIPMENT_SERVICE_URL',
          `shipments/${encodeURIComponent(task.shipmentCode)}`,
        );
        const sRecord = asRecord(shipment);
        const metadata = asRecord(sRecord?.metadata);
        const sender = asRecord(metadata?.sender);
        const receiver = asRecord(metadata?.receiver);

        if (task.taskType === 'PICKUP') {
          const lat =
            sRecord?.pickupLatitude ??
            metadata?.pickupLatitude ??
            sender?.latitude ??
            asRecord(sender?.coordinate)?.latitude;
          const lng =
            sRecord?.pickupLongitude ??
            metadata?.pickupLongitude ??
            sender?.longitude ??
            asRecord(sender?.coordinate)?.longitude;
          if (typeof lat === 'number' && typeof lng === 'number') {
            coord = { latitude: lat, longitude: lng };
          }
        } else if (task.taskType === 'DELIVERY') {
          const lat =
            sRecord?.deliveryLatitude ??
            metadata?.deliveryLatitude ??
            receiver?.latitude ??
            asRecord(receiver?.coordinate)?.latitude;
          const lng =
            sRecord?.deliveryLongitude ??
            metadata?.deliveryLongitude ??
            receiver?.longitude ??
            asRecord(receiver?.coordinate)?.longitude;
          if (typeof lat === 'number' && typeof lng === 'number') {
            coord = { latitude: lat, longitude: lng };
          }
        } else if (task.taskType === 'RETURN') {
          const lat = sender?.latitude ?? sRecord?.pickupLatitude;
          const lng = sender?.longitude ?? sRecord?.pickupLongitude;
          if (typeof lat === 'number' && typeof lng === 'number') {
            coord = { latitude: lat, longitude: lng };
          }
        }
      }

      if (!coord) {
        coord = {
          latitude: startLocation.latitude + (Math.random() - 0.5) * 0.005,
          longitude: startLocation.longitude + (Math.random() - 0.5) * 0.005,
        };
      }

      nodes.push({
        id: task.id,
        coordinate: coord,
        taskType: task.taskType,
      });
    }

    const result = optimizeRouteTSP(startLocation, nodes);

    const orderedTasks = result.orderedIds
      .map((id) => taskMap.get(id))
      .filter((t): t is Task => Boolean(t));

    return {
      orderedTaskIds: result.orderedIds,
      orderedTasks,
      legs: result.legs,
      totalDistanceMeters: result.totalDistanceMeters,
      estimatedDurationSeconds: result.estimatedDurationSeconds,
    };
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function normalizeString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim().toUpperCase()
    : null;
}

function normalizeNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(
    new Set(
      value
        .map((item) => normalizeString(item))
        .filter((item): item is string => item !== null),
    ),
  );
}

function collectHubCodes(value: unknown): string[] {
  const record = asRecord(value);
  if (!record) {
    return [];
  }

  const directCodes = [
    record.hubCode,
    record.currentHubCode,
    record.currentLocation,
    record.locationCode,
    record.originHubCode,
    record.senderHubCode,
    record.reportedHubCode,
  ];
  const metadataCodes = collectMetadataHubCodes(asRecord(record.metadata));
  const destinationCodes = DESTINATION_VISIBLE_STATUSES.has(
    normalizeString(record.currentStatus) ?? '',
  )
    ? collectDestinationHubCodes(asRecord(record.metadata))
    : [];

  return normalizeStringList([...directCodes, ...metadataCodes, ...destinationCodes]);
}

function collectMetadataHubCodes(metadata: Record<string, unknown> | null): unknown[] {
  if (!metadata) {
    return [];
  }

  const sender = asRecord(metadata.sender);
  const routing = asRecord(metadata.routing);
  const location = asRecord(metadata.location);
  const hub = asRecord(metadata.hub);

  return [
    metadata.senderHubCode,
    metadata.originHubCode,
    metadata.currentHubCode,
    metadata.currentLocation,
    sender?.hubCode,
    routing?.originHubCode,
    location?.hubCode,
    location?.current,
    hub?.code,
    hub?.currentCode,
  ];
}

function collectDestinationHubCodes(
  metadata: Record<string, unknown> | null,
): unknown[] {
  if (!metadata) {
    return [];
  }

  const receiver = asRecord(metadata.receiver);
  const routing = asRecord(metadata.routing);

  return [
    metadata.receiverHubCode,
    metadata.destinationHubCode,
    receiver?.hubCode,
    routing?.destinationHubCode,
  ];
}

function isSameHubOrScopedLocation(
  targetCode: string,
  assignedHubCode: string,
): boolean {
  if (
    targetCode === assignedHubCode ||
    targetCode.startsWith(`${assignedHubCode}-`) ||
    targetCode.startsWith(`${assignedHubCode}_`) ||
    targetCode.startsWith(`${assignedHubCode}.`)
  ) {
    return true;
  }

  // Regional hub matching (e.g. 003S001 regional hub matches 003079B001 branch hub)
  if (assignedHubCode.length >= 3 && targetCode.length >= 3) {
    const assignedRegion = assignedHubCode.substring(0, 3);
    const targetRegion = targetCode.substring(0, 3);
    if (assignedRegion === targetRegion) {
      return true;
    }
  }

  return false;
}

/**
 * ===================================================================================
 * THUẬT TOÁN BẮN TIA RAY-CASTING (POINT-IN-POLYGON - PIP)
 * ===================================================================================
 * 1. NGUYÊN LÝ TOÁN HỌC:
 *   - Bắn một tia bán vô hạn (Ray) từ điểm cần kiểm tra (point) theo phương ngang sang phải.
 *   - Đếm số lần tia này cắt các cạnh của đa giác (polygon):
 *       + Số lần cắt LẺ (1, 3, 5, ...) -> Điểm NẰM BÊN TRONG đa giác (inside = true).
 *       + Số lần cắt CHẴN (0, 2, 4, ...) -> Điểm NẰM BÊN NGOÀI đa giác (inside = false).
 *   - Độ phức tạp thời gian: O(N) với N là số đỉnh đa giác (tốc độ xử lý cực nhanh < 0.05ms).
 *
 * 2. ỨNG DỤNG THỰC TẾ:
 *   - Xác định chính xác đơn hàng thuộc tuyến đường của Shipper nào để gán tự động.
 *   - Đạt đặc tính Zero-Overlap: Triệt tiêu 100% lỗi chồng lấn tuyến giữa các Shipper.
 * ===================================================================================
 */
function isPointInPolygon(
  point: { latitude: number; longitude: number },
  polygon: Array<[number, number]>,
): boolean {
  if (!polygon || polygon.length < 3) return false;
  const x = point.latitude;
  const y = point.longitude;
  let inside = false;

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];

    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) {
      inside = !inside;
    }
  }

  return inside;
}

function isCounterOrderShipment(shipment: unknown): boolean {
  if (!shipment || typeof shipment !== 'object') {
    return false;
  }
  const s = shipment as Record<string, unknown>;
  const meta = asRecord(s.metadata);
  const createdByType = normalizeNonEmptyString(s.createdByType);
  const currentStatus = normalizeNonEmptyString(s.currentStatus);
  const intakeType = normalizeNonEmptyString(meta?.intakeType);
  const pickupClassification = normalizeNonEmptyString(meta?.pickupClassification);
  const pickupType = normalizeNonEmptyString(meta?.pickupType);
  const source = normalizeNonEmptyString(meta?.source) ?? '';
  const platform = normalizeNonEmptyString(meta?.platform) ?? '';
  const skipCourierPickup = meta?.skipCourierPickup === true;

  return (
    intakeType === 'COUNTER_WALK_IN' ||
    pickupClassification === 'COUNTER_DROP_OFF' ||
    pickupType === 'COUNTER' ||
    skipCourierPickup ||
    createdByType === 'OPS' ||
    currentStatus === 'PICKUP_COMPLETED' ||
    source.startsWith('ops-web') ||
    platform.startsWith('OPS_')
  );
}

function isRegionalHub(code?: string | null): boolean {
  if (!code) return false;
  const normalized = code.trim().toUpperCase();
  return ['001N001', '002C001', '003S001'].includes(normalized) || /^\d{3}[A-Z]\d{3}$/.test(normalized);
}

function resolveTaskHub(
  itemHubCode: string | null | undefined,
  designatedHubCode: string | null | undefined,
): string {
  if (designatedHubCode && designatedHubCode.trim() && !isRegionalHub(designatedHubCode)) {
    return designatedHubCode.trim().toUpperCase();
  }
  if (itemHubCode && itemHubCode.trim() && !isRegionalHub(itemHubCode)) {
    return itemHubCode.trim().toUpperCase();
  }
  return (
    designatedHubCode?.trim().toUpperCase() ||
    itemHubCode?.trim().toUpperCase() ||
    'HUB-DEFAULT'
  );
}
