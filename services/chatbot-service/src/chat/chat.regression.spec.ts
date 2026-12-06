import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ResponseFormatterService } from './formatting/response-formatter.service';
import { IntentRouterService } from './router/intent-router.service';
import { LogisticsOrchestratorService } from './handlers/logistics-orchestrator.service';
import { LogisticsToolsService, resolveShippingFee } from '../tools/logistics-tools.service';
import type { ChatSessionContext, StructuredIntentResult } from './chat.types';

const session = (selectedCode?: string): ChatSessionContext => ({ history: [], lastUpdated: Date.now(), selectedCode });
const router = new IntentRouterService({ hasAnyLlmKey: () => false } as any);
const intent = (name: StructuredIntentResult['intent'], params = {}): StructuredIntentResult => ({ intent: name, params, confidence: 1, source: 'deterministic-fallback' });
function orchestrator(tools: Partial<LogisticsToolsService> = {}) {
  return new LogisticsOrchestratorService({ resolveOrderHubs: async (order: any) => order, ...tools } as any, {} as any, {} as any, {} as any, {} as any);
}
const sample = 'Tạo đơn gửi hàng: Người gửi Nguyễn Văn A, 0909123456, 300 Hà Huy Giáp, Phường An Phú Đông, TP.HCM. Người nhận Trần Thị B, 0912345678, 25 Tràng Tiền,Phường Dịch Vọng, Hà Nội. Gửi 2 đôi giày 3kg, thu hộ COD 450000';

test('exact customer message pre-fills the correct parties, addresses, goods, weight and COD', async () => {
  const dto = { message: sample, userName: 'Tên tài khoản', userPhone: '0988999999' };
  const routed = await router.route(dto, session());
  assert.equal(routed.intent, 'CREATE_ORDER');
  const result = await orchestrator().execute(dto, session(), routed);
  assert.equal(result.orderFormRequested, true);
  const form = result.orderFormData!;
  assert.equal(form.senderName, 'Nguyễn Văn A');
  assert.equal(form.senderPhone, '0909123456');
  assert.equal(form.senderAddress, '300 Hà Huy Giáp');
  assert.equal(form.senderWard, 'Phường An Phú Đông');
  assert.equal(form.senderCity, 'TP. Hồ Chí Minh');
  assert.equal(form.receiverName, 'Trần Thị B');
  assert.equal(form.receiverPhone, '0912345678');
  assert.equal(form.receiverAddress, '25 Tràng Tiền');
  assert.equal(form.receiverWard, 'Phường Dịch Vọng');
  assert.equal(form.receiverCity, 'Hà Nội');
  assert.equal(form.itemName, '2 đôi giày');
  assert.equal(form.weightKg, 3);
  assert.equal(form.codAmount, 450000);
});

test('unlabeled short create message still extracts goods and recipient', async () => {
  const result = await orchestrator().execute({ message: 'Tạo đơn gửi sách nặng 2kg cho chị Lan 0912345678 ở Hà Nội, COD 200k' }, session(), intent('CREATE_ORDER'));
  assert.equal(result.orderFormData?.itemName, 'Sách');
  assert.equal(result.orderFormData?.receiverName, 'Lan');
  assert.equal(result.orderFormData?.codAmount, 200000);
});

for (const selected of [{ selectedCode: 'TEST-FEE' }, { selectedShipmentCode: 'TEST-FEE' }]) {
  test(`shipping fee follow-up uses current shipment (${Object.keys(selected)[0]})`, async () => {
    const result = await router.route({ message: 'Phí vận chuyển của đơn hàng là bao nhiêu?', ...selected }, { ...session(), ...selected });
    assert.equal(result.intent, 'FOLLOW_UP_SHIPMENT');
    assert.equal(result.params.attribute, 'shippingFee');
    assert.equal(result.params.trackingCode, 'TEST-FEE');
  });
}

