import * as assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';

import { CustomerModule } from './customer.module';

test('HTTP customer route enriches owned orders, preserves errors, and never exposes contacts anonymously', async () => {
  const keys = ['AUTH_SERVICE_URL', 'SHIPMENT_SERVICE_URL', 'DISPATCH_SERVICE_URL', 'GATEWAY_AUTH_ENABLED'] as const;
  const previous = keys.map((key) => process.env[key]);
  let dispatchReads = 0;
  let directoryReads = 0;
  let assignedCourier = '30002022';
  const upstream = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    const url = new URL(request.url!, 'http://upstream');
    if (url.pathname === '/auth/introspect') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const { accessToken } = JSON.parse(Buffer.concat(chunks).toString());
      response.end(JSON.stringify({ active: true, user: {
        id: accessToken, username: accessToken, roles: ['CUSTOMER'], phone: '0909123456',
      } }));
    } else if (url.pathname === '/shipments/333994942673') {
      if (request.headers['x-user-id'] !== 'owner') {
        response.statusCode = 404;
        response.end(JSON.stringify({ message: 'Shipment not found' }));
        return;
      }
      response.setHeader('ETag', '"upstream-body"');
      response.end(JSON.stringify({ id: 'shipment-1', code: '333994942673', createdByUserId: 'owner',
        currentStatus: 'TASK_ASSIGNED', metadata: { pickupCourierId: '30000001', courierName: 'Nguyễn Văn Hùng' } }));
    } else if (url.pathname === '/tasks') {
      dispatchReads++;
      assert.equal(url.searchParams.get('shipmentCodes'), '333994942673');
      response.end(JSON.stringify([{ id: 'task-1', shipmentCode: '333994942673', taskType: 'PICKUP', status: 'ASSIGNED',
        createdAt: '2026-12-05T00:00:00Z', assignments: [
          { courierId: assignedCourier, assignedAt: '2026-12-05T01:00:00Z', unassignedAt: null },
        ] }]));
    } else if (url.pathname === '/auth/users') {
      directoryReads++;
      response.end(JSON.stringify(['30002022', '30002021'].map((id) => ({ username: id,
        displayName: 'Hồ sơ thật ' + id, phone: '0903' + id.slice(-6), roles: ['COURIER'] }))));
    } else {
      response.statusCode = 404;
      response.end(JSON.stringify({ message: 'Unknown upstream path' }));
    }
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  for (const key of keys.slice(0, 3)) process.env[key] = base;
  process.env.GATEWAY_AUTH_ENABLED = 'true';
  const app = await NestFactory.create(CustomerModule, { logger: false });
  try {
    await app.listen(0, '127.0.0.1');
    const gateway = await app.getUrl();
    const path = '/customer/shipment/shipments/333994942673';
    const get = (token?: string) => fetch(gateway + path, { headers: token ? { authorization: 'Bearer ' + token } : {} });
    const anonymous = await get();
    assert.equal(anonymous.status, 401);
    assert.equal(dispatchReads, 0);
    const success = await get('owner');
    assert.equal(success.status, 200);
    assert.equal(success.headers.get('cache-control'), 'private, no-store');
    assert.notEqual(success.headers.get('etag'), '"upstream-body"');
    const body = await success.json() as any;
    assert.equal(body.courierAssignments.pickup.courierId, '30002022');
    assert.equal(body.courierAssignments.pickup.name, 'Hồ sơ thật 30002022');
    assert.equal(body.metadata.pickupCourierId, '30000001', 'domain metadata stays intact');
    assignedCourier = '30002021';
    const changed = await (await get('owner')).json() as any;
    assert.equal(changed.courierAssignments.pickup.courierId, '30002021');
    assert.equal(changed.courierAssignments.pickup.name, 'Hồ sơ thật 30002021');
    assert.equal(directoryReads, 1, 'profile cache may be reused while assignments are refreshed');
    const denied = await get('another-customer');
    assert.equal(denied.status, 404);
    assert.deepEqual(await denied.json(), { message: 'Shipment not found' });
    assert.equal(dispatchReads, 2, 'denied responses must never trigger contact enrichment');
  } finally {
    await app.close();
    await new Promise<void>((resolve, reject) => upstream.close((error) => error ? reject(error) : resolve()));
    keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
  }
});
