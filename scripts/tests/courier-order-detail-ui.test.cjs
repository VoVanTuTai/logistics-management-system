const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const ts = require('../../apps/customer-mobile/node_modules/typescript');
const opsRequire = createRequire(path.resolve(__dirname, '../../apps/ops-web/package.json'));
const guestRequire = createRequire(path.resolve(__dirname, '../../apps/guest-web/package.json'));
const { JSDOM } = opsRequire('jsdom');
const React = opsRequire('react');
const { createRoot } = opsRequire('react-dom/client');
const { act } = React;

function load(file, requireModule, globals = {}, suffix = '') {
  const filename = path.resolve(__dirname, '../..', file);
  const source = fs.readFileSync(filename, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
  const exports = {};
  vm.runInNewContext(code + suffix, { exports, require: requireModule, console, setTimeout, clearTimeout, ...globals }, { filename });
  return exports;
}
const contact = (id, name, phone) => ({ courierId: id, name, phone, taskId: 'pickup-task',
  taskType: 'PICKUP', taskStatus: 'ASSIGNED', profileStatus: 'AVAILABLE' });
const makeShipment = (pickup) => ({ id: 'shipment-1', code: '333994942673', currentStatus: 'TASK_ASSIGNED',
  createdAt: '2026-12-05T01:43:45Z', updatedAt: '2026-12-05T01:43:45Z',
  metadata: { pickupCourierId: '30000001', courierName: 'Nguyễn Văn Hùng', courierPhone: '0903000001',
    sender: { name: 'Người gửi', hubCode: '07912W001' }, receiver: { name: 'Người nhận' } },
  courierAssignments: { status: 'AVAILABLE', pickup, delivery: null },
});

test('actual order detail refreshes reassigned courier and removes call links after lookup failure', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/orders' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const resolver = load('apps/guest-web/src/utils/courierResolver.ts', require);
  const timers = [];
  const initial = makeShipment(contact('30002022', 'Courier Q12 B - Nam Hà Huy Giáp', '0903200022'));
  let current = initial;
  let fail = false;
  const noComponent = () => null;
  const otherExports = new Proxy({ __esModule: true, default: noComponent }, { get: (object, key) => key in object ? object[key] : noComponent });
  const component = load('apps/guest-web/src/pages/OrdersPage.tsx', (name) => {
    if (name === 'react') return { ...React, default: React };
    if (name === 'qrcode-generator') return guestRequire('qrcode-generator');
    if (name.includes('courierResolver')) return resolver;
    if (name.includes('useAuthStore')) return { useAuthStore: () => ({ token: 'customer-token' }) };
    if (name.includes('shipment.api')) return { shipmentApi: { getShipmentByCode: async () => {
      if (fail) throw new Error('Network unavailable');
      return current;
    } } };
    return otherExports;
  }, { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    setInterval: (callback) => { timers.push(callback); return timers.length; }, clearInterval: () => {} },
  '\nexports.OrderDetailModal = OrderDetailModal;');
  const root = createRoot(document.getElementById('root'));
  try {
    await act(async () => root.render(React.createElement(component.OrderDetailModal, {
      shipment: initial, onClose: () => {}, onTrack: () => {}, onPrint: () => {},
    })));
    assert.ok(document.body.textContent.includes('Courier Q12 B - Nam Hà Huy Giáp'));
    assert.ok(!document.body.textContent.includes('Nguyễn Văn Hùng'));
    assert.ok(document.querySelector('a[href="tel:0903200022"]'));
    current = makeShipment(contact('30002021', 'Người lấy thay thế', '0903200021'));
    await act(async () => { await timers[0](); });
    assert.ok(document.body.textContent.includes('Người lấy thay thế'));
    assert.ok(!document.querySelector('a[href="tel:0903200022"]'));
    assert.ok(document.querySelector('a[href="tel:0903200021"]'));
    fail = true;
    await act(async () => { await timers[0](); });
    assert.ok(document.body.textContent.includes('Chưa tải được phân công'));
    assert.equal(document.querySelectorAll('a[href^="tel:"]').length, 0);
    assert.ok(document.body.textContent.includes('333994942673'), 'order content remains available');
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    Object.assign(globalThis, previous);
  }
});