test('pricing a new shipment is still a quote', async () => {
  const result = await router.route({ message: 'Dự toán phí vận chuyển đơn mới 3kg từ TP.HCM đi Hà Nội' }, session('TEST-FEE'));
  assert.equal(result.intent, 'CALCULATE_PRICING');
});

test('shipping fee is read from recorded metadata, including zero, without a fabricated default', () => {
  assert.equal(resolveShippingFee({ estimatedFee: 42000 }), 42000);
  assert.equal(resolveShippingFee({ payment: { shippingFee: 35000 } }), 35000);
  assert.equal(resolveShippingFee({ estimatedFee: 0 }, { shippingFee: 35000 }), 0);
  assert.equal(resolveShippingFee({ shippingFee: 'bad' }, { pricing: { totalFee: '25000' } }), 25000);
  assert.equal(resolveShippingFee({ codAmount: 450000 }), undefined);
});

for (const shippingFee of [0, 42000, undefined]) {
  test(`fee follow-up context includes recorded fee (${shippingFee}) and preserves verification`, async () => {
    const result = await orchestrator({ trackShipment: async () => ({ found: true, trackingNumber: 'TEST-FEE', status: 'CREATED', statusText: 'Mới tạo', codAmount: 450000, shippingFee, timeline: [] }) }).execute(
      { message: 'Phí vận chuyển của đơn hàng là bao nhiêu?' }, session('TEST-FEE'), intent('FOLLOW_UP_SHIPMENT', { attribute: 'shippingFee' }),
    );
    assert.match(result.toolAugmentedContext, shippingFee === undefined ? /Chưa có dữ liệu cước/ : new RegExp(`${shippingFee.toLocaleString('vi-VN')} VNĐ`));
    const blocked = await orchestrator({ trackShipment: async () => ({ found: true, trackingNumber: 'TEST-FEE', status: 'REQUIRES_RECEIVER_PHONE', statusText: '', timeline: [], shippingFee }) }).execute(
      { message: 'Phí vận chuyển của đơn hàng là bao nhiêu?' }, session('TEST-FEE'), intent('FOLLOW_UP_SHIPMENT'),
    );
    assert.match(blocked.toolAugmentedContext, /YÊU CẦU XÁC THỰC/);
  });
}

test('real shipment API fee reaches the tracking tool only after verification', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: any) => {
    if (String(url).includes('/shipments/')) return Response.json({ code: 'TEST-FEE', metadata: { receiver: { phone: '0912345678' }, payment: { shippingFee: 39000 } } });
    if (String(url).endsWith('/current')) return Response.json({ currentStatusCode: 'CREATED', viewPayload: {} });
    return Response.json([]);
  });
  const tools = new LogisticsToolsService();
  const verified = await tools.trackShipment('TEST-FEE', true, '0912345678');
  assert.equal(verified.shippingFee, 39000);
  const unverified = await tools.trackShipment('TEST-FEE', true);
  assert.equal(unverified.status, 'REQUIRES_RECEIVER_PHONE');
  assert.equal(unverified.shippingFee, undefined);
});

test('create/open complaint is not mistaken for listing tickets', async () => {
  for (const message of ['Tạo phiếu khiếu nại', 'Mở form khiếu nại', 'Lập phiếu khiếu nại']) {
    const routed = await router.route({ message }, session('TEST-CLAIM'));
    assert.equal(routed.intent, 'TRACK_CLAIM');
    assert.notEqual(routed.params.isQueryUserTickets, true);
    const result = await orchestrator({ trackShipment: async () => ({ found: true, trackingNumber: 'TEST-CLAIM', status: 'DELIVERED', statusText: '', timeline: [] }) }).execute({ message }, session('TEST-CLAIM'), routed);
    assert.equal(result.claimFormRequested, true);
    assert.equal(result.claimFormData?.trackingCode, 'TEST-CLAIM');
  }
});

