import * as assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { OpsHubScopeGuard } from './ops-hub-scope.guard';
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('redelivery and reschedule are scoped to the real NDR hub and preserve case-sensitive NDR IDs', async () => {
  let hub = 'HUB-1';
  const paths: string[] = [];
  globalThis.fetch = (async (url: string) => { paths.push(String(url)); return Response.json({ reportedHubCode: hub }); }) as any;
  const guard = new OpsHubScopeGuard({ introspect: async () => ({ active: true, user: { id: 'ops-1', username: '20000001', roles: ['OPS_ADMIN'], hubCodes: ['HUB-1'] } }) } as any,
    { resolveServiceUrl: () => 'http://delivery.internal' } as any);
  const request: any = { method: 'POST', originalUrl: '/ops/dispatch/tasks/redelivery', params: { '0': 'dispatch/tasks/redelivery' },
    headers: { authorization: 'Bearer ops-token' }, body: { ndrCaseId: 'cmAbC123', courierId: '30002022' } };
  const context: any = { switchToHttp: () => ({ getRequest: () => request }) };
  assert.equal(await guard.canActivate(context), true);
  assert.ok(paths[0].endsWith('/ndr/cmAbC123'));
  hub = 'HUB-2'; await assert.rejects(() => guard.canActivate(context), /ngoài phạm vi hub/);
  request.params['0'] = 'delivery/ndr/cmAbC123/reschedule';
  request.originalUrl = '/ops/' + request.params['0'];
  await assert.rejects(() => guard.canActivate(context), /ngoài phạm vi hub/);
  delete request.headers.authorization;
  await assert.rejects(() => guard.canActivate(context), /bearer/);
});

test('NDR scope follows masterdata ancestry rather than shared hub code prefixes', async () => {
  const user = { id: 'ops-1', username: '20000001', roles: ['OPS_ADMIN'], hubCodes: ['HUB'] };
  const hubs = [{ code: 'HUB-1', parentCode: 'REGION' }, { code: 'HUB-2', parentCode: 'REGION' }];
  globalThis.fetch = (async (url: string) => Response.json(String(url).endsWith('/hubs') ? hubs : { reportedHubCode: 'HUB-1' })) as any;
  const guard = new OpsHubScopeGuard({ introspect: async () => ({ active: true, user }) } as any,
    { resolveServiceUrl: () => 'http://internal' } as any);
  const request: any = { method: 'POST', originalUrl: '/ops/dispatch/tasks/redelivery', params: { '0': 'dispatch/tasks/redelivery' },
    headers: { authorization: 'Bearer ops-token' }, body: { ndrCaseId: 'cmAbC123', courierId: '30002022' } };
  const context: any = { switchToHttp: () => ({ getRequest: () => request }) };
  await assert.rejects(() => guard.canActivate(context), /ngoài phạm vi hub/);
  user.hubCodes = ['HUB-2'];
  await assert.rejects(() => guard.canActivate(context), /ngoài phạm vi hub/);
  user.hubCodes = ['REGION'];
  assert.equal(await guard.canActivate(context), true);
});
