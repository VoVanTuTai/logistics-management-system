import * as assert from 'node:assert/strict';
import { test } from 'node:test';

import { TasksService } from './tasks.service';
import { TaskPrismaRepository } from '../../infrastructure/prisma/task-prisma.repository';

test('batch lookup validates and deduplicates codes before reading the repository', async () => {
  const calls: any[] = [];
  const service = new TasksService({ list: async (filters: any) => { calls.push(filters); return []; } } as any, {} as any, {} as any, {} as any);
  await service.list({ shipmentCodes: ' A, B,A ', taskType: 'PICKUP' });
  assert.deepEqual(calls[0].shipmentCodes, ['A', 'B']);
  assert.equal(calls[0].taskType, 'PICKUP');
  for (const shipmentCodes of ['', '   ', 'x'.repeat(101), Array.from({ length: 101 }, (_, i) => String(i)).join(','), ['A']]) {
    await assert.rejects(() => service.list({ shipmentCodes } as any), /shipmentCodes/);
  }
  assert.equal(calls.length, 1);
});

test('batch filters intersect with existing shipment and active-courier filters', async () => {
  let query: any;
  const repository = new TaskPrismaRepository({ task: { findMany: async (args: any) => { query = args; return []; } } } as any);
  await repository.list({ shipmentCodes: ['A', 'B'], shipmentCode: 'A', courierId: '30002022' });
  assert.deepEqual(query.where.shipmentCode, { equals: 'A', in: ['A', 'B'] });
  assert.deepEqual(query.where.assignments, { some: { courierId: '30002022', unassignedAt: null } });
  await repository.list({ shipmentCode: 'A' });
  assert.equal(query.where.shipmentCode, 'A', 'legacy single-code queries retain their contract');
});
