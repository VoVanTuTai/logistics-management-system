import * as assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { CustomerModule } from './customer.module';
import { PublicModule } from '../public/public.module';

@Module({ imports: [CustomerModule, PublicModule] })
class TicketTestModule {}

test('tickets persist across two sessions of one account, ignore forged identity, and deny other accounts/public access', async () => {
  const keys = ['AUTH_SERVICE_URL', 'SHIPMENT_SERVICE_URL', 'GATEWAY_AUTH_ENABLED'] as const;
  const old = keys.map(key => process.env[key]);
  const records: any[] = [];
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    const url = new URL(request.url!, 'http://internal');
    requests.push(url.pathname);
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    let result: unknown;
    if (url.pathname === '/auth/introspect') {
      const other = body.accessToken === 'other-device';
      result = { active: true, user: { id: other ? 'user-2' : 'user-1', username: other ? '0911111111' : '0909123456',
        phone: other ? '0911111111' : '+84909123456', displayName: 'Tên thật', roles: ['CUSTOMER'] } };
    } else if (url.pathname.startsWith('/shipments/')) {
      result = { code: '333123456789', createdByUserId: 'user-1', metadata: {} };
    } else if (url.pathname === '/cskh/tickets/routing-preview') {
      result = {
        assignedHubCode: '07912W001',
        assignedHubName: 'Bưu cục Phường An Phú Đông - Quận 12',
        custodyStage: 'PRE_PICKUP',
        routingBasis: 'ORIGIN_PICKUP_UNIT',
        routingReason: 'Đơn chưa lấy hàng.',
      };
    } else if (url.pathname === '/cskh/tickets' && request.method === 'POST') {
      const existing = records.find(ticket => ticket.idempotencyKey === body.idempotencyKey);
      result = existing || { ...body, id: 'ticket-' + records.length, ticketCode: 'TCK-TEST-' + records.length, status: 'NEW' };
      if (!existing) records.push(result);
    } else if (/^\/cskh\/tickets\/[^/]+\/withdraw$/.test(url.pathname) && request.method === 'POST') {
      const ticketId = decodeURIComponent(url.pathname.split('/')[3]);
      const found = records.find(ticket => ticket.id === ticketId);
      if (!found) {
        response.statusCode = 404;
      } else {
        found.status = 'CLOSED';
        found.resolutionSummary = body.reason
          ? `Khách hàng chủ động rút khiếu nại: ${body.reason}`
          : 'Khách hàng chủ động rút khiếu nại.';
        result = found;
      }
    } else if (url.pathname === '/cskh/tickets') {
      result = records.filter(ticket => ticket.customerUserId === url.searchParams.get('customerUserId'));
    } else {
      result = records.find(ticket => ticket.id === url.pathname.split('/').at(-1));
      if (!result) response.statusCode = 404;
    }
    response.end(JSON.stringify(result || { message: 'Not found' }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const upstream = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.AUTH_SERVICE_URL = upstream; process.env.SHIPMENT_SERVICE_URL = upstream; process.env.GATEWAY_AUTH_ENABLED = 'true';
  const app = await NestFactory.create(TicketTestModule, { logger: false });
  try {
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    const path = '/customer/shipment/cskh/tickets';
    const get = (token: string, suffix = '') => fetch(base + path + suffix, { headers: { authorization: 'Bearer ' + token } });
    const draft = { shipmentCode: '333123456789', title: 'Kiện bị hỏng', description: 'Cần đối chiếu bằng chứng', category: 'DAMAGE_COMPLAINT',
      idempotencyKey: 'one-submission', customerUserId: 'forged-user', customerPhone: '0999999999', customerName: 'Tên giả' };
    const post = () => fetch(base + path, { method: 'POST', headers: { authorization: 'Bearer device-1', 'Content-Type': 'application/json' }, body: JSON.stringify(draft) });
    const createdResponse = await post(); assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json() as any;
    assert.equal(created.customerUserId, 'user-1'); assert.equal(created.customerPhone, '0909123456'); assert.equal(created.customerName, 'Tên thật');
    const repeated = await (await post()).json() as any;
    assert.equal(repeated.id, created.id); assert.equal(records.length, 1);
    const secondDevice = await (await get('device-2')).json() as any[];
    assert.equal(secondDevice.length, 1); assert.equal(secondDevice[0].ticketCode, created.ticketCode);
    assert.deepEqual(await (await get('other-device', '?customerUserId=user-1&customerPhone=0909123456')).json(), []);
    assert.equal((await get('other-device', '/' + created.id)).status, 404);
    assert.equal((await fetch(base + '/public/shipment/cskh/tickets')).status, 401);
    assert.equal((await fetch(base + '/public/shipment/cskh/tickets/routing-preview?shipmentCode=333123456789')).status, 401);
    assert.equal((await fetch(base + path)).status, 401);
    const previewOwner = await get('device-1', '/routing-preview?shipmentCode=333123456789&category=DELIVERY_EXPEDITE');
    assert.equal(previewOwner.status, 200);
    assert.equal(((await previewOwner.json()) as any).assignedHubCode, '07912W001');
    const previewOther = await get('other-device', '/routing-preview?shipmentCode=333123456789&category=DELIVERY_EXPEDITE');
    assert.equal(previewOther.status, 404);
    assert.equal((await fetch(base + path + '/' + created.id + '/status', { method: 'PATCH', headers: { authorization: 'Bearer device-1', 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'RESOLVED' }) })).status, 403);
    const imageResponse = await get('device-1', '/evidence/upload-url?filename=photo.png&contentType=image%2Fpng');
    assert.equal(imageResponse.status, 200);
    const signed = await imageResponse.json() as any;
    assert.ok(signed.data.publicUrl.includes('/cskh-evidence/'));
    const postDraft = (body: unknown) => fetch(base + path, { method: 'POST', headers: { authorization: 'Bearer device-1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const withImage = await postDraft({ ...draft, idempotencyKey: 'evidence-submission', images: [{ fileName: 'photo.png', url: signed.data.publicUrl, fileSizeBytes: 123 }] });
    assert.equal(withImage.status, 201);
    assert.equal((await withImage.json() as any).images[0].bucket, signed.data.bucket);
    const lost = await postDraft({ ...draft, idempotencyKey: 'lost-submission', category: 'LOST_IN_TRANSIT' });
    assert.equal(lost.status, 201);
    assert.equal((await lost.json() as any).category, 'LOST_IN_TRANSIT');
    const invalidImage = await postDraft({ ...draft, idempotencyKey: 'invalid-image', images: [{ fileName: 'bad.png', url: 'https://unrelated.example/image.png' }] });
    assert.equal(invalidImage.status, 400);
    assert.equal((await fetch(base + path + '/' + created.id + '/withdraw', { method: 'POST', headers: { authorization: 'Bearer other-device', 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'Rút hộ' }) })).status, 404);
    const withdrawnRes = await fetch(base + path + '/' + created.id + '/withdraw', { method: 'POST', headers: { authorization: 'Bearer device-1', 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'Đã nhận được hàng' }) });
    assert.equal(withdrawnRes.status, 201);
    const withdrawnTicket = await withdrawnRes.json() as any;
    assert.equal(withdrawnTicket.status, 'CLOSED');
    assert.match(String(withdrawnTicket.resolutionSummary || ''), /Đã nhận được hàng/);
    assert.ok(requests.includes('/cskh/tickets'));
  } finally {
    await app.close(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    keys.forEach((key, index) => { if (old[index] === undefined) delete process.env[key]; else process.env[key] = old[index]; });
  }
});