test('complaint opening without shipment asks for a code, with no demo shipment', async () => {
  const result = await orchestrator().execute({ message: 'Mở form khiếu nại', action: 'OPEN_CLAIM_FORM' }, session(), intent('TRACK_CLAIM'));
  assert.equal(result.claimFormRequested, undefined);
  assert.match(result.toolAugmentedContext, /hỏi khách mã vận đơn/);
});

test('ticket creation fails truthfully when backend rejects or is unavailable', async (t) => {
  for (const response of [() => Promise.resolve(Response.json({ error: 'DB unavailable' }, { status: 503 })), () => Promise.reject(new Error('offline'))]) {
    const mock = t.mock.method(globalThis, 'fetch', response);
    const result = await new LogisticsToolsService().createClaimTicket({ shipmentCode: 'TEST-CLAIM', description: 'Hàng vỡ', assignedHubCode: 'HUB-TEST', assignedHubName: 'Hub test' });
    assert.equal(result.success, false);
    assert.equal('ticketCode' in result, false);
    mock.mock.restore();
  }
});

test('saved complaint returns the actual persisted ticket for OPS', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: any, options: any) => {
    const body = JSON.parse(options.body);
    assert.equal(body.source, 'AI_CHATBOT');
    assert.equal(body.shipmentCode, 'TEST-CLAIM');
    return Response.json({ ...body, ticketCode: 'TCK-REAL-001', status: 'NEW' });
  });
  const result = await new LogisticsToolsService().createClaimTicket({ shipmentCode: 'TEST-CLAIM', description: 'Hàng vỡ', assignedHubCode: 'HUB-TEST', assignedHubName: 'Hub test' });
  assert.equal(result.success, true);
  if (result.success) assert.equal(result.ticketCode, 'TCK-REAL-001');
});

test('failed ticket submission does not claim successful OPS handoff', async () => {
  const result = await orchestrator({
    trackShipment: async () => ({ found: true, trackingNumber: 'TEST-CLAIM', status: 'DELIVERED', statusText: '', timeline: [] }),
    createClaimTicket: async () => ({ success: false as const, message: 'Chưa lưu được phiếu.' }),
  }).execute({ message: 'Gửi khiếu nại', action: 'SUBMIT_CLAIM_TICKET', claimData: { shipmentCode: 'TEST-CLAIM', description: 'Hàng vỡ' } }, session(), intent('TRACK_CLAIM'));
  assert.deepEqual(result.toolsUsed, ['createClaimTicket(FAILED)']);
  assert.match(result.toolAugmentedContext, /Chưa chuyển phiếu tới OPS/);
});

test('human handoff persists an AI_HANDOVER ticket', async (t) => {
  const tools = new LogisticsToolsService();
  let saved = false;
  t.mock.method(tools, 'createClaimTicket', async (input: any) => {
    assert.equal(input.category, 'AI_HANDOVER');
    assert.equal(input.shipmentCode, 'TEST-CLAIM');
    saved = true;
    return { success: true, ticketCode: 'TCK-REAL-HANDOFF' };
  });
  const result = await tools.escalateToHumanAgent({ trackingNumber: 'TEST-CLAIM', reason: 'Gặp CSKH' });
  assert.equal(saved, true);
  assert.equal(result.success, true);
});

test('explicit labeled create message opens a new form after a previous lookup', async () => {
  const routed = await router.route({ message: sample }, session('333123456789'));
  assert.equal(routed.intent, 'CREATE_ORDER');
});

test('providing a shipment code after the claim prompt resumes the claim form', async () => {
  const routed = await router.route({ message: '333123456789' }, { ...session(), pendingIntent: 'CLAIM' });
  assert.equal(routed.intent, 'TRACK_CLAIM');
  assert.equal(routed.params.action, 'OPEN_CLAIM_FORM');
});

