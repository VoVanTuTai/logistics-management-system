import * as assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { CskhService } from './cskh.service';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service';

// Opt-in and isolated: never connect to a configured production DATABASE_URL.
test('complaints persist in PostgreSQL, deduplicate simultaneous retries and isolate account ownership', {
  skip: process.env.RUN_CSKH_DB_TEST !== '1', timeout: 60000,
}, async () => {
  const root = resolve(__dirname, '../../..');
  const environment = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .Config.Env}}', 'NEXUS-dev-postgres'], { encoding: 'utf8' })) as string[];
  const ports = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .NetworkSettings.Ports}}', 'NEXUS-dev-postgres'], { encoding: 'utf8' }));
  const admin = environment.find(value => value.startsWith('POSTGRES_USER='))?.slice('POSTGRES_USER='.length) || 'postgres';
  const password = environment.find(value => value.startsWith('POSTGRES_PASSWORD='))?.slice('POSTGRES_PASSWORD='.length) || '';
  const port = ports['5432/tcp']?.[0]?.HostPort;
  assert.ok(port, 'The local development database must publish a test port.');
  const target = new URL('postgresql://127.0.0.1:' + port);
  target.username = admin; target.password = password;
  const database = 'nexus_cskh_persistence_' + process.pid + '_' + Date.now();
  target.pathname = '/' + database;
  let created = false;
  let client: PrismaClient | undefined;
  const psql = (sql: string, db = 'postgres') => execFileSync('docker', ['exec', '-i', 'NEXUS-dev-postgres', 'psql', '-U', admin, '-d', db, '-v', 'ON_ERROR_STOP=1'], {
    input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    psql(`CREATE DATABASE "${database}";`); created = true;
    const prepared = spawnSync(resolve(root, 'node_modules/.bin/prisma'), ['db', 'push', '--schema', 'prisma/schema.prisma', '--skip-generate'], {
      cwd: root, env: { ...process.env, DATABASE_URL: target.href }, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(prepared.status, 0, 'Prisma must initialize the isolated test database.');
    const migration = readFileSync(resolve(root, 'prisma/migrations/20261205040000_customer_ticket_ownership/migration.sql'), 'utf8');
    psql(migration, database); psql(migration, database);
    client = new PrismaClient({ datasources: { db: { url: target.href } } });
    const service = new CskhService(client as PrismaService, {} as any);
    const draft = { shipmentCode: '333123456789', customerUserId: 'customer-1', idempotencyKey: 'customer-1:retry',
      customerName: 'Khách hàng', customerPhone: '0909123456', title: 'Kiện hư hỏng', description: 'Yêu cầu kiểm tra kiện hàng',
      images: [{ fileName: 'photo.png', url: 'https://storage.example/bucket/cskh-evidence/photo.png', bucket: 'bucket', fileSizeBytes: 123 }] };
    await client.shipment.create({ data: { code: draft.shipmentCode, currentStatus: 'DELIVERED' } });
    const retries = await Promise.all(Array.from({ length: 4 }, () => service.create(draft)));
    assert.equal(new Set(retries.map(ticket => ticket.id)).size, 1);
    assert.equal(await client.cskhTicket.count(), 1);
    assert.equal((await service.list({ customerUserId: 'customer-1', customerPhone: '0911111111' }))[0].id, retries[0].id, 'account ownership survives a phone change');
    assert.deepEqual(await service.list({ customerUserId: 'customer-2', customerPhone: draft.customerPhone }), [], 'another account cannot inherit an owned ticket by supplying its phone');
    await service.create({ ...draft, customerUserId: undefined, idempotencyKey: 'legacy', customerPhone: '+84909123456' });
    assert.equal((await service.list({ customerUserId: 'customer-1', customerPhone: draft.customerPhone })).length, 2, 'customer sees both account-owned tickets and unclaimed chatbot/hotline phone tickets');
    assert.equal((await service.list({ customerUserId: 'customer-1', customerPhone: '0911111111' })).length, 1, 'unrelated phone does not pick up another phone number legacy ticket');
    const saved = await service.getById(retries[0].id) as any;
    assert.equal(saved.attachments[0].minioBucket, 'bucket');
    assert.equal(saved.attachments[0].fileSizeBytes, 123);
    assert.equal((await client.shipment.findUniqueOrThrow({ where: { code: draft.shipmentCode } })).currentStatus, 'DELIVERED');
  } finally {
    await client?.$disconnect();
    if (created) psql(`DROP DATABASE "${database}" WITH (FORCE);`);
  }
});
