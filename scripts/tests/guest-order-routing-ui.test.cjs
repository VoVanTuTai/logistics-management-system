const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const ts = require('../../services/chatbot-service/node_modules/typescript');
const opsRequire = createRequire(path.resolve(__dirname, '../../apps/ops-web/package.json'));
const { JSDOM } = opsRequire('jsdom');
const React = opsRequire('react');
const { createRoot } = opsRequire('react-dom/client');
const { act } = React;

function loadSource(file, requireModule, globals = {}) {
  const filename = path.resolve(__dirname, '../..', file);
  const source = fs.readFileSync(filename, 'utf8').replaceAll('import.meta.env', '({ MODE: "test", DEV: false })');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText;
  const exports = {};
  vm.runInNewContext(code + (file.endsWith('/App.tsx') ? '\nexports.CreateOrderPage = CreateOrderPage;' : ''), { exports, require: requireModule, console, setTimeout, clearTimeout, ...globals }, { filename });
  return exports;
}

const hubs = [
  { code: '07904W001', name: 'Bưu cục Phường An Nhơn', province: 'Thành phố Hồ Chí Minh', ward: 'Phường An Nhơn', district: 'Quận Gò Vấp' },
  { code: '00104W001', name: 'Bưu cục Phường Trung Liệt', province: 'Thành phố Hà Nội', ward: 'Phường Trung Liệt', district: 'Quận Đống Đa' },
  { code: '07912W001', name: 'Bưu cục Phường An Phú Đông', province: 'Thành phố Hồ Chí Minh', ward: 'Phường An Phú Đông', district: 'Quận 12' },
  { code: '00103W001', name: 'Bưu cục Phường Dịch Vọng', province: 'Thành phố Hà Nội', ward: 'Phường Dịch Vọng', district: 'Quận Cầu Giấy' },
];
const units = [
  { name: 'Thành phố Hồ Chí Minh', wards: [ { code: 1, name: 'Phường An Nhơn (Quận Gò Vấp)' }, { code: 2, name: 'Phường An Phú Đông (Quận 12)' } ] },
  { name: 'Thành phố Hà Nội', wards: [ { code: 3, name: 'Phường Trung Liệt (Quận Đống Đa)' }, { code: 4, name: 'Phường Dịch Vọng (Quận Cầu Giấy)' } ] },
];