test('first redelivery request persists a date in NDR', async (t) => {
  let persisted: any;
  t.mock.method(globalThis, 'fetch', async (url: any, options: any) => {
    if (options?.method === 'POST' && String(url).endsWith('/ndr')) {
      persisted = JSON.parse(options.body);
      return Response.json({ id: 'ndr-new', ...persisted });
    }
    return Response.json([]);
  });
  const result = await new LogisticsToolsService().scheduleRedelivery({ trackingNumber: 'TEST-REDELIVERY', preferredTime: 'Ngày mai lúc 09:00' });
  assert.equal(result.apiSynced, true);
  assert.equal(persisted.status, 'RESCHEDULED');
  assert.ok(Number.isFinite(Date.parse(persisted.rescheduleAt)));
});

test('offline chat answer includes the shipping fee rather than a general tracking summary', async () => {
  for (const shippingFee of [0, 42000, undefined]) {
    const result = await orchestrator({ trackShipment: async () => ({ found: true, trackingNumber: 'TEST-FEE', status: 'CREATED', statusText: 'Mới tạo', codAmount: 450000, shippingFee, timeline: [] }) }).execute(
      { message: 'Phí vận chuyển của đơn hàng là bao nhiêu?' }, session('TEST-FEE'), intent('FOLLOW_UP_SHIPMENT'),
    );
    const answer = new ResponseFormatterService().generateOfflineDemoAnswer('Phí vận chuyển của đơn hàng là bao nhiêu?', `=== DỮ LIỆU THỜI GIAN THỰC TỪ HỆ THỐNG LOGISTICS ===\n${result.toolAugmentedContext}`, []);
    assert.ok(shippingFee === undefined ? answer.includes('chưa có dữ liệu cước') : answer.includes(`${shippingFee.toLocaleString('vi-VN')} VNĐ`));
    assert.ok(!answer.includes('450.000'));
  }
});

test('natural route create message extracts wards, districts and resolves matching ward hubs', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Offline'); });
  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);
  const result = await handler.execute(
    { message: 'Tạo đơn gửi 1 đôi giày từ 300 Hà Huy Giáp, Phường An Phú Đông, Quận 12, TP.HCM đi 25 Cầu Giấy, Phường Dịch Vọng, Quận Cầu Giấy, Hà Nội' },
    session(),
    intent('CREATE_ORDER'),
  );
  assert.equal(result.orderFormRequested, true);
  assert.equal(result.orderFormData?.senderAddress, '300 Hà Huy Giáp');
  assert.equal(result.orderFormData?.senderWard, 'Phường An Phú Đông');
  assert.equal(result.orderFormData?.senderHubCode, '07912W001');
  assert.equal(result.orderFormData?.receiverAddress, '25 Cầu Giấy');
  assert.equal(result.orderFormData?.receiverWard, 'Phường Dịch Vọng');
  assert.equal(result.orderFormData?.receiverHubCode, '00103W001');

  const reverse = await handler.execute(
    { message: 'Tạo đơn từ Phường Dịch Vọng đi Phường An Phú Đông' },
    session(),
    intent('CREATE_ORDER'),
  );
  assert.equal(reverse.orderFormRequested, true);
  assert.equal(reverse.orderFormData?.senderHubCode, '00103W001');
  assert.equal(reverse.orderFormData?.receiverHubCode, '07912W001');
});

