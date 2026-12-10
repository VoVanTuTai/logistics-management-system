import * as assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { ShipmentCouriersService } from './shipment-couriers.service';
import { ServiceRegistryClient } from '../../infrastructure/clients/service-registry.client';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const actor = { id: 'customer-1', phone: '0909123456', roles: ['CUSTOMER'] };
const profile = { username: '30002022', displayName: 'Courier Q12 B - Nam Hà Huy Giáp', phone: '0903200022', roles: ['COURIER'] };
const shipment = (code = '333994942673', extra = {}) => ({
  id: 'shipment-' + code, code, createdByUserId: actor.id,
  metadata: { pickupCourierId: '30000001', courierName: 'Nguyễn Văn Hùng', courierPhone: '0903000001' },
  ...extra,
});
const task = (code = '333994942673', extra = {}) => ({
  id: 'pickup-task', shipmentCode: code, taskType: 'PICKUP', status: 'ASSIGNED',
  createdAt: '2026-12-05T01:43:45Z',
  assignments: [{ courierId: profile.username, assignedAt: '2026-12-05T01:43:46Z', unassignedAt: null }],
  ...extra,
});

function setup(options: {
  tasks?: unknown[]; profiles?: unknown[]; actor?: unknown; dispatchFailure?: boolean;
  profileFailure?: boolean; sessionFailure?: boolean;
} = {}) {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    assert.ok(init?.signal, 'internal reads must have a deadline');
    if (url.pathname === '/auth/introspect') {
      assert.deepEqual(JSON.parse(String(init?.body)), { accessToken: 'customer-token' });
      return Response.json(options.sessionFailure ? { active: false, user: null } : { active: true, user: options.actor ?? actor });
    }
    if (url.pathname === '/auth/users') {
      assert.equal(url.searchParams.get('roleGroup'), 'SHIPPER');
      return options.profileFailure ? new Response('', { status: 503 }) : Response.json(options.profiles ?? [profile]);
    }
    assert.equal(url.pathname, '/tasks');
    if (options.dispatchFailure) return new Response('', { status: 503 });
    const codes = url.searchParams.get('shipmentCodes')!.split(',');
    assert.ok(codes.length <= 100);
    return Response.json(options.tasks ?? codes.map((code) => task(code)));
  }) as typeof fetch;
  const registry = { resolveServiceUrl: (name: string) => 'http://' + name + '.internal' } as ServiceRegistryClient;
  return { service: new ShipmentCouriersService(registry), calls };
}

test('resolves live Dispatch assignment and real profile, preserving original shipment metadata', async () => {
  const { service, calls } = setup();
  const input = shipment();
  const original = JSON.stringify(input);
  const result = await service.enrich(input, 'customer-token') as any;
  assert.equal(result.courierAssignments.pickup.courierId, '30002022');
  assert.equal(result.courierAssignments.pickup.name, profile.displayName);
  assert.equal(result.courierAssignments.pickup.phone, profile.phone);
  assert.equal(result.courierAssignments.pickup.taskId, 'pickup-task');
  assert.equal(result.courierAssignments.delivery, null);
  assert.equal(JSON.stringify(input), original, 'enrichment must not mutate domain data');
  assert.deepEqual(result.metadata, input.metadata);
  assert.equal(calls.length, 3, 'one identity lookup, one task batch, one server-side directory lookup');
});

test('selects the replacement courier and keeps pickup and delivery assignments separate', async () => {
  const { service } = setup({
    tasks: [
      task(undefined, { assignments: [
        { courierId: '30000001', assignedAt: '2026-12-05T01:43:46Z', unassignedAt: '2026-12-05T02:00:00Z' },
        { courierId: '30002022', assignedAt: '2026-12-05T02:00:00Z', unassignedAt: null },
      ] }),
      task(undefined, { id: 'delivery-task', taskType: 'DELIVERY', assignments: [
        { courierId: '30000144', assignedAt: '2026-12-05T03:00:00Z', unassignedAt: null },
      ] }),
    ],
    profiles: [profile, { ...profile, username: '30000144', displayName: 'Bưu tá giao hàng', phone: '0903000144' }],
  });
  const result = await service.enrich(shipment(), 'customer-token') as any;
  assert.equal(result.courierAssignments.pickup.courierId, '30002022');
  assert.equal(result.courierAssignments.delivery.courierId, '30000144');
});

test('does not restore an old courier when the latest task is unassigned or cancelled', async () => {
  for (const status of ['CREATED', 'CANCELLED']) {
    const { service, calls } = setup({ tasks: [
      task(), task(undefined, { id: 'new-task', status, createdAt: '2026-12-05T04:00:00Z', assignments: [] }),
    ] });
    const result = await service.enrich(shipment(), 'customer-token') as any;
    assert.deepEqual(result.courierAssignments, { status: 'AVAILABLE', pickup: null, delivery: null });
    assert.ok(!calls.some((call) => call.url.pathname === '/auth/users'));
  }
});

