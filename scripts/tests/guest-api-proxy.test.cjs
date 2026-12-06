const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Explicit opt-in: this integration test needs Docker and the image used by the web Dockerfile.
test('production Nginx proxies API/auth/query strings on the page origin and preserves SPA refreshes', {
  skip: process.env.RUN_DOCKER_PROXY_TEST !== '1', timeout: 60000,
}, async () => {
  const directory = fs.mkdtempSync('/tmp/nexus-api-proxy-');
  const suffix = process.pid + '-' + Date.now();
  const network = 'nexus-proxy-test-' + suffix;
  const upstream = 'nexus-proxy-upstream-' + suffix;
  const frontend = 'nexus-proxy-frontend-' + suffix;
  const image = 'nginx:1.27-alpine';
  const docker = args => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    fs.writeFileSync(path.join(directory, 'upstream.conf'), `server {
      listen 3000;
      location / {
        default_type application/json;
        return 200 '{"uri":"$request_uri","method":"$request_method","auth":"$http_authorization"}';
      }
    }`);
    fs.mkdirSync(path.join(directory, 'html'));
    fs.writeFileSync(path.join(directory, 'html/index.html'), '<html>tracking-app-test</html>');
    docker(['network', 'create', network]);
    docker(['run', '-d', '--name', upstream, '--network', network, '--network-alias', 'gateway-bff',
      '-v', path.join(directory, 'upstream.conf') + ':/etc/nginx/conf.d/default.conf:ro', image]);
    const config = path.resolve(__dirname, '../../apps/guest-web/nginx.conf');
    docker(['run', '-d', '--name', frontend, '--network', network, '-p', '127.0.0.1::80',
      '-v', config + ':/etc/nginx/conf.d/default.conf:ro', '-v', path.join(directory, 'html') + ':/usr/share/nginx/html:ro', image]);
    docker(['exec', frontend, 'nginx', '-t']);
    const port = docker(['inspect', '--format', '{{(index (index .NetworkSettings.Ports "80/tcp") 0).HostPort}}', frontend]);
    const base = 'http://127.0.0.1:' + port;
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      try { const response = await fetch(base + '/health', { signal: AbortSignal.timeout(1000) }); if (response.ok && (await response.json()).uri === '/health') { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true, 'both Nginx containers must become reachable');
    for (const uri of ['/customer/shipment/cskh/tickets', '/customer/shipment/cskh/tickets/evidence/upload-url?filename=C%3A%5CUsers%5Cphoto.png', '/api/v1/ai-assistant/message']) {
      const method = uri.includes('message') ? 'POST' : 'GET';
      const response = await fetch(base + uri, { method, headers: { authorization: 'Bearer test-session', 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: JSON.stringify({ message: 'test' }) } : {}) });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /application\/json/);
      const body = await response.json();
      assert.equal(body.uri, uri); assert.equal(body.auth, 'Bearer test-session'); assert.equal(body.method, method);
    }
    const page = await fetch(base + '/complaints');
    assert.equal(page.status, 200); assert.match(await page.text(), /tracking-app-test/);
    assert.match(page.headers.get('cache-control'), /no-store/);
  } finally {
    for (const name of [frontend, upstream]) { try { docker(['rm', '-f', name]); } catch {} }
    try { docker(['network', 'rm', network]); } catch {}
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