test('complaint form preview routes by custody phase: pre-pickup -> origin hub, in-transit -> last custody hub, delivered -> destination hub', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Offline'); });
  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);

  t.mock.method(tools, 'trackShipment', async () => ({
    found: true,
    trackingNumber: '333111222333',
    status: 'TASK_ASSIGNED',
    statusText: 'Chờ lấy hàng',
    currentTaskType: 'PICKUP',
    originHubCode: '07912W001',
    originHubName: 'Bưu cục Phường An Phú Đông - Quận 12',
    currentHubCode: '07912W001',
    destinationHubCode: '00103W001',
    destinationHubName: 'Bưu cục Phường Dịch Vọng - Cầu Giấy',
    timeline: [],
  }));
  const prePickupForm = await handler.execute(
    { message: 'Mở form khiếu nại', action: 'OPEN_CLAIM_FORM' },
    session('333111222333'),
    intent('TRACK_CLAIM'),
  );
  assert.equal(prePickupForm.claimFormData?.assignedHubCode, '07912W001');

  t.mock.method(tools, 'trackShipment', async () => ({
    found: true,
    trackingNumber: '333111222333',
    status: 'IN_TRANSIT',
    statusText: 'Đang trung chuyển',
    originHubCode: '07912W001',
    currentHubCode: '003079B001',
    currentHubName: 'Bưu cục Hồ Chí Minh',
    destinationHubCode: '00103W001',
    destinationHubName: 'Bưu cục Phường Dịch Vọng - Cầu Giấy',
    timeline: [],
  }));
  const transitForm = await handler.execute(
    { message: 'Mở form khiếu nại', action: 'OPEN_CLAIM_FORM' },
    session('333111222333'),
    intent('TRACK_CLAIM'),
  );
  assert.equal(transitForm.claimFormData?.assignedHubCode, '003079B001');

  t.mock.method(tools, 'trackShipment', async () => ({
    found: true,
    trackingNumber: '333111222333',
    status: 'DELIVERED',
    statusText: 'Đã giao',
    originHubCode: '07912W001',
    currentHubCode: '00103W001',
    destinationHubCode: '00103W001',
    destinationHubName: 'Bưu cục Phường Dịch Vọng - Cầu Giấy',
    timeline: [],
  }));
  const deliveredForm = await handler.execute(
    { message: 'Mở form khiếu nại', action: 'OPEN_CLAIM_FORM' },
    session('333111222333'),
    intent('TRACK_CLAIM'),
  );
  assert.equal(deliveredForm.claimFormData?.assignedHubCode, '00103W001');
});

test('listUserTickets supports phone-only lookup for chatbot complaint tracking', async (t) => {
  let requestedUrl = '';
  t.mock.method(globalThis, 'fetch', async (url: any) => {
    requestedUrl = String(url);
    return Response.json([{ ticketCode: 'TCK-202609-008', customerPhone: '0869500573' }]);
  });
  const items = await new LogisticsToolsService().listUserTickets('0869500573');
  assert.equal(items.length, 1);
  assert.match(requestedUrl, /customerPhone=0869500573/);
});

test('complaint lookup never falls through to claimIntakeRouter when unauthenticated or empty, and ignores unrelated selectedShipmentCode', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Offline'); });
  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);

  const unauthRes = await handler.execute(
    { message: 'kiểm tra phiếu khiếu nại của tôi' },
    session(),
    intent('TRACK_CLAIM'),
  );
  assert.equal(unauthRes.toolsUsed.some((u) => u.includes('claimIntakeRouter')), false);
  assert.match(unauthRes.toolAugmentedContext, /YÊU CẦU ĐĂNG NHẬP/i);

  let listedArgs: any[] = [];
  t.mock.method(tools, 'listUserTickets', async (...args: any[]) => {
    listedArgs = args;
    return [];
  });
  const emptyRes = await handler.execute(
    {
      message: 'kiểm tra phiếu khiếu nại của tôi',
      userPhone: '0909000001',
      selectedShipmentCode: '333558357018',
    },
    session('333558357018'),
    intent('TRACK_CLAIM'),
  );
  assert.equal(listedArgs[0], '0909000001');
  assert.equal(listedArgs[1], undefined);
  assert.deepEqual(emptyRes.toolsUsed, ['listUserTickets(0 tickets found)']);
  assert.match(emptyRes.toolAugmentedContext, /KHÔNG TÌM THẤY PHIẾU KHIẾU NẠI/i);
});
