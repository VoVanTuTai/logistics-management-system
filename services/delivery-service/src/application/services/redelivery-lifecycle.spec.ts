import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { NdrService } from './ndr.service';
import { DeliveryAttemptPrismaRepository } from '../../infrastructure/prisma/delivery-attempt-prisma.repository';

function ndrService(status: string) {
  const calls: string[] = [];
  const ndr = { id: 'ndr-1', shipmentCode: '333123456789', status };
  const service = new NdrService({ findById: async () => ndr, reschedule: async () => { calls.push('reschedule'); return { ...ndr, status: 'RESCHEDULED' }; } } as any,
    {} as any, { enqueueNdrRescheduled: async () => calls.push('outbox') } as any, { record: async () => calls.push('audit') } as any);
  return { service, calls };
}

test('NDR reschedule rejects invalid/past appointments and terminal cases before writes', async () => {
  for (const date of ['invalid', new Date(Date.now() - 60000).toISOString()]) {
    const f = ndrService('CREATED'); await assert.rejects(() => f.service.reschedule('ndr-1', { nextDeliveryAt: date })); assert.equal(f.calls.length, 0);
  }
  for (const status of ['RETURN_REQUESTED', 'RESOLVED']) {
    const f = ndrService(status); await assert.rejects(() => f.service.reschedule('ndr-1', { nextDeliveryAt: new Date(Date.now() + 3600000).toISOString() })); assert.equal(f.calls.length, 0);
  }
  const f = ndrService('CREATED'); await f.service.reschedule('ndr-1', { nextDeliveryAt: new Date(Date.now() + 3600000).toISOString() });
  assert.deepEqual(f.calls, ['reschedule', 'outbox', 'audit']);
});

test('the canonical validated appointment is the one written when legacy aliases are both supplied', async () => {
  const nextDeliveryAt = new Date(Date.now() + 3600000).toISOString();
  let saved: any;
  const service = new NdrService({ findById: async () => ({ id: 'ndr-1', status: 'CREATED' }), reschedule: async (_id: string, input: unknown) => { saved = input; return { id: 'ndr-1' }; } } as any,
    {} as any, { enqueueNdrRescheduled: async () => {} } as any, { record: async () => {} } as any);
  await service.reschedule('ndr-1', { nextDeliveryAt, rescheduleAt: '2000-01-01T00:00:00Z' });
  assert.equal(saved.nextDeliveryAt, nextDeliveryAt);
  assert.equal(saved.rescheduleAt, undefined);
});

test('successful delivery and resolving earlier NDRs share one database transaction', async () => {
  const calls: any[] = [];
  const occurredAt = new Date();
  const attempt = { id: 'attempt-1', shipmentCode: '333123456789', occurredAt, status: 'DELIVERED' };
  const tx = { deliveryAttempt: { create: async () => { calls.push('attempt'); return attempt; }, update: async () => { calls.push('attempt'); return attempt; } },
    ndrCase: { updateMany: async (query: unknown) => { calls.push(query); return { count: 2 }; } } };
  const repository = new DeliveryAttemptPrismaRepository({ $transaction: async (work: any) => { calls.push('begin'); const result = await work(tx); calls.push('commit'); return result; } } as any);
  for (const action of [() => repository.create({ shipmentCode: attempt.shipmentCode, occurredAt, status: 'DELIVERED' }), () => repository.markDelivered(attempt.id, { occurredAt })]) {
    calls.length = 0; await action();
    assert.equal(calls[0], 'begin'); assert.equal(calls[1], 'attempt'); assert.equal(calls[3], 'commit');
    assert.deepEqual(calls[2], { where: { shipmentCode: attempt.shipmentCode, status: { in: ['PENDING_RESOLUTION', 'CREATED', 'RESCHEDULED'] }, createdAt: { lte: occurredAt } }, data: { status: 'RESOLVED' } });
  }
});
