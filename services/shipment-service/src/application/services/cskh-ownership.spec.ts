import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { CskhService } from './cskh.service';

test('ticket list matches account ID and unclaimed phone records without exposing another account-owned ticket', async () => {
  let where: any;
  const service = new CskhService(
    {
      cskhTicket: {
        findMany: async (query: any) => {
          where = query.where;
          return [];
        },
      },
    } as any,
    {} as any,
  );
  await service.list({
    customerUserId: 'user-1',
    customerPhone: '+84909123456',
    search: 'abc',
    status: 'NEW',
  });
  assert.equal(where.status, 'NEW');
  assert.equal(Array.isArray(where.AND), true);
  assert.deepEqual(where.AND[0], {
    OR: [
      { customerUserId: 'user-1' },
      { customerUserId: null, customerPhone: { in: ['+84909123456', '84909123456', '0909123456'] } },
    ],
  });
});

test('idempotent ticket creation returns the existing persisted ticket without creating another shipment or ticket', async () => {
  const existing = { id: 'ticket-1', ticketCode: 'TCK-202612-REAL', notes: [] };
  let mutations = 0;
  const service = new CskhService(
    {
      cskhTicket: {
        findUnique: async () => existing,
        create: async () => {
          mutations++;
        },
      },
      shipment: {
        upsert: async () => {
          mutations++;
        },
      },
    } as any,
    {} as any,
  );
  const result = await service.create({
    customerUserId: 'user-1',
    idempotencyKey: 'user-1:retry-key',
    shipmentCode: '333123456789',
    customerName: 'Khách',
    customerPhone: '0909123456',
    title: 'Khiếu nại',
    description: 'Nội dung',
  });
  assert.equal(result.id, existing.id);
  assert.equal(mutations, 0);
});

test('customer withdraw closes open ticket with audit trail, stays idempotent, and rejects non-owners or escalated claims', async () => {
  let row: any = {
    id: 'ticket-wd-1',
    ticketCode: 'TCK-202612-WD1',
    shipmentCode: '333123456789',
    customerUserId: 'user-1',
    customerName: 'Nguyễn Văn A',
    customerPhone: '0909123456',
    status: 'NEW',
    resolutionSummary: null,
    notes: [],
  };
  const service = new CskhService(
    {
      cskhTicket: {
        findFirst: async () => row,
        update: async ({ data }: any) => {
          row = { ...row, ...data };
          return row;
        },
      },
    } as any,
    {} as any,
  );

  // Reject non-owner
  let nonOwnerErr: any;
  try {
    await service.withdraw('ticket-wd-1', {
      customerUserId: 'user-2',
      customerPhone: '0911111111',
    });
  } catch (err) {
    nonOwnerErr = err;
  }
  assert.match(String(nonOwnerErr?.message || ''), /không có quyền rút/i);

  // Owner withdraws cleanly
  const withdrawn = await service.withdraw('ticket-wd-1', {
    customerUserId: 'user-1',
    customerPhone: '0909123456',
    customerName: 'Nguyễn Văn A',
    reason: 'Shop đã giải quyết',
  });
  assert.equal(withdrawn.status, 'CLOSED');
  assert.match(String(withdrawn.resolutionSummary || ''), /Khách hàng chủ động rút khiếu nại: Shop đã giải quyết/);
  assert.equal((withdrawn.notes as any[]).length, 1);
  assert.equal((withdrawn.notes as any[])[0].authorRole, 'Khách hàng');

  // Idempotent repeat does not duplicate notes or fail
  const repeated = await service.withdraw('ticket-wd-1', {
    customerUserId: 'user-1',
    customerPhone: '0909123456',
  });
  assert.equal(repeated.status, 'CLOSED');
  assert.equal((repeated.notes as any[]).length, 1);

  // Reject ESCALATED_CLAIMS
  row = { ...row, status: 'ESCALATED_CLAIMS', resolutionSummary: null };
  let escalatedErr: any;
  try {
    await service.withdraw('ticket-wd-1', {
      customerUserId: 'user-1',
      customerPhone: '0909123456',
    });
  } catch (err) {
    escalatedErr = err;
  }
  assert.match(String(escalatedErr?.message || ''), /bồi thường chính thức/i);
});
