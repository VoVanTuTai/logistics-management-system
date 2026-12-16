const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const ts = require('../../apps/customer-mobile/node_modules/typescript');
const opsRequire = createRequire(path.resolve(__dirname, '../../apps/ops-web/package.json'));
const { JSDOM } = opsRequire('jsdom');

function loadPage(requireModule, globals) {
  const filename = path.resolve(__dirname, '../../apps/guest-web/src/pages/CustomerComplaintsPage.tsx');
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: requireModule, console, URLSearchParams, Error, ...globals }, { filename });
  return exports.CustomerComplaintsPage;
}

test('actual complaint page creates a persisted ticket and reads it on another account session mount', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://tracking.nexus-ex.site/complaints' });
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  // Import the renderer after installing the DOM so native text input events are supported.
  const React = opsRequire('react');
  const { createRoot } = opsRequire('react-dom/client');
  const { fireEvent } = opsRequire('@testing-library/react');
  const { act } = React;
  let auth = { token: 'device-1', user: { id: 'user-1' } };
  const records = [];
  const listTokens = [];
  let unavailable = false;
  let sequence = 0;
  const ticketsApi = {
    list: async token => {
      listTokens.push(token);
      if (unavailable) throw new Error('Máy chủ đang không kết nối được');
      return token === 'other-user' ? [] : records.map(record => ({ ...record }));
    },
    create: async (_token, draft) => {
      assert.equal(draft.description, 'Kiện hàng bị hỏng cần kiểm tra');
      assert.equal(draft.shipmentCode, '333123456789');
      assert.ok(draft.idempotencyKey);
      const saved = { ...draft, id: 'server-ticket', ticketCode: 'TCK-202612-PERSISTED', status: 'NEW', createdAt: new Date().toISOString() };
      records.push(saved); return saved;
    },
  };
  const Page = loadPage(name => {
    if (name === 'react') return { ...React, default: React };
    if (name === 'react-router-dom') return { useSearchParams: () => [new URLSearchParams('shipmentCode=333123456789')], Link: props => React.createElement('a', { href: props.to }, props.children) };
    if (name.includes('store/useAuthStore')) return { useAuthStore: () => auth };
    if (name.includes('tickets.api')) return { ticketsApi, newTicketRequestId: () => 'request-' + ++sequence };
    throw new Error('Unexpected import ' + name);
  }, { window: dom.window, document: dom.window.document });
  let root = createRoot(document.getElementById('root'));
  try {
    await act(async () => root.render(React.createElement(Page)));
    assert.match(document.body.textContent, /Khiếu nại của tôi/);
    assert.match(document.body.textContent, /Chưa có phiếu phù hợp/);
    await act(async () => { fireEvent.change(document.querySelector('textarea'), { target: { value: 'Kiện hàng bị hỏng cần kiểm tra' } }); });
    await act(async () => { fireEvent.submit(document.querySelector('form')); });
    assert.equal(records.length, 1);
    assert.match(document.body.textContent, /Đã lưu phiếu TCK-202612-PERSISTED/);
    assert.equal(document.querySelectorAll('article').length, 1);
    await act(async () => root.unmount());
    dom.window.localStorage.clear();
    auth = { ...auth, token: 'device-2' };
    root = createRoot(document.getElementById('root'));
    await act(async () => root.render(React.createElement(Page)));
    assert.equal(listTokens.at(-1), 'device-2');
    assert.match(document.body.textContent, /TCK-202612-PERSISTED/);
    assert.match(document.body.textContent, /Kiện hàng bị hỏng cần kiểm tra/);
    unavailable = true;
    await act(async () => { fireEvent.click([...document.querySelectorAll('button')].find(button => button.textContent === 'Làm mới')); });
    assert.match(document.querySelector('[role="alert"]').textContent, /Máy chủ đang không kết nối được/);
    unavailable = false;
    let finishCreate;
    ticketsApi.create = () => new Promise(resolve => { finishCreate = resolve; });
    await act(async () => { fireEvent.change(document.querySelector('textarea'), { target: { value: 'Một yêu cầu còn đang gửi' } }); });
    await act(async () => { fireEvent.submit(document.querySelector('form')); });
    assert.equal(typeof finishCreate, 'function');
    auth = { token: 'other-user', user: { id: 'user-2' } };
    await act(async () => root.render(React.createElement(Page)));
    await act(async () => finishCreate(records[0]));
    assert.equal(document.querySelectorAll('article').length, 0);
    assert.doesNotMatch(document.body.textContent, /TCK-202612-PERSISTED/);
    assert.equal(listTokens.at(-1), 'other-user');
  } finally {
    await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous);
  }
});
