const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../../services/chatbot-service/node_modules/typescript');

function loadClient(app, className, fetch) {
  const filename = path.resolve(__dirname, `../../apps/${app}/src/services/api/client.ts`);
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, fetch, AbortController, setTimeout, clearTimeout, window: undefined,
    require: (name) => {
      if (name.includes('utils/env')) return { appEnv: { gatewayBaseUrl: 'https://ops.test', requestTimeoutMs: 1000, gatewayFallbackBaseUrls: [] } };
      if (name.includes('async-storage')) return { default: { getItem: async () => null, setItem: async () => {} } };
      throw new Error(`Unexpected dependency ${name}`);
    },
  }, { filename });
  return new exports[className]('https://ops.test', 1000, ['https://backup.test']);
}
for (const [app, className] of [['courier-mobile', 'CourierApiClient'], ['customer-mobile', 'CustomerApiClient']]) {
  test(`${app}: known Vite host 403 tries and remembers working gateway`, async () => {
    const urls = [];
    const client = loadClient(app, className, async (url) => {
      urls.push(url);
      return url.startsWith('https://ops.test')
        ? new Response('Blocked request. This host is not allowed. Add it to server.allowedHosts.', { status: 403 })
        : Response.json({ ok: true });
    });
    assert.equal((await client.request('/courier/auth/auth/login', { method: 'POST', body: { username: 'test' } })).ok, true);
    assert.equal((await client.request('/health')).ok, true);
    assert.deepEqual(urls, ['https://ops.test/courier/auth/auth/login', 'https://backup.test/courier/auth/auth/login', 'https://backup.test/health']);
  });
  test(`${app}: real authorization 403 never retries another gateway`, async () => {
    let calls = 0;
    const client = loadClient(app, className, async () => { calls++; return Response.json({ message: 'Không có quyền' }, { status: 403 }); });
    await assert.rejects(client.request('/customer/shipment/shipments'), (error) => error.status === 403 && error.message === 'Không có quyền');
    assert.equal(calls, 1);
  });
  test(`${app}: failed write HTTP 500 is not retried`, async () => {
    let calls = 0;
    const client = loadClient(app, className, async () => { calls++; return Response.json({ message: 'Database error' }, { status: 500 }); });
    await assert.rejects(client.request('/courier/dispatch/tasks', { method: 'POST', body: {} }), (error) => error.status === 500);
    assert.equal(calls, 1);
  });
}
