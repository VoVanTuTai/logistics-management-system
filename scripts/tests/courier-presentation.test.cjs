const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../../apps/customer-mobile/node_modules/typescript');

function load(file) {
  const source = fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', output)(mod.exports, require, mod);
  return mod.exports;
}
const assignment = (id, extra = {}) => ({
  courierId: id, name: 'Courier Q12 B - Nam Hà Huy Giáp', phone: '0903200022',
  taskId: 'pickup-task', taskType: 'PICKUP', taskStatus: 'ASSIGNED', profileStatus: 'AVAILABLE', ...extra,
});
const projection = (pickup, delivery = null) => ({ status: 'AVAILABLE', pickup, delivery });
const meta = { pickupCourierId: '30000001', courierName: 'Nguyễn Văn Hùng', courierPhone: '0903000001',
  currentTaskType: 'PICKUP', sender: { hubCode: '07912W001' } };

for (const app of ['guest-web', 'customer-mobile']) {
  const resolver = load(`apps/${app}/src/utils/courierResolver.ts`);
  test(`${app}: real assignment overrides stale metadata and seeded names`, () => {
    const result = resolver.resolveCourierFromShipment('TASK_ASSIGNED', meta, projection(assignment('30002022')));
    assert.equal(result.role, 'PICKUP');
    assert.equal(result.courier.id, '30002022');
    assert.equal(result.courier.name, 'Courier Q12 B - Nam Hà Huy Giáp');
    assert.equal(result.courier.phone, '0903200022');
  });
  test(`${app}: reassigns immediately and uses a different delivery courier`, () => {
    const next = projection(assignment('30002021', { name: 'Người lấy mới', phone: '0903200021' }));
    assert.equal(resolver.resolveCourierFromShipment('TASK_ASSIGNED', meta, next).courier.id, '30002021');
    const delivered = projection(assignment('30002022'), assignment('30000144', {
      name: 'Người giao', phone: '0903000144', taskType: 'DELIVERY', taskStatus: 'COMPLETED',
    }));
    const result = resolver.resolveCourierFromShipment('DELIVERED', meta, delivered);
    assert.equal(result.role, 'DELIVERY');
    assert.equal(result.courier.id, '30000144');
    assert.equal(result.courier.name, 'Người giao');
  });
  test(`${app}: no assignment, cancelled task, or unavailable service never restores an old courier`, () => {
    for (const data of [projection(null), { status: 'UNAVAILABLE', pickup: null, delivery: null }]) {
      const result = resolver.resolveCourierFromShipment('TASK_ASSIGNED', meta, data);
      assert.equal(result.courier, null);
      assert.equal(result.isUnassigned, true);
    }
    assert.equal(resolver.resolveCourierFromShipment('CANCELLED', meta, projection(assignment('30002022'))).courier, null);
  });
  test(`${app}: missing profile and legacy responses show only a real identifier without a dialable phone`, () => {
    const result = resolver.resolveCourierFromShipment('TASK_ASSIGNED', meta,
      projection(assignment('30002022', { profileStatus: 'UNAVAILABLE', name: 'Fake', phone: '0903000001' })));
    assert.equal(result.courier.name, 'Bưu tá 30002022');
    assert.equal(result.courier.phone, '');
    const legacy = resolver.resolveCourierFromShipment('TASK_ASSIGNED', meta);
    assert.equal(legacy.courier.name, 'Bưu tá 30000001');
    assert.equal(legacy.courier.phone, '');
    assert.equal(resolver.resolveCourierForOrder({}), null);
    assert.equal(resolver.resolveCourierForOrder({ courierName: 'Fake', courierPhone: '0903000001' }), null);
  });
  test(`${app}: ignores a user-written projection in metadata, transit has no made-up delivery courier`, () => {
    const malicious = { ...meta, courierAssignments: projection(assignment('fake-id')) };
    assert.equal(resolver.resolveCourierFromShipment('CREATED', malicious).courier.phone, '');
    const result = resolver.resolveCourierFromShipment('IN_TRANSIT', meta, projection(assignment('30002022')));
    assert.equal(result.role, 'IN_TRANSIT');
    assert.equal(result.courier, null);
    for (const status of ['OUT_FOR_DELIVERY', 'READY_FOR_DELIVERY', 'DELIVERED']) {
      const pendingDelivery = resolver.resolveCourierFromShipment(status, meta, projection(assignment('30002022')));
      assert.equal(pendingDelivery.courier, null, 'pickup courier must never be displayed as the delivery courier');
    }
  });
}

test('courier session labels use the authenticated profile and have no seeded-name fallback', () => {
  const { resolveCourierDisplayName, resolveCourierId } = load('apps/courier-mobile/src/utils/courier.ts');
  assert.equal(resolveCourierDisplayName({ displayName: 'Tên thực', username: '30000001' }), 'Tên thực');
  assert.equal(resolveCourierDisplayName({ username: '30000001' }), 'Bưu tá 30000001');
  assert.equal(resolveCourierId('30000001', '30002022'), '30002022');
});
