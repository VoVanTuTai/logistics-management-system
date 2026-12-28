import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { TasksService } from './tasks.service';
import { DispatchEventHandlersService } from './dispatch-event-handlers.service';

function fixture() {
  const now = Date.now();
  const ndr: any = { id: 'ndr-1', status: 'RESCHEDULED', shipmentCode: '333123456789', reportedHubCode: 'HUB-1',
    rescheduleAt: new Date(now - 60000).toISOString(), createdAt: new Date(now - 300000).toISOString(), updatedAt: new Date(now - 120000).toISOString() };
  const shipment: any = { currentStatus: 'NDR_CREATED', isLocked: false };
  const location: any = { locationCode: 'HUB-1', lastScanType: 'INBOUND', lastScannedAt: new Date(now - 150000).toISOString() };
  const courier: any = { username: '30002022', status: 'ACTIVE', roles: ['COURIER'], hubCodes: ['HUB-1'] };
  const timeline: any[] = [{ statusAfterEventCode: 'INVENTORY_CHECK', eventTypeCode: 'scan.inventory_check', occurredAt: new Date(now - 150000).toISOString() }];
  const tasks: any[] = [];
  const hubs: any[] = [];
  const published: any[] = [];
  const events: any[] = [];
  const repository: any = {
    list: async (filters: any) => tasks.filter(t => !filters.courierId || t.assignments.some((a: any) => a.courierId === filters.courierId && a.unassignedAt === null)),
    findById: async (id: string) => tasks.find(t => t.id === id),
    create: async (input: any) => { const task = { ...input, id: 'task-' + tasks.length, status: 'CREATED', assignments: [], createdAt: new Date(), updatedAt: new Date() }; tasks.push(task); return task; },
    assign: async (id: string, input: any) => { const task = tasks.find(t => t.id === id); Object.assign(task, { status: 'ASSIGNED', note: input.note, assignments: [{ courierId: input.courierId, unassignedAt: null, assignedAt: new Date() }] }); return task; },
    updateStatus: async (id: string, input: any) => { const task = tasks.find(t => t.id === id); Object.assign(task, input); return task; },
  };
  const service = new TasksService(repository, { enqueueTaskAssigned: async (task: any) => events.push(task.id) } as any,
    { publishTaskChanged: (...args: any[]) => published.push(args) } as any, { record: async () => {} } as any);
  (service as any).fetchServiceJson = async (_env: string, path: string) => path.startsWith('ndr/') ? ndr : path.startsWith('shipments/') ? shipment : path.startsWith('locations/') ? location : path.startsWith('auth/users') ? [courier] : path.startsWith('tracking/') ? timeline : path === 'hubs' ? hubs : [];
  const scope = { canAccessAllHubs: false, hubCodes: ['HUB-1'] };
  const audit = { actorId: 'ops-1', actorUsername: 'ops-1' };
  const input = { ndrCaseId: 'ndr-1', courierId: '30002022' };
  return { service, input, scope, audit, ndr, shipment, location, courier, timeline, tasks, events, published, hubs };
}

test('OPS dispatch creates an assigned DELIVERY visible to courier, emits outbox/realtime, and retries without duplicates', async () => {
  const f = fixture();
  const task = await f.service.dispatchRedelivery(f.input, f.scope, f.audit);
  assert.equal(task.status, 'ASSIGNED'); assert.equal(task.taskType, 'DELIVERY');
  assert.equal(task.assignments[0].courierId, '30002022');
  assert.equal((await f.service.list({ courierId: '30002022' })).length, 1);
  assert.equal(f.events.length, 1); assert.ok(f.published.some(([name]) => name === 'assigned'));
  await f.service.dispatchRedelivery(f.input, f.scope, f.audit);
  assert.equal(f.tasks.length, 1); assert.equal(f.events.length, 1);
});

test('manual redelivery allows early OPS dispatch before scheduled appointment while still blocking return flow, locks, missing inventory, wrong custody/courier hub and non-OPS calls', async () => {
  const earlyFixture = fixture();
  earlyFixture.ndr.rescheduleAt = new Date(Date.now() + 86400000).toISOString();
  const earlyTask = await earlyFixture.service.dispatchRedelivery(earlyFixture.input, earlyFixture.scope, earlyFixture.audit);
  assert.equal(earlyTask.status, 'ASSIGNED');
  assert.equal(earlyTask.assignments[0].courierId, '30002022');

  const cases: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.ndr.status = 'RETURN_REQUESTED'; }, f => { f.shipment.currentStatus = 'RETURN_STARTED'; },
    f => { f.shipment.isLocked = true; }, f => { f.timeline.length = 0; },
    f => { f.shipment.currentStatus = 'INVENTORY_CHECK'; f.timeline.length = 0; },
    f => { f.timeline[0].occurredAt = new Date(Date.now() - 900000).toISOString(); },
    f => { f.location.lastScanType = 'OUTBOUND'; },
    f => { f.location.lastScannedAt = new Date(Date.now() - 900000).toISOString(); },
    f => { f.location.locationCode = 'HUB-2'; }, f => { f.courier.hubCodes = ['HUB-2']; },
    f => { f.courier.status = 'DISABLED'; }, f => { f.scope.hubCodes = ['HUB-2']; },
  ];
  for (const mutate of cases) { const f = fixture(); mutate(f); await assert.rejects(() => f.service.dispatchRedelivery(f.input, f.scope, f.audit)); assert.equal(f.tasks.length, 0); }
  const f = fixture(); await assert.rejects(() => f.service.dispatchRedelivery(f.input), /OPS/);
});

