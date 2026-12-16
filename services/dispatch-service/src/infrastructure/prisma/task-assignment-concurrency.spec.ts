import * as assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { TaskPrismaRepository } from './task-prisma.repository';
import type { PrismaService } from './prisma.service';

// Opt-in: creates and drops an isolated database on the local development Postgres only.
test('concurrent scheduler/manual delivery creation and courier assignment retain one live task and assignment', {
  skip: process.env.RUN_DISPATCH_DB_TEST !== '1', timeout: 60000,
}, async () => {
  const root = resolve(__dirname, '../../..');
  const environment = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .Config.Env}}', 'NEXUS-dev-postgres'], { encoding: 'utf8' })) as string[];
  const ports = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .NetworkSettings.Ports}}', 'NEXUS-dev-postgres'], { encoding: 'utf8' }));
  const admin = environment.find(value => value.startsWith('POSTGRES_USER='))?.slice('POSTGRES_USER='.length) || 'postgres';
  const password = environment.find(value => value.startsWith('POSTGRES_PASSWORD='))?.slice('POSTGRES_PASSWORD='.length) || '';
  const port = ports['5432/tcp']?.[0]?.HostPort;
  assert.ok(port, 'Development Postgres must publish a local test port.');
  const target = new URL('postgresql://127.0.0.1:' + port);
  target.username = admin; target.password = password;
  const database = 'nexus_dispatch_concurrency_' + process.pid + '_' + Date.now();
  target.pathname = '/' + database;
  target.searchParams.set('connection_limit', '8');
  let client: PrismaClient | undefined;
  let created = false;
  const psql = (sql: string) => execFileSync('docker', ['exec', '-i', 'NEXUS-dev-postgres', 'psql', '-U', admin, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], {
    input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  });
  try {
    psql(`CREATE DATABASE "${database}";`); created = true;
    const prepared = spawnSync(resolve(root, 'node_modules/.bin/prisma'), ['db', 'push', '--schema', 'prisma/schema.prisma', '--skip-generate'], {
      cwd: root, env: { ...process.env, DATABASE_URL: target.href }, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(prepared.status, 0, 'Prisma must initialize the isolated test database.');
    client = new PrismaClient({ datasources: { db: { url: target.href } } });
    const repository = new TaskPrismaRepository(client as PrismaService);
    const tasks = await Promise.all(Array.from({ length: 8 }, (_, index) => repository.create({
      taskType: 'DELIVERY', shipmentCode: '333123456789', taskCode: 'concurrent-retry-' + index,
    })));
    assert.equal(new Set(tasks.map(task => task.id)).size, 1, 'scheduler and OPS must share the same live task');
    assert.equal(await client.task.count(), 1);
    const id = tasks[0].id;
    const assigned = await Promise.allSettled([
      repository.assign(id, { courierId: '30002021' }), repository.assign(id, { courierId: '30002022' }),
    ]);
    assert.equal(assigned.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(await client.taskAssignment.count({ where: { taskId: id, unassignedAt: null } }), 1);
    await Promise.all([
      repository.reassign(id, { courierId: '30002023' }), repository.reassign(id, { courierId: '30002024' }),
    ]);
    assert.equal(await client.taskAssignment.count({ where: { taskId: id, unassignedAt: null } }), 1, 'reassignments must atomically release the previous courier');
    assert.equal(await client.taskAssignment.count({ where: { taskId: id } }), 3);
    await repository.updateStatus(id, { status: 'COMPLETED' });
    await assert.rejects(() => repository.assign(id, { courierId: '30002022' }));
    const next = await repository.create({ taskType: 'DELIVERY', shipmentCode: '333123456789', taskCode: 'later-redelivery' });
    assert.notEqual(next.id, id, 'a completed attempt does not block a later valid task');
  } finally {
    await client?.$disconnect();
    if (created) psql(`DROP DATABASE "${database}" WITH (FORCE);`);
  }
});
