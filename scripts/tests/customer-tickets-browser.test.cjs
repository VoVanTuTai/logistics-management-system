const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../../apps/customer-mobile/node_modules/typescript');

function load(file, requireModule, globals = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8').replaceAll('import.meta.env', '({})');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: requireModule, console, URLSearchParams, AbortController, setTimeout, clearTimeout, crypto: {}, ...globals });
  return exports;
}

test('independent browser sessions use the authenticated server API, without localhost or secure-context-only UUID/timeout APIs', async () => {
  const stored = [];
  const calls = [];
  let failed = false;
  const fetch = async (url, options) => {
    calls.push({ url, options });
    assert.ok(!String(url).includes('localhost'));
    assert.ok(!String(url).includes('127.0.0.1'));
    assert.ok(options.headers.Authorization.startsWith('Bearer device-'));
    if (failed) return Response.json({ message: 'Server unavailable' }, { status: 503 });
    if (options.method === 'POST') {
      const draft = JSON.parse(options.body);
      assert.ok(draft.idempotencyKey);
      const ticket = { ...draft, id: 'ticket-1', ticketCode: 'TCK-202612-REAL', status: 'NEW' };
      stored.push(ticket); return Response.json(ticket);
    }
    return Response.json(stored);
  };
  function browser() {
    const client = load('apps/guest-web/src/services/client.ts', require, { fetch, window: { location: { hostname: 'tracking.nexus-ex.site', protocol: 'https:' } } });
    return load('apps/guest-web/src/services/api/tickets.api.ts', name => name === '../client' ? client : require(name), { fetch });
  }
  const firstDevice = browser();
  const ticket = await firstDevice.ticketsApi.create('device-1', { shipmentCode: '333123456789', category: 'GENERAL_INQUIRY', title: 'Hỗ trợ', description: 'Nội dung', idempotencyKey: firstDevice.newTicketRequestId() });
  const secondDevice = browser();
  const tickets = await secondDevice.ticketsApi.list('device-2');
  assert.equal(tickets.length, 1); assert.equal(tickets[0].id, ticket.id);
  assert.equal(calls[1].url, '/customer/shipment/cskh/tickets', 'list must not be restricted to the last tracked shipment');
  failed = true;
  await assert.rejects(() => secondDevice.ticketsApi.create('device-2', { shipmentCode: '333123456789', title: 'Retry', description: 'New issue', category: 'GENERAL_INQUIRY', idempotencyKey: 'retry' }), /Server unavailable/);
  assert.equal(stored.length, 1, 'a failed request must never create a local-only success');
});

test('mobile CSKH uses a bearer session and never falls back to public endpoints or invented local tickets', async () => {
  let fail = false;
  const calls = [];
  const api = load('apps/customer-mobile/src/services/api/cskh.api.ts', name => {
    if (name.includes('authStore')) return { authStore: { getAccessToken: () => 'mobile-token', getUser: () => ({ id: 'user-1' }) } };
    if (name === './client') return { customerApiClient: { request: async (url, options) => {
      calls.push({ url, options }); assert.equal(options.accessToken, 'mobile-token');
      if (fail) throw new Error('Không kết nối được');
      return [];
    } } };
    throw new Error('Unexpected import ' + name);
  });
  assert.equal((await api.cskhApi.getTickets()).length, 0);
  fail = true;
  await assert.rejects(() => api.cskhApi.createTicket({ shipmentCode: '333123456789', customerName: 'Khách', customerPhone: '0909123456', category: 'GENERAL_INQUIRY', title: 'Yêu cầu', description: 'Nội dung' }), /Không kết nối được/);
  assert.ok(calls.every(call => call.url.startsWith('/customer/shipment/cskh/tickets')));
  assert.equal(calls.length, 2);
});

test('evidence uploads use a signed object PUT instead of putting base64 in the complaint request', async () => {
  const calls = [];
  const file = new File(['png-data'], 'C:\\Users\\Tester\\ảnh.png', { type: 'image/png' });
  let uploadFails = false;
  const api = load('apps/guest-web/src/services/api/tickets.api.ts', name => {
    if (name === '../client') return { apiClient: async (url, options) => {
      calls.push({ url, options });
      assert.ok(url.startsWith('/customer/shipment/cskh/tickets/evidence/upload-url?'));
      assert.equal(options.accessToken, 'device-1');
      return { data: { uploadUrl: 'https://objects.example/signed-put', publicUrl: 'https://objects.example/nexus-pod-images/cskh-evidence/photo.png' } };
    } };
    throw new Error('Unexpected import ' + name);
  }, { fetch: async (url, options) => {
    assert.equal(url, 'https://objects.example/signed-put'); assert.equal(options.method, 'PUT');
    assert.equal(options.body, file); assert.ok(options.signal);
    return { ok: !uploadFails };
  } });
  const image = await api.ticketsApi.uploadEvidence('device-1', file);
  assert.equal(image.url, 'https://objects.example/nexus-pod-images/cskh-evidence/photo.png');
  assert.equal(image.fileName, file.name);
  uploadFails = true;
  await assert.rejects(() => api.ticketsApi.uploadEvidence('device-1', file), /Không tải được ảnh/);
  assert.equal(calls.length, 2);
});
