import { authClient } from '../auth/auth.client';
import { opsApiClient } from '../../services/api/client';
import { opsEndpoints } from '../../services/api/endpoints';
import type {
  AssignTaskInput,
  CreateTaskInput,
  CourierOptionDto,
  ReassignTaskInput,
  TaskActionResultDto,
  TaskDetailDto,
  TaskListFilters,
  TaskListItemDto,
  UpdateTaskStatusInput,
} from './tasks.types';

interface TaskAssignmentApiResponse {
  courierId: string;
  unassignedAt: string | null;
}

interface TaskApiResponse {
  id: string;
  taskCode: string;
  taskType: string;
  status: string;
  shipmentCode: string | null;
  pickupRequestId: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  assignments?: TaskAssignmentApiResponse[];
}

function buildTaskListPath(filters: TaskListFilters): string {
  const params = new URLSearchParams();

  if (filters.taskType?.trim()) {
    params.set('taskType', filters.taskType.trim());
  }

  if (filters.status?.trim()) {
    params.set('status', filters.status.trim());
  }
  if (filters.shipmentCode?.trim()) {
    params.set('shipmentCode', filters.shipmentCode.trim());
  }

  const queryString = params.toString();
  return queryString ? `${opsEndpoints.tasks.list}?${queryString}` : opsEndpoints.tasks.list;
}

function mapTask(payload: TaskApiResponse): TaskDetailDto {
  const currentAssignment = payload.assignments?.find(
    (assignment) => assignment.unassignedAt === null,
  );

  return {
    id: payload.id,
    taskCode: payload.taskCode,
    taskType: payload.taskType,
    status: payload.status,
    shipmentCode: payload.shipmentCode,
    pickupRequestId: payload.pickupRequestId,
    assignedCourierId: currentAssignment?.courierId ?? null,
    note: payload.note,
    createdAt: payload.createdAt,
    updatedAt: payload.updatedAt,
  };
}

function mapTaskActionResult(payload: TaskApiResponse): TaskActionResultDto {
  return {
    task: mapTask(payload),
  };
}

export const tasksClient = {
  redeliver: (accessToken: string | null, payload: { ndrCaseId: string; courierId: string; note?: string }): Promise<TaskDetailDto> =>
    opsApiClient.request<TaskApiResponse>(`${opsEndpoints.tasks.list}/redelivery`, { method: 'POST', accessToken, body: payload }).then(mapTask),
  list: (
    accessToken: string | null,
    filters: TaskListFilters,
  ): Promise<TaskListItemDto[]> =>
    opsApiClient
      .request<TaskApiResponse[]>(buildTaskListPath(filters), {
        accessToken,
      })
      .then((items) => items.map(mapTask)),
  detail: (
    accessToken: string | null,
    taskId: string,
  ): Promise<TaskDetailDto> =>
    opsApiClient
      .request<TaskApiResponse>(opsEndpoints.tasks.detail(taskId), {
        accessToken,
      })
      .then(mapTask),
  create: (
    accessToken: string | null,
    payload: CreateTaskInput,
  ): Promise<TaskDetailDto> =>
    opsApiClient
      .request<TaskApiResponse>(opsEndpoints.tasks.list, {
        method: 'POST',
        accessToken,
        body: payload,
      })
      .then(mapTask),
  listCouriers: async (
    accessToken: string | null,
    hubCode?: string,
  ): Promise<CourierOptionDto[]> => {
    const normalizedHub = hubCode?.trim().toUpperCase();
    const path = normalizedHub
      ? `${opsEndpoints.tasks.couriers}?hubCode=${encodeURIComponent(normalizedHub)}`
      : opsEndpoints.tasks.couriers;

    const [dispatchCouriersResult, authUsersResult] = await Promise.allSettled([
      opsApiClient.request<string[]>(path, {
        accessToken,
      }),
      accessToken
        ? authClient.listUsers(accessToken, {
            roleGroup: 'SHIPPER',
            status: 'ACTIVE',
            ...(normalizedHub ? { hubCode: normalizedHub } : {}),
          })
        : Promise.resolve([]),
    ]);

    const authUsers =
      authUsersResult.status === 'fulfilled' && Array.isArray(authUsersResult.value)
        ? authUsersResult.value
        : [];
    const labelByCourierId = new Map<string, string>();
    for (const user of authUsers) {
      const id = user.username?.trim();
      if (!id) continue;
      const displayName = user.displayName?.trim();
      labelByCourierId.set(id, displayName ? `${displayName} (${id})` : id);
    }

    const dispatchIds =
      dispatchCouriersResult.status === 'fulfilled' && Array.isArray(dispatchCouriersResult.value)
        ? dispatchCouriersResult.value.map((id) => id.trim()).filter(Boolean)
        : [];

    if (dispatchIds.length > 0) {
      return dispatchIds.map((courierId) => ({
        courierId,
        label: labelByCourierId.get(courierId) ?? courierId,
      }));
    }

    if (authUsers.length > 0) {
      const dedicated = authUsers.filter(
        (u) => u.username?.trim() && u.username.trim() !== '30000000',
      );
      const source = dedicated.length > 0 ? dedicated : authUsers;
      return source
        .map((u) => {
          const courierId = u.username.trim();
          return {
            courierId,
            label: labelByCourierId.get(courierId) ?? courierId,
          };
        })
        .sort((a, b) => a.courierId.localeCompare(b.courierId));
    }

    if (dispatchCouriersResult.status === 'rejected') {
      throw dispatchCouriersResult.reason;
    }

    return [];
  },
  assign: (
    accessToken: string | null,
    payload: AssignTaskInput,
  ): Promise<TaskActionResultDto> =>
    opsApiClient
      .request<TaskApiResponse>(opsEndpoints.tasks.assign(payload.taskId), {
        method: 'POST',
        accessToken,
        body: {
          courierId: payload.courierId,
          hubCode: payload.hubCode,
          note: payload.note,
        },
      })
      .then(mapTaskActionResult),
  reassign: (
    accessToken: string | null,
    payload: ReassignTaskInput,
  ): Promise<TaskActionResultDto> =>
    opsApiClient
      .request<TaskApiResponse>(opsEndpoints.tasks.reassign(payload.taskId), {
        method: 'POST',
        accessToken,
        body: {
          courierId: payload.courierId,
          hubCode: payload.hubCode,
          note: payload.note,
        },
      })
      .then(mapTaskActionResult),
  updateStatus: (
    accessToken: string | null,
    payload: UpdateTaskStatusInput,
  ): Promise<TaskActionResultDto> =>
    opsApiClient
      .request<TaskApiResponse>(opsEndpoints.tasks.status(payload.taskId), {
        method: 'PATCH',
        accessToken,
        body: {
          status: payload.status,
        },
      })
      .then(mapTaskActionResult),
};