test('a delayed NDR event must not cancel a newer redelivery task', async () => {
  const f = fixture(); const task = await f.service.dispatchRedelivery(f.input, f.scope, f.audit);
  await f.service.handleNdrRescheduled({ shipment_code: f.ndr.shipmentCode, ndrCase: f.ndr });
  assert.equal(task.status, 'ASSIGNED');
  const handlers = new DispatchEventHandlersService(f.service);
  await handlers.handleDeliveryFailed({ shipment_code: f.ndr.shipmentCode, occurred_at: f.ndr.createdAt,
    data: { deliveryAttempt: { taskId: 'previous-attempt-task' } } });
  assert.equal(task.status, 'ASSIGNED');
  await handlers.handleDeliveryFailed({ shipment_code: f.ndr.shipmentCode, occurred_at: f.ndr.createdAt, data: {} });
  assert.equal(task.status, 'ASSIGNED');
});

test('automatic redelivery requires a due appointment and physical return scan after the failed attempt', async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.ndr.status = 'RESOLVED'; },
    (f: ReturnType<typeof fixture>) => { f.ndr.rescheduleAt = new Date(Date.now() + 60000).toISOString(); },
    (f: ReturnType<typeof fixture>) => { f.location.locationCode = 'HUB-2'; },
    (f: ReturnType<typeof fixture>) => { f.location.lastScanType = 'OUTBOUND'; },
    (f: ReturnType<typeof fixture>) => { f.location.lastScannedAt = '2000-01-01T00:00:00Z'; },
  ]) {
    const f = fixture(); mutate(f);
    (f.service as any).autoAssignDeliveryTask = async () => { throw new Error('Must not auto dispatch'); };
    assert.equal(await f.service.tryAutoRedeliverFromNdr(f.ndr), null);
  }
});

test('redelivery permits a real parent hub but rejects sibling hubs and a coincidental code prefix', async () => {
  const f = fixture();
  f.hubs.push({ code: 'HUB-1', parentCode: 'REGION' }, { code: 'HUB-2', parentCode: 'REGION' });
  f.scope.hubCodes = ['HUB-2'];
  await assert.rejects(() => f.service.dispatchRedelivery(f.input, f.scope, f.audit), /OPS/);
  f.scope.hubCodes = ['HUB'];
  await assert.rejects(() => f.service.dispatchRedelivery(f.input, f.scope, f.audit), /OPS/);
  f.scope.hubCodes = ['REGION'];
  assert.equal((await f.service.dispatchRedelivery(f.input, f.scope, f.audit)).status, 'ASSIGNED');
});

test('a later schedule revision can dispatch again despite a task marker from an earlier revision', async () => {
  const f = fixture();
  f.tasks.push({ id: 'old', taskType: 'DELIVERY', status: 'COMPLETED', note: '[AUTO_REDELIVERY:ndr-1]', createdAt: new Date(Date.now() - 900000), assignments: [] });
  let called = false;
  (f.service as any).autoAssignDeliveryTask = async () => { called = true; return { id: 'next' }; };
  await f.service.tryAutoRedeliverFromNdr(f.ndr);
  assert.equal(called, true);
});

test('listCouriers scopes strictly to the OPS branch hub and rejects out-of-scope hub queries', async () => {
  const f = fixture();
  const authUsers = [
    { username: '30000000', status: 'ACTIVE', roles: ['COURIER'], hubCodes: ['07912W001', '00101W001'] },
    { username: '30002021', status: 'ACTIVE', roles: ['COURIER'], hubCodes: ['07912W001'] },
    { username: '30002022', status: 'ACTIVE', roles: ['COURIER'], hubCodes: ['07912W001'] },
    { username: '30000079', status: 'ACTIVE', roles: ['COURIER'], hubCodes: ['003079B001'] },
    { username: '30002001', status: 'ACTIVE', roles: ['COURIER'], hubCodes: ['00101W001'] },
    { username: '30002099', status: 'DISABLED', roles: ['COURIER'], hubCodes: ['07912W001'] },
  ];
  (f.service as any).fetchServiceJson = async (_env: string, path: string) =>
    path.startsWith('auth/users') ? authUsers : path === 'hubs' ? f.hubs : [];

  const branchScope = { canAccessAllHubs: false, hubCodes: ['07912W001', '003079B001'] };
  assert.deepEqual(await f.service.listCouriers(branchScope), ['30002021', '30002022']);
  assert.deepEqual(await f.service.listCouriers(branchScope, '07912W001'), ['30002021', '30002022']);
  assert.deepEqual(await f.service.listCouriers(branchScope, '00101W001'), []);

  const adminScope = { canAccessAllHubs: true, hubCodes: ['000HQ001'] };
  assert.deepEqual(await f.service.listCouriers(adminScope), ['30000000', '30000079', '30002001', '30002021', '30002022']);
  assert.deepEqual(await f.service.listCouriers(adminScope, '00101W001'), ['30002001']);
});