test('retains the actual last courier for a completed delivery task', async () => {
  const { service } = setup({ tasks: [task(undefined, {
    taskType: 'DELIVERY', status: 'COMPLETED', assignments: [
      { courierId: '30000001', assignedAt: '2026-12-04T01:00:00Z', unassignedAt: '2026-12-04T02:00:00Z' },
      { courierId: '30002022', assignedAt: '2026-12-04T02:00:00Z', unassignedAt: '2026-12-04T03:00:00Z' },
    ],
  })] });
  const result = await service.enrich(shipment(), 'customer-token') as any;
  assert.equal(result.courierAssignments.delivery.courierId, '30002022');
  assert.equal(result.courierAssignments.delivery.taskStatus, 'COMPLETED');
});

test('returns no contact details for unrelated customers, invalid sessions, or non-customer roles', async () => {
  for (const options of [
    { actor: { ...actor, id: 'another-customer', phone: '0911111111' } },
    { sessionFailure: true },
    { actor: { ...actor, roles: ['COURIER'] } },
  ]) {
    const { service, calls } = setup(options);
    const result = await service.enrich(shipment(), 'customer-token') as any;
    assert.deepEqual(result.courierAssignments, { status: 'UNAVAILABLE', pickup: null, delivery: null });
    assert.equal(calls.length, 1, 'must not access Dispatch or courier directory without ownership');
  }
});

test('allows the verified sender or recipient phone and filters other orders from a mixed page', async () => {
  const { service, calls } = setup({ actor: { ...actor, id: 'recipient', phone: '+84909123456' } });
  const result = await service.enrich({ items: [
    shipment('1', { createdByUserId: 'ops', receiverPhone: '0909123456' }),
    shipment('2', { createdByUserId: 'ops', metadata: { sender: { phone: '0909123456' } } }),
    shipment('3', { createdByUserId: 'unrelated' }),
  ], pageInfo: { total: 3 } }, 'customer-token') as any;
  assert.equal(result.items[0].courierAssignments.pickup.courierId, '30002022');
  assert.equal(result.items[1].courierAssignments.pickup.courierId, '30002022');
  assert.equal(result.items[2].courierAssignments.status, 'UNAVAILABLE');
  assert.equal(calls.find((call) => call.url.pathname === '/tasks')!.url.searchParams.get('shipmentCodes'), '1,2');
  assert.deepEqual(result.pageInfo, { total: 3 });
});

test('degrades safely on Dispatch and Auth outages without inventing names or phone numbers', async () => {
  const dispatch = setup({ dispatchFailure: true });
  const dispatchResult = await dispatch.service.enrich(shipment(), 'customer-token') as any;
  assert.equal(dispatchResult.code, shipment().code);
  assert.deepEqual(dispatchResult.courierAssignments, { status: 'UNAVAILABLE', pickup: null, delivery: null });
  const auth = setup({ profileFailure: true });
  const authResult = await auth.service.enrich(shipment(), 'customer-token') as any;
  assert.equal(authResult.courierAssignments.pickup.courierId, '30002022');
  assert.equal(authResult.courierAssignments.pickup.name, null);
  assert.equal(authResult.courierAssignments.pickup.phone, null);
  assert.equal(authResult.courierAssignments.pickup.profileStatus, 'UNAVAILABLE');
});

test('handles missing profiles, invalid phones, and empty results without returning unrelated staff', async () => {
  const missing = setup({ profiles: [{ ...profile, username: 'unrelated-staff' }] });
  const result = await missing.service.enrich(shipment(), 'customer-token') as any;
  assert.equal(result.courierAssignments.pickup.profileStatus, 'NOT_FOUND');
  assert.equal(result.courierAssignments.pickup.phone, null);
  assert.ok(!JSON.stringify(result).includes('unrelated-staff'));
  const invalidPhone = setup({ profiles: [{ ...profile, phone: 'tel:javascript:alert(1)' }] });
  const invalidResult = await invalidPhone.service.enrich(shipment(), 'customer-token') as any;
  assert.equal(invalidResult.courierAssignments.pickup.phone, null);
  const empty = setup({ tasks: [] });
  assert.deepEqual((await empty.service.enrich(shipment(), 'customer-token') as any).courierAssignments,
    { status: 'AVAILABLE', pickup: null, delivery: null });
});

test('batches paginated orders and shares only the short-lived profile lookup', async () => {
  const { service, calls } = setup();
  const page = { items: Array.from({ length: 101 }, (_, i) => shipment(String(i))), pageInfo: { total: 101 } };
  const result = await service.enrich(page, 'customer-token') as any;
  assert.equal(result.items.length, 101);
  assert.equal(calls.filter((call) => call.url.pathname === '/tasks').length, 2);
  assert.equal(calls.filter((call) => call.url.pathname === '/auth/users').length, 1);
  await service.enrich(shipment(), 'customer-token');
  assert.equal(calls.filter((call) => call.url.pathname === '/auth/users').length, 1);
  assert.equal(calls.filter((call) => call.url.pathname === '/tasks').length, 3, 'assignments must be refreshed, not cached');
});

test('bounds work on oversized legacy pages and ignores non-shipment bodies', async () => {
  const { service, calls } = setup();
  const error = { message: 'Not found' };
  assert.equal(await service.enrich(error, 'customer-token'), error);
  assert.equal(calls.length, 0);
  const result = await service.enrich(Array.from({ length: 501 }, (_, i) => shipment(String(i))), 'customer-token') as any[];
  assert.equal(calls.filter((call) => call.url.pathname === '/tasks').length, 5);
  assert.equal(result[500].courierAssignments.status, 'UNAVAILABLE');
});
