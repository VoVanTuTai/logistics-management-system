import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';

import {
  type OpsTaskScopeContext,
  TasksService,
} from '../../application/services/tasks.service';
import type {
  AssignTaskInput,
  CreateTaskInput,
  ReassignTaskInput,
  Task,
  UpdateTaskStatusInput,
} from '../../domain/entities/task.entity';
import {
  type AuditRequest,
  getOpsAuditContext,
} from './ops-audit-context';

@Controller('tasks')
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Get()
  list(
    @Query('courierId') courierId?: string,
    @Query('taskType') taskType?: string,
    @Query('status') status?: string,
    @Query('shipmentCode') shipmentCode?: string,
    @Query('pickupRequestId') pickupRequestId?: string,
    @Query('shipmentCodes') shipmentCodes?: string,
    @Req() request?: AuditRequest,
  ): Promise<Task[]> {
    return this.tasksService.list(
      {
        courierId,
        taskType,
        status,
        shipmentCode,
        pickupRequestId,
        shipmentCodes,
      },
      getOpsTaskScopeContext(request),
    );
  }

  @Get('couriers')
  listCouriers(
    @Query('hubCode') hubCode?: string,
    @Req() request?: AuditRequest,
  ): Promise<string[]> {
    return this.tasksService.listCouriers(getOpsTaskScopeContext(request), hubCode);
  }

  @Get(':id')
  getById(@Param('id') id: string, @Req() request: AuditRequest): Promise<Task> {
    return this.tasksService.getById(id, getOpsTaskScopeContext(request));
  }

  @Post()
  create(@Body() body: CreateTaskInput): Promise<Task> {
    return this.tasksService.create(body);
  }

  @Post('redelivery')
  redeliver(
    @Body() body: { ndrCaseId: string; courierId: string; note?: string },
    @Req() request: AuditRequest,
  ): Promise<Task> {
    return this.tasksService.dispatchRedelivery(body, getOpsTaskScopeContext(request), getOpsAuditContext(request));
  }

  @Post(':id/assign')
  assign(
    @Param('id') id: string,
    @Body() body: AssignTaskInput,
    @Req() request: AuditRequest,
  ): Promise<Task> {
    return this.tasksService.assign(id, body, getOpsAuditContext(request));
  }

  @Post(':id/reassign')
  reassign(
    @Param('id') id: string,
    @Body() body: ReassignTaskInput,
    @Req() request: AuditRequest,
  ): Promise<Task> {
    return this.tasksService.reassign(id, body, getOpsAuditContext(request));
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id') id: string,
    @Body() body: UpdateTaskStatusInput,
    @Req() request: AuditRequest,
  ): Promise<Task> {
    return this.tasksService.updateStatus(
      id,
      body,
      getOpsTaskScopeContext(request),
    );
  }

  @Post('route-optimization')
  optimizeRoute(
    @Body()
    body: {
      courierId: string;
      startLatitude: number;
      startLongitude: number;
      taskIds?: string[];
      taskType?: string;
    },
  ) {
    return this.tasksService.optimizeRoute({
      courierId: body.courierId,
      startLatitude: Number(body.startLatitude),
      startLongitude: Number(body.startLongitude),
      taskIds: body.taskIds,
      taskType: body.taskType as any,
    });
  }
}

function getOpsTaskScopeContext(
  request: AuditRequest | undefined,
): OpsTaskScopeContext | undefined {
  if (!request) {
    return undefined;
  }

  const roles = getHeaderList(request, 'x-ops-roles');
  const hubCodes = getHeaderList(request, 'x-ops-hub-codes');
  const userId = (request.headers['x-ops-user-id'] || request.headers['x-user-id'] || '') as string;
  const username = (request.headers['x-ops-username'] || request.headers['x-username'] || '') as string;
  const courierId = (request.headers['x-courier-id'] || '') as string;
  const isGlobalCourier = userId === '30000000' || username === '30000000' || courierId === '30000000';

  if (roles.length === 0 && hubCodes.length === 0 && !isGlobalCourier) {
    return undefined;
  }

  return {
    hubCodes,
    canAccessAllHubs: roles.includes('SYSTEM_ADMIN') || roles.includes('HQ_OPS') || isGlobalCourier,
  };
}

function getHeaderList(request: AuditRequest, name: string): string[] {
  const value = request.headers[name];
  const rawValues = Array.isArray(value) ? value : [value];

  return Array.from(
    new Set(
      rawValues
        .filter((item): item is string => typeof item === 'string')
        .flatMap((item) => item.split(','))
        .map((item) => item.trim().toUpperCase())
        .filter((item) => item.length > 0),
    ),
  );
}