test('actual web create form preserves AI wards, reacts to ward changes and submits matching hub codes', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/create' });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  let submitted;
  const adminData = loadSource('apps/guest-web/src/utils/vietnamAdministrativeData.ts');
  const matching = loadSource('apps/guest-web/src/utils/hubMatching.ts');
  const state = { originProvince: 'Thành phố Hồ Chí Minh', destProvince: 'Thành phố Hà Nội', senderWard: 'Phường An Phú Đông', receiverWard: 'Phường Dịch Vọng', senderHubCode: '07904W001', receiverHubCode: '00104W001', senderAddress: '300 Hà Huy Giáp', receiverAddress: '25 Tràng Tiền', receiverName: 'Trần Thị B', receiverPhone: '0912345678' };
  const auth = { token: 'test-token', phone: '0909123456', user: { id: 'test-user', displayName: 'Nguyễn Văn A' } };
  const noComponent = () => null;
  const otherExports = new Proxy({ __esModule: true, default: noComponent }, { get: (obj, key) => key in obj ? obj[key] : noComponent });
  const module = loadSource('apps/guest-web/src/App.tsx', (name) => {
    if (name === 'react') return { ...React, default: React };
    if (name === 'react-router-dom') return { useNavigate: () => () => {}, useLocation: () => ({ state }) };
    if (name.includes('utils/vietnamAdministrativeData')) return adminData;
    if (name.includes('utils/hubMatching')) return matching;
    if (name.includes('store/useAuthStore')) return { useAuthStore: () => auth };
    if (name.includes('services/api/masterdata.api')) return { masterdataApi: { getHubs: async () => hubs, getAdministrativeUnits: async () => units } };
    if (name.includes('services/api/pricing.api')) return { pricingApi: { calculateQuote: async () => ({ totalFee: 42000 }) } };
    if (name.includes('services/api/shipment.api')) return { shipmentApi: { createShipment: async (_token, metadata) => { submitted = metadata; return { code: '333123456789', metadata }; } } };
    if (name.includes('utils/savedAddressService')) return { getSavedAddresses: () => [], getDefaultAddress: () => null };
    return otherExports;
  }, { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage });
  const root = createRoot(document.getElementById('root'));
  try {
    await act(async () => { root.render(React.createElement(module.CreateOrderPage)); });
    const selects = () => [...document.querySelectorAll('select')];
    const senderWard = selects().find(el => [...el.options].some(o => o.value === 'Phường An Phú Đông'));
    const receiverWard = selects().find(el => [...el.options].some(o => o.value === 'Phường Dịch Vọng'));
    assert.equal(senderWard.value, 'Phường An Phú Đông');
    assert.equal(receiverWard.value, 'Phường Dịch Vọng');
    assert.ok(document.body.textContent.includes('Hub gửi: 07912W001'));
    assert.ok(document.body.textContent.includes('Hub nhận: 00103W001'));
    await act(async () => { senderWard.value = 'Phường An Nhơn'; senderWard.dispatchEvent(new dom.window.Event('change', { bubbles: true })); receiverWard.value = 'Phường Trung Liệt'; receiverWard.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    assert.ok(document.body.textContent.includes('Hub gửi: 07904W001'));
    assert.ok(document.body.textContent.includes('Hub nhận: 00104W001'));
    await act(async () => { senderWard.value = 'Phường An Phú Đông'; senderWard.dispatchEvent(new dom.window.Event('change', { bubbles: true })); receiverWard.value = 'Phường Dịch Vọng'; receiverWard.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    await act(async () => { document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); });
    assert.equal(submitted.sender.hubCode, '07912W001');
    assert.equal(submitted.receiver.hubCode, '00103W001');
    assert.equal(submitted.routing.originHubCode, '07912W001');
    assert.equal(submitted.routing.destinationHubCode, '00103W001');
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test('web create form distinguishes duplicate ward names across districts (Phường 13 Quận 3 vs Quận Tân Bình)', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/create' });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  let submitted;
  const adminData = loadSource('apps/guest-web/src/utils/vietnamAdministrativeData.ts');
  const matching = loadSource('apps/guest-web/src/utils/hubMatching.ts');
  const dupHubs = [
    ...hubs,
    { code: '07903W001', name: 'Bưu cục Phường 13 - Quận 3', province: 'Thành phố Hồ Chí Minh', ward: 'Phường 13', district: 'Quận 3' },
    { code: '07913W001', name: 'Bưu cục Phường 13 - Tân Bình', province: 'Thành phố Hồ Chí Minh', ward: 'Phường 13', district: 'Quận Tân Bình' },
    { code: '003079B001', name: 'Bưu cục Hồ Chí Minh', province: 'Thành phố Hồ Chí Minh' },
  ];
  const dupUnits = [
    {
      name: 'Thành phố Hồ Chí Minh',
      wards: [
        { code: 1, name: 'Phường 13 (Quận 3)' },
        { code: 2, name: 'Phường 13 (Quận Tân Bình)' },
        { code: 3, name: 'Phường 13 (Quận 10)' },
      ],
    },
  ];
  const state = { originProvince: 'Thành phố Hồ Chí Minh', destProvince: 'Thành phố Hồ Chí Minh', senderWard: 'Phường 13', senderDistrict: 'Quận 3', receiverWard: 'Phường 13', receiverDistrict: 'Quận Tân Bình', senderAddress: '78 Lê Văn Sỹ', receiverAddress: '789 Cộng Hòa', receiverName: 'Trần Thị B', receiverPhone: '0912345678' };
  const auth = { token: 'test-token', phone: '0909123456', user: { id: 'test-user', displayName: 'Nguyễn Văn A' } };
  const noComponent = () => null;
  const otherExports = new Proxy({ __esModule: true, default: noComponent }, { get: (obj, key) => key in obj ? obj[key] : noComponent });
  const module = loadSource('apps/guest-web/src/App.tsx', (name) => {
    if (name === 'react') return { ...React, default: React };
    if (name === 'react-router-dom') return { useNavigate: () => () => {}, useLocation: () => ({ state }) };
    if (name.includes('utils/vietnamAdministrativeData')) return adminData;
    if (name.includes('utils/hubMatching')) return matching;
    if (name.includes('store/useAuthStore')) return { useAuthStore: () => auth };
    if (name.includes('services/api/masterdata.api')) return { masterdataApi: { getHubs: async () => dupHubs, getAdministrativeUnits: async () => dupUnits } };
    if (name.includes('services/api/pricing.api')) return { pricingApi: { calculateQuote: async () => ({ totalFee: 22000 }) } };
    if (name.includes('services/api/shipment.api')) return { shipmentApi: { createShipment: async (_token, metadata) => { submitted = metadata; return { code: '333123456790', metadata }; } } };
    if (name.includes('utils/savedAddressService')) return { getSavedAddresses: () => [], getDefaultAddress: () => null };
    return otherExports;
  }, { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, localStorage: dom.window.localStorage, sessionStorage: dom.window.sessionStorage });
  const root = createRoot(document.getElementById('root'));
  try {
    await act(async () => { root.render(React.createElement(module.CreateOrderPage)); });
    const selects = [...document.querySelectorAll('select')];
    const wardSelects = selects.filter((el) => [...el.options].some((o) => o.value === 'Phường 13 (Quận Tân Bình)'));
    assert.equal(wardSelects.length, 2);
    assert.ok(document.body.textContent.includes('Hub gửi: 07903W001'));
    assert.ok(document.body.textContent.includes('Hub nhận: 07913W001'));
    await act(async () => {
      wardSelects[0].value = 'Phường 13 (Quận Tân Bình)';
      wardSelects[0].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      wardSelects[1].value = 'Phường 13 (Quận 10)';
      wardSelects[1].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.ok(document.body.textContent.includes('Hub gửi: 07913W001'));
    assert.ok(document.body.textContent.includes('Hub nhận: 003079B001'));
    await act(async () => { document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); });
    assert.equal(submitted.sender.district, 'Quận Tân Bình');
    assert.equal(submitted.sender.hubCode, '07913W001');
    assert.equal(submitted.receiver.district, 'Quận 10');
    assert.equal(submitted.receiver.hubCode, '003079B001');
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
