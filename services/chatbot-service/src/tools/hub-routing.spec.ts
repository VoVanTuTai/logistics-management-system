import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { FALLBACK_ROUTING_HUBS, parseRoutingHub, resolveRoutingHub } from './hub-routing';
import { LogisticsToolsService } from './logistics-tools.service';
import { LogisticsOrchestratorService } from '../chat/handlers/logistics-orchestrator.service';
import { ResponseFormatterService } from '../chat/formatting/response-formatter.service';
import type { ChatSessionContext } from '../chat/chat.types';

const order = {
  senderName: 'Nguyễn Văn A', senderPhone: '0909123456', senderCity: 'TP.HCM', senderWard: 'Phường An Phú Đông',
  senderAddress: '300 Hà Huy Giáp', senderHubCode: '07904W001',
  receiverName: 'Trần Thị B', receiverPhone: '0912345678', receiverCity: 'Hà Nội', receiverWard: 'Phường Dịch Vọng',
  receiverAddress: '25 Tràng Tiền', receiverHubCode: 'HUB-HN-001', itemName: '2 đôi giày', weightKg: 3, codAmount: 450000,
};

test('live masterdata JSON addresses are parsed for ward routing', () => {
  const hub = parseRoutingHub({ code: '00103W001', name: 'Dịch Vọng', address: JSON.stringify({ province: 'Hà Nội', ward: 'Phường Dịch Vọng', district: 'Quận Cầu Giấy' }) });
  assert.equal(resolveRoutingHub([hub], 'Hà Nội', 'Phường Dịch Vọng')?.code, '00103W001');
});

test('ward match wins over stale explicit and provincial codes', () => {
  assert.equal(resolveRoutingHub(FALLBACK_ROUTING_HUBS, order.senderCity, order.senderWard, '', '07904W001')?.code, '07912W001');
  assert.equal(resolveRoutingHub(FALLBACK_ROUTING_HUBS, order.receiverCity, order.receiverWard, '', 'HUB-HN-001')?.code, '00103W001');
});

test('catalog changes are used instead of hardcoded ward codes', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(FALLBACK_ROUTING_HUBS.map(hub => hub.code === '00103W001' ? { ...hub, code: 'WARD-NEW', name: 'Dịch Vọng cập nhật' } : hub)));
  const resolved = await new LogisticsToolsService().resolveOrderHubs(order);
  assert.equal(resolved.receiverHubCode, 'WARD-NEW');
  assert.equal(resolved.receiverHubName, 'Dịch Vọng cập nhật');
});

test('AI form preview and direct creation persist the same ward hubs and names', async (t) => {
  let persisted: any;
  t.mock.method(globalThis, 'fetch', async (url: any, options: any) => {
    if (String(url).includes('/hubs')) return Response.json(FALLBACK_ROUTING_HUBS);
    if (options?.method === 'POST' && String(url).endsWith('/shipments')) {
      persisted = JSON.parse(options.body);
      return Response.json({ code: persisted.code, metadata: persisted.metadata });
    }
    return Response.json([]);
  });
  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);
  const session: ChatSessionContext = { history: [], lastUpdated: Date.now() };
  const preview = await handler.execute({ message: 'Tạo đơn', action: 'SUBMIT_ORDER_FORM', orderData: order }, session,
    { intent: 'CREATE_ORDER', params: {}, confidence: 1, source: 'explicit-action' });
  assert.equal(preview.orderConfirmation?.senderHubCode, '07912W001');
  assert.equal(preview.orderConfirmation?.receiverHubCode, '00103W001');
  assert.equal(preview.orderConfirmation?.receiverHubName, 'Bưu cục Phường Dịch Vọng - Cầu Giấy');
  const created = await tools.createRetailOrder(order);
  assert.equal(persisted.metadata.sender.hubCode, '07912W001');
  assert.equal(persisted.metadata.receiver.hubCode, '00103W001');
  assert.equal(persisted.metadata.originHubCode, '07912W001');
  assert.equal(persisted.metadata.destinationHubCode, '00103W001');
  assert.equal(created.trackingResult.destinationHubCode, '00103W001');
  assert.equal(created.trackingResult.destinationHubName, preview.orderConfirmation?.receiverHubName);
  assert.match(created.trackingResult.currentLocation!, /An Phú Đông/);
  const confirmation = await handler.execute({ message: 'Xác nhận tạo đơn', action: 'CONFIRM_ORDER' }, { ...session, pendingOrderData: preview.orderConfirmation },
    { intent: 'CREATE_ORDER', params: {}, confidence: 1, source: 'explicit-action' });
  assert.ok(confirmation.shipmentCards?.[0]?.code);
  const receipt = new ResponseFormatterService().formatCreatedOrderReceipt(confirmation.toolAugmentedContext)!;
  assert.ok(receipt.includes(confirmation.shipmentCards![0].code));
  assert.ok(receipt.includes('07912W001'));
  assert.ok(receipt.includes('00103W001'));
  assert.ok(receipt.includes('Dịch Vọng'));

});

test('offline masterdata still resolves the two known ward branches', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Offline'); });
  const resolved = await new LogisticsToolsService().resolveOrderHubs(order);
  assert.equal(resolved.senderHubCode, '07912W001');
  assert.equal(resolved.receiverHubCode, '00103W001');
});

test('Phường An Nhơn resolves to 07904W001 even with stale district and provincial/regional hubs present', () => {
  const hubsWithRegional = [
    { code: '003S001', name: 'Hub miền Nam', province: 'Thành phố Hồ Chí Minh', ward: 'Phường Bến Thành', district: '' },
    { code: '003079B001', name: 'Bưu cục Hồ Chí Minh', province: 'Thành phố Hồ Chí Minh', ward: 'Phường Bến Thành', district: '' },
    ...FALLBACK_ROUTING_HUBS,
  ];
  assert.equal(resolveRoutingHub(hubsWithRegional, 'Thành phố Hồ Chí Minh', 'Phường An Nhơn', 'TP. Thủ Đức', '003079B001')?.code, '07904W001');
  assert.equal(resolveRoutingHub(hubsWithRegional, 'Thành phố Hồ Chí Minh', 'Phường Bến Thành', 'Quận 1')?.code, '07901W001');
});
