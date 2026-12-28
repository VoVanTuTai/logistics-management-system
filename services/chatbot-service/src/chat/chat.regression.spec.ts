import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ResponseFormatterService } from './formatting/response-formatter.service';
import { SupervisorAgent } from './agents/supervisor.agent';
import { HmasGraphOrchestrator } from './agents/hmas-graph.orchestrator';
import { KnowledgeAgent } from './agents/knowledge.agent';
import { ValidationAgent } from './agents/validation.agent';
import { CarrierGuardrailsService } from './guardrails/carrier-guardrails.service';
import { LlmClientService } from './llm/llm-client.service';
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

test('complaint opening without shipment opens blank form with no demo shipment', async () => {
  const result = await orchestrator().execute({ message: 'Mở form khiếu nại', action: 'OPEN_CLAIM_FORM' }, session(), intent('TRACK_CLAIM'));
  assert.equal(result.claimFormRequested, true);
  assert.equal(result.claimFormData?.trackingCode, '');
  assert.doesNotMatch(result.toolAugmentedContext, /09412832109/);
  assert.match(result.toolAugmentedContext, /biểu mẫu khiếu nại/i);
});

test('standalone and natural complaint phrases open claim form while policy/list queries do not', async () => {
  for (const message of ['khiếu nại', 'tôi muốn khiếu nại', 'tạo khiếu nại', 'khiếu nại đơn 333123456789']) {
    const routed = await router.route({ message }, session());
    assert.equal(routed.intent, 'TRACK_CLAIM', `expected TRACK_CLAIM for "${message}"`);
    const result = await orchestrator({
      trackShipment: async (code) => ({ found: true, trackingNumber: code, status: 'DELIVERED', statusText: 'Đã giao', timeline: [] }),
    }).execute({ message }, session(), routed);
    assert.equal(result.claimFormRequested, true, `expected claimFormRequested=true for "${message}"`);
  }

  const policyRoute = await router.route({ message: 'Chính sách bồi thường khiếu nại mất bao lâu?' }, session());
  assert.equal(policyRoute.intent, 'KNOWLEDGE_RAG');

  const listRoute = await router.route({ message: 'kiểm tra phiếu khiếu nại của tôi' }, session());
  assert.equal(listRoute.intent, 'TRACK_CLAIM');
  assert.equal(listRoute.params.isQueryUserTickets, true);
});

test('redelivery requires explicit customer confirmation before mutating schedule', async () => {
  let scheduledCalls: any[] = [];
  const handler = orchestrator({
    trackShipment: async (code) => ({
      found: true,
      trackingNumber: code,
      status: 'OUT_FOR_DELIVERY',
      statusText: 'Bưu tá đang trên đường giao hàng',
      itemName: 'Áo khoác gió',
      receiverName: 'Anh Nam',
      receiverPhone: '0909000001',
      receiverAddress: '123 Lê Lợi, Quận 1, TP.HCM',
      timeline: [],
    }),
    scheduleRedelivery: async (input) => {
      scheduledCalls.push(input);
      return {
        success: true,
        trackingNumber: input.trackingNumber,
        scheduledTime: input.preferredTime,
        apiSynced: true,
        carrierSop: { shipperInstruction: 'Mang về kho', opsInstruction: 'Quét tồn', feePolicy: 'Miễn phí' },
        message: 'OK',
      };
    },
  });

  const s = session();
  // Step 1: Request redelivery -> returns confirmation card without executing scheduleRedelivery
  const routed1 = await router.route({ message: 'Hẹn giao lại đơn 333123456789 vào sáng mai' }, s);
  assert.equal(routed1.intent, 'SCHEDULE_REDELIVERY');
  const step1 = await handler.execute({ message: 'Hẹn giao lại đơn 333123456789 vào sáng mai' }, s, routed1);
  assert.equal(scheduledCalls.length, 0);
  assert.equal(step1.redeliveryConfirmation?.trackingCode, '333123456789');
  assert.equal(step1.redeliveryConfirmation?.preferredTime, 'Sáng mai (08:30 - 11:30)');
  assert.equal(step1.sessionPatch?.pendingIntent, 'REDELIVERY');
  assert.ok(step1.actionChips?.some((c) => c.label === 'Xác nhận hẹn giao lại'));
  Object.assign(s, step1.sessionPatch);

  // Step 2a: Cancel does not call scheduleRedelivery
  const routedCancel = await router.route({ message: 'Hủy yêu cầu hẹn giao lại', action: 'CANCEL_REDELIVERY' }, s);
  const cancelRes = await handler.execute({ message: 'Hủy yêu cầu hẹn giao lại', action: 'CANCEL_REDELIVERY' }, s, routedCancel);
  assert.equal(scheduledCalls.length, 0);
  assert.equal(cancelRes.redeliveryConfirmation, undefined);
  assert.equal(cancelRes.sessionPatch?.pendingIntent, undefined);

  // Step 2b: Re-request and confirm -> executes scheduleRedelivery
  Object.assign(s, step1.sessionPatch);
  const routedConfirm = await router.route({ message: 'Xác nhận' }, s);
  assert.equal(routedConfirm.intent, 'SCHEDULE_REDELIVERY');
  assert.equal(routedConfirm.params.confirmed, true);
  const confirmRes = await handler.execute({ message: 'Xác nhận' }, s, routedConfirm);
  assert.equal(scheduledCalls.length, 1);
  assert.equal(scheduledCalls[0].trackingNumber, '333123456789');
  assert.equal(scheduledCalls[0].preferredTime, 'Sáng mai (08:30 - 11:30)');
  assert.equal(confirmRes.redeliveryConfirmation, undefined);
  assert.equal(confirmRes.sessionPatch?.pendingIntent, undefined);
});

test('logged-in user with UUID userId and phone finds shipments by accountPhone and never gets asked to log in again', async (t) => {
  const seenUrls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: any) => {
    const rawUrl = String(url);
    seenUrls.push(rawUrl);
    if (rawUrl.includes('/shipments/received') && rawUrl.includes('phone=0909000001')) {
      return Response.json([
        {
          code: '333888999000',
          currentStatus: 'OUT_FOR_DELIVERY',
          createdAt: new Date().toISOString(),
          metadata: {
            sender: { name: 'Shop A', phone: '0901112222' },
            receiver: { name: 'Khách Hà Nội', phone: '0909000001', province: 'Hà Nội' },
            package: { itemName: 'Đơn nhận kiểm thử' },
          },
        },
      ]);
    }
    if (rawUrl.includes('/shipments/333888999000')) {
      return Response.json({
        code: '333888999000',
        currentStatus: 'OUT_FOR_DELIVERY',
        createdByUserId: '0901112222',
        receiverPhone: '0909000001',
        metadata: {
          sender: { name: 'Shop A', phone: '0901112222' },
          receiver: { name: 'Khách Hà Nội', phone: '0909000001', province: 'Hà Nội' },
          package: { itemName: 'Đơn nhận kiểm thử' },
        },
      });
    }
    return Response.json([]);
  });

  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);

  const listRes = await handler.execute(
    {
      message: 'Kiểm tra các đơn hàng của tôi',
      userId: 'usr-uuid-001',
      userPhone: '0909000001',
      userName: 'Khách Hà Nội',
      senderRole: 'CUSTOMER',
    },
    session(),
    intent('LIST_USER_SHIPMENTS'),
  );
  assert.ok(seenUrls.some((u) => u.includes('/shipments/received') && u.includes('phone=0909000001')));
  assert.equal(listRes.shipmentCards?.length, 1);
  assert.equal(listRes.shipmentCards?.[0].code, '333888999000');

  // When logged-in user has 0 orders, never suggest logging in again
  const emptyHandler = orchestrator({
    getUserShipments: async () => ({ found: false, isUserSpecific: true, total: 0, items: [] }),
  });
  const emptyList = await emptyHandler.execute(
    {
      message: 'Kiểm tra các đơn hàng của tôi',
      userId: 'usr-uuid-empty',
      userPhone: '0909000099',
      userName: 'Khách Mới',
      senderRole: 'CUSTOMER',
    },
    session(),
    intent('LIST_USER_SHIPMENTS'),
  );
  assert.match(emptyList.toolAugmentedContext, /KHÔNG.*đăng nhập lại/i);
  assert.equal(emptyList.actionChips?.some((c) => /đăng nhập/i.test(c.label)), false);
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

test('unlabeled natural delivery message routes to CREATE_ORDER while pricing question stays CALCULATE_PRICING', async () => {
  const routedOrder = await router.route(
    {
      message:
        'Gửi 2kg quần áo cho anh Minh 18 Cầu Giấy, P. Dịch Vọng, Q. Cầu Giấy, Hà Nội sđt 0912345678 thu hộ 1tr2 freeship hàng dễ vỡ',
    },
    session(),
  );
  assert.equal(routedOrder.intent, 'CREATE_ORDER');
  assert.equal(routedOrder.params.stepAction, 'OPEN_FORM');

  const resOrder = await orchestrator().execute(
    {
      message:
        'Gửi 2kg quần áo cho anh Minh 18 Cầu Giấy, P. Dịch Vọng, Q. Cầu Giấy, Hà Nội sđt 0912345678 thu hộ 1tr2 freeship hàng dễ vỡ',
    },
    session(),
    routedOrder,
  );
  assert.equal(resOrder.orderFormRequested, true);

  const routedPrice = await router.route(
    { message: 'Gửi 2kg ra Hà Nội bao nhiêu tiền?' },
    session(),
  );
  assert.equal(routedPrice.intent, 'CALCULATE_PRICING');
});

test('extracts messy shorthand addresses, urban city hints, 63 provinces, weight-before-item, 1tr2 COD, payer and notes', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Offline');
  });
  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);

  const messy = await handler.execute(
    {
      message:
        'Gửi 2kg quần áo từ 300 Bạch Đằng, P.13, Q. Bình Thạnh, Sài Gòn 0901112222 đến 18 Cầu Giấy, P. Dịch Vọng, Q. Cầu Giấy cho anh Minh 0912345678 thu hộ 1tr2 freeship hàng dễ vỡ',
    },
    session(),
    intent('CREATE_ORDER'),
  );
  assert.equal(messy.orderFormRequested, true);
  assert.equal(messy.orderFormData?.senderCity, 'TP. Hồ Chí Minh');
  assert.equal(messy.orderFormData?.senderWard, 'Phường 13');
  assert.equal(messy.orderFormData?.senderDistrict, 'Quận Bình Thạnh');
  assert.equal(messy.orderFormData?.senderPhone, '0901112222');
  assert.equal(messy.orderFormData?.receiverCity, 'Hà Nội');
  assert.equal(messy.orderFormData?.receiverWard, 'Phường Dịch Vọng');
  assert.equal(messy.orderFormData?.receiverDistrict, 'Quận Cầu Giấy');
  assert.equal(messy.orderFormData?.receiverPhone, '0912345678');
  assert.equal(messy.orderFormData?.weightKg, 2);
  assert.match(messy.orderFormData?.itemName || '', /quần áo/i);
  assert.equal(messy.orderFormData?.codAmount, 1200000);
  assert.equal(messy.orderFormData?.payer, 'SENDER');
  assert.match(messy.orderFormData?.notes || '', /dễ vỡ/i);

  const nonTop3 = await handler.execute(
    {
      message:
        'Giao 5kg sách vở từ số 10 Đại lộ Bình Dương, Thủ Dầu Một, Bình Dương 0909888777 ra Huế 45 Lê Lợi cho chị Lan 0987654321',
    },
    session(),
    intent('CREATE_ORDER'),
  );
  assert.equal(nonTop3.orderFormRequested, true);
  assert.equal(nonTop3.orderFormData?.senderCity, 'Bình Dương');
  assert.equal(nonTop3.orderFormData?.senderAddress, 'số 10 Đại lộ Bình Dương');
  assert.equal(nonTop3.orderFormData?.receiverCity, 'Thừa Thiên Huế');
  assert.equal(nonTop3.orderFormData?.receiverAddress, '45 Lê Lợi');
  assert.equal(nonTop3.orderFormData?.senderPhone, '0909888777');
  assert.equal(nonTop3.orderFormData?.receiverPhone, '0987654321');
  assert.equal(nonTop3.orderFormData?.weightKg, 5);
  assert.match(nonTop3.orderFormData?.itemName || '', /sách/i);
});

test('multi-turn CREATE_ORDER merges session.pendingOrderData across follow-up messages', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Offline');
  });
  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);
  const s = session();

  const turn1 = await handler.execute(
    { message: 'Gửi cho chị Hoa 0988777666 ở Hải Phòng 3kg mỹ phẩm' },
    s,
    intent('CREATE_ORDER'),
  );
  assert.equal(turn1.orderFormRequested, true);
  assert.equal(turn1.orderFormData?.receiverPhone, '0988777666');
  assert.equal(turn1.orderFormData?.receiverCity, 'Hải Phòng');
  assert.equal(turn1.orderFormData?.receiverAddress, '');
  assert.match(turn1.orderFormData?.itemName || '', /mỹ phẩm/i);
  assert.equal(turn1.orderFormData?.weightKg, 3);
  assert.equal(turn1.sessionPatch?.pendingIntent, 'CREATE_ORDER');
  assert.ok(turn1.sessionPatch?.pendingOrderData);
  Object.assign(s, turn1.sessionPatch);

  const routedTurn2 = await router.route(
    { message: 'địa chỉ 22 Lạch Tray, COD 500k, người gửi trả ship' },
    s,
  );
  assert.equal(routedTurn2.intent, 'CREATE_ORDER');

  const turn2 = await handler.execute(
    { message: 'địa chỉ 22 Lạch Tray, COD 500k, người gửi trả ship' },
    s,
    routedTurn2,
  );
  assert.equal(turn2.orderFormRequested, true);
  assert.notEqual(turn2.orderFormData?.senderName, 'trả ship');
  assert.equal(turn2.orderFormData?.receiverPhone, '0988777666');
  assert.equal(turn2.orderFormData?.receiverCity, 'Hải Phòng');
  assert.match(turn2.orderFormData?.itemName || '', /mỹ phẩm/i);
  assert.equal(turn2.orderFormData?.weightKg, 3);
  assert.equal(turn2.orderFormData?.codAmount, 500000);
  assert.equal(turn2.orderFormData?.payer, 'SENDER');
  assert.match(turn2.orderFormData?.receiverAddress || '', /22 Lạch Tray/i);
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

test('logged-in customer can track an order they created even when sender/receiver phones differ, while non-owners still require receiverPhone', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: any) => {
    const rawUrl = String(url);
    if (rawUrl.includes('/shipments/333500436704')) {
      return Response.json({
        code: '333500436704',
        currentStatus: 'TASK_ASSIGNED',
        createdByUserId: '0773586656',
        receiverPhone: '0912345678',
        metadata: {
          sender: { name: 'Nguyễn Văn A', phone: '0909123456', ward: 'Phường An Phú Đông' },
          receiver: { name: 'Trần Thị B', phone: '0912345678', province: 'Hà Nội' },
          originHubCode: '07912W001',
          destinationHubCode: '00103W001',
        },
      });
    }
    if (rawUrl.includes('/masterdata') || rawUrl.includes(':3001')) {
      return Response.json([]);
    }
    return new Response('Not found', { status: 404 });
  });

  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);

  // Logged-in creator tracking their own order without repeating receiverPhone
  const ownerTrack = await handler.execute(
    {
      message: 'Tra cứu hành trình đơn 333500436704',
      userId: '0773586656',
      userPhone: '0773586656',
      senderRole: 'CUSTOMER',
    },
    session(),
    intent('TRACK_SHIPMENT', { trackingCode: '333500436704' }),
  );
  assert.equal(ownerTrack.shipmentCards?.length, 1);
  assert.equal(ownerTrack.shipmentCards?.[0].code, '333500436704');
  assert.doesNotMatch(ownerTrack.toolAugmentedContext, /YÊU CẦU BẮT BUỘC CUNG CẤP SỐ ĐIỆN THOẠI NGƯỜI NHẬN/);

  // Another logged-in user who is neither creator nor sender/receiver still triggers receiverPhone gate
  const strangerTrack = await handler.execute(
    {
      message: 'Tra cứu hành trình đơn 333500436704',
      userId: '0999888777',
      userPhone: '0999888777',
      senderRole: 'CUSTOMER',
    },
    session(),
    intent('TRACK_SHIPMENT', { trackingCode: '333500436704' }),
  );
  assert.equal(strangerTrack.shipmentCards?.length, 0);
  assert.match(strangerTrack.toolAugmentedContext, /YÊU CẦU BẮT BUỘC CUNG CẤP SỐ ĐIỆN THOẠI NGƯỜI NHẬN/);
});

test('redelivery calendar form enforces 5-day holding policy and calls API only after in-form confirmation', async () => {
  const scheduledCalls: any[] = [];
  const handler = orchestrator({
    trackShipment: async (code) => ({
      found: true,
      trackingNumber: code,
      status: 'OUT_FOR_DELIVERY',
      statusText: 'Bưu tá đang trên đường giao hàng',
      itemName: 'Tai nghe Bluetooth',
      receiverName: 'Anh Tài',
      receiverPhone: '0909000001',
      receiverAddress: '45 Lê Duẩn, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
      timeline: [],
    }),
    scheduleRedelivery: async (input) => {
      scheduledCalls.push(input);
      return {
        success: true,
        trackingNumber: input.trackingNumber,
        scheduledTime: input.preferredTime,
        apiSynced: true,
        carrierSop: { shipperInstruction: 'Mang về kho', opsInstruction: 'Quét tồn', feePolicy: 'Miễn phí' },
        message: 'OK',
      };
    },
  });

  const s = session();

  // 1. Customer asks to reschedule without picking a date -> returns 5-day policy calendar form, NO API call
  const r1 = await router.route({ message: 'Tôi muốn hẹn giao lại đơn 333732877053' }, s);
  const res1 = await handler.execute({ message: 'Tôi muốn hẹn giao lại đơn 333732877053' }, s, r1);
  assert.equal(scheduledCalls.length, 0);
  assert.equal(res1.redeliveryConfirmation?.trackingCode, '333732877053');
  assert.equal(res1.redeliveryConfirmation?.maxHoldDays, 5);
  assert.ok(res1.redeliveryConfirmation?.minDate);
  assert.ok(res1.redeliveryConfirmation?.maxDate);
  assert.ok((res1.redeliveryConfirmation?.allowedDates?.length || 0) >= 5);
  assert.match(res1.redeliveryConfirmation?.holdPolicyText || '', /05 ngày/);
  assert.match(res1.toolAugmentedContext, /MỞ FORM CHỌN LỊCH & XÁC NHẬN HẸN GIAO LẠI/);
  Object.assign(s, res1.sessionPatch);

  // 2. Trying to confirm with a date outside the 5-day holding policy is BLOCKED (still 0 API calls)
  const outOfRangeDto = {
    message: 'Xác nhận hẹn giao lại đơn 333732877053 vào 01/01/2099',
    action: 'CONFIRM_REDELIVERY' as const,
    redeliveryData: {
      trackingCode: '333732877053',
      selectedDate: '2099-01-01',
      timeSlot: 'Sáng (08:30 - 11:30)',
      preferredTime: 'Sáng (08:30 - 11:30) - Ngày 01/01/2099',
    },
  };
  const rBad = await router.route(outOfRangeDto, s);
  const resBad = await handler.execute(outOfRangeDto, s, rBad);
  assert.equal(scheduledCalls.length, 0);
  assert.ok(resBad.redeliveryConfirmation);
  assert.match(resBad.toolAugmentedContext, /CẢNH BÁO VƯỢT CHÍNH SÁCH LƯU KHO/);

  // 3. Selecting a valid date inside allowedDates and confirming inside the form calls scheduleRedelivery API
  const pickedDate = res1.redeliveryConfirmation!.allowedDates![1].isoDate;
  const confirmDto = {
    message: `Xác nhận hẹn giao lại đơn 333732877053 vào Chiều (13:30 - 17:30) - Ngày ${pickedDate}`,
    action: 'CONFIRM_REDELIVERY' as const,
    redeliveryData: {
      trackingCode: '333732877053',
      selectedDate: pickedDate,
      timeSlot: 'Chiều (13:30 - 17:30)',
      preferredTime: `Chiều (13:30 - 17:30) - Ngày ${pickedDate}`,
    },
  };
  const rOk = await router.route(confirmDto, s);
  const resOk = await handler.execute(confirmDto, s, rOk);
  assert.equal(scheduledCalls.length, 1);
  assert.equal(scheduledCalls[0].trackingNumber, '333732877053');
  assert.equal(scheduledCalls[0].scheduledDate, pickedDate);
  assert.equal(scheduledCalls[0].timeSlot, 'Chiều (13:30 - 17:30)');
  assert.equal(resOk.redeliveryConfirmation, undefined);
});

test('CREATE_ORDER with payer=SENDER requires VietQR payment before creating shipment and persists PAID status after confirmation', async (t) => {
  const createdPayloads: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: any, options: any) => {
    const u = String(url);
    if (u.includes('/cod/bank-info')) {
      return Response.json({
        bankName: 'MBBank',
        accountNumber: '0869500573',
        accountName: 'VO VAN TU TAI',
        bin: '970422',
      });
    }
    if (options?.method === 'POST' && u.endsWith('/shipments')) {
      const payload = JSON.parse(options.body);
      createdPayloads.push(payload);
      return Response.json({ code: payload.code, metadata: payload.metadata });
    }
    return Response.json([]);
  });

  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);
  const router = new IntentRouterService({ hasAnyLlmKey: () => false } as any);
  const formatter = new ResponseFormatterService();
  const s = session();

  const orderData = {
    senderName: 'Nguyễn Văn A',
    senderPhone: '0909123456',
    senderCity: 'TP. Hồ Chí Minh',
    senderWard: 'Phường An Phú Đông',
    senderAddress: '300 Hà Huy Giáp',
    receiverName: 'Trần Thị B',
    receiverPhone: '0912345678',
    receiverCity: 'Hà Nội',
    receiverWard: 'Phường Dịch Vọng',
    receiverAddress: '25 Tràng Tiền',
    itemName: 'Áo khoác gió',
    weightKg: 2,
    lengthCm: 20,
    widthCm: 15,
    heightCm: 10,
    codAmount: 350000,
    payer: 'SENDER' as const,
  };

  // 1. Submit form -> returns preview card with payer=SENDER, NO shipment created
  const rSubmit = await router.route({ message: 'Tạo đơn', action: 'SUBMIT_ORDER_FORM', orderData }, s);
  const resSubmit = await handler.execute({ message: 'Tạo đơn', action: 'SUBMIT_ORDER_FORM', orderData }, s, rSubmit);
  assert.equal(createdPayloads.length, 0);
  assert.equal(resSubmit.orderConfirmation?.payer, 'SENDER');
  assert.equal(resSubmit.orderPaymentQr, undefined);
  assert.ok(resSubmit.actionChips?.some((c) => c.label.includes('QR')));
  Object.assign(s, resSubmit.sessionPatch);

  // 2. CONFIRM_ORDER with payer=SENDER MUST NOT create shipment — returns VietQR payment card instead
  const rConfirm = await router.route({ message: 'Xác nhận và lấy mã QR thanh toán', action: 'CONFIRM_ORDER' }, s);
  const resQr = await handler.execute({ message: 'Xác nhận và lấy mã QR thanh toán', action: 'CONFIRM_ORDER' }, s, rConfirm);
  assert.equal(createdPayloads.length, 0);
  assert.equal(resQr.shipmentCards, undefined);
  assert.ok(resQr.orderPaymentQr);
  assert.equal(resQr.orderPaymentQr?.bankName, 'MBBank');
  assert.equal(resQr.orderPaymentQr?.accountNumber, '0869500573');
  assert.equal(resQr.orderPaymentQr?.amount, resSubmit.orderConfirmation?.shippingFee);
  assert.match(resQr.orderPaymentQr?.transferMemo || '', /^NEXUS CUOC CB/);
  assert.match(resQr.orderPaymentQr?.qrUrl || '', /https:\/\/img\.vietqr\.io\/image\/970422-0869500573-compact2\.png/);
  const qrPrompt = formatter.formatOrderPaymentQrPrompt(resQr.toolAugmentedContext);
  assert.ok(qrPrompt);
  assert.match(qrPrompt!, /chưa được tạo/i);
  assert.ok(qrPrompt!.includes(resQr.orderPaymentQr!.transferMemo));
  Object.assign(s, resQr.sessionPatch);

  // 3. Re-calling CONFIRM_ORDER without payment still MUST NOT create shipment
  const resRepeatConfirm = await handler.execute(
    { message: 'Xác nhận tạo đơn', action: 'CONFIRM_ORDER' },
    s,
    { intent: 'CREATE_ORDER', params: { uiAction: 'CONFIRM_ORDER' }, confidence: 1, source: 'explicit-action' },
  );
  assert.equal(createdPayloads.length, 0);
  assert.ok(resRepeatConfirm.orderPaymentQr);
  Object.assign(s, resRepeatConfirm.sessionPatch);

  // 4. Mismatched paymentRef is rejected and does NOT create shipment
  const resWrongRef = await handler.execute(
    { message: 'Tôi đã thanh toán', action: 'CONFIRM_ORDER_PAYMENT', paymentRef: 'CB_INVALID' },
    s,
    { intent: 'CREATE_ORDER', params: { uiAction: 'CONFIRM_ORDER_PAYMENT' }, confidence: 1, source: 'explicit-action' },
  );
  assert.equal(createdPayloads.length, 0);
  assert.ok(resWrongRef.orderPaymentQr);

  // 5. Confirming payment with matching paymentRef creates shipment with shippingPaymentStatus=PAID
  const activePayment = s.pendingOrderPayment!;
  const rPaid = await router.route(
    { message: 'Tôi đã thanh toán cước, xác nhận tạo đơn', action: 'CONFIRM_ORDER_PAYMENT', paymentRef: activePayment.paymentRef },
    s,
  );
  const resCreated = await handler.execute(
    { message: 'Tôi đã thanh toán cước, xác nhận tạo đơn', action: 'CONFIRM_ORDER_PAYMENT', paymentRef: activePayment.paymentRef },
    s,
    rPaid,
  );
  assert.equal(createdPayloads.length, 1);
  assert.equal(resCreated.orderPaymentQr, undefined);
  assert.ok(resCreated.shipmentCards?.[0]?.code);
  assert.equal(createdPayloads[0].metadata.payer, 'SENDER');
  assert.equal(createdPayloads[0].metadata.shippingPaymentStatus, 'PAID');
  assert.equal(createdPayloads[0].metadata.shippingPaymentMethod, 'VIETQR');
  assert.equal(createdPayloads[0].metadata.shippingPaymentRef, activePayment.transferMemo);
  assert.equal(createdPayloads[0].metadata.payment.shippingPaymentStatus, 'PAID');
  assert.equal(resCreated.sessionPatch.pendingOrderPayment, undefined);
  assert.equal(resCreated.sessionPatch.pendingOrderData, undefined);
  const receipt = formatter.formatCreatedOrderReceipt(resCreated.toolAugmentedContext);
  assert.ok(receipt);
  assert.match(receipt!, /Đã thanh toán qua VietQR/);
});

test('CREATE_ORDER with payer=RECEIVER still creates order directly on CONFIRM_ORDER without QR gate', async (t) => {
  const createdPayloads: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: any, options: any) => {
    if (options?.method === 'POST' && String(url).endsWith('/shipments')) {
      const payload = JSON.parse(options.body);
      createdPayloads.push(payload);
      return Response.json({ code: payload.code, metadata: payload.metadata });
    }
    return Response.json([]);
  });

  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);
  const s = session();

  const preview = await handler.execute(
    {
      message: 'Tạo đơn',
      action: 'SUBMIT_ORDER_FORM',
      orderData: {
        senderName: 'Shop A',
        senderPhone: '0909123456',
        senderCity: 'TP. Hồ Chí Minh',
        senderAddress: '10 Lê Lợi',
        receiverName: 'Khách B',
        receiverPhone: '0912345678',
        receiverCity: 'Hà Nội',
        receiverAddress: '20 Phố Huế',
        itemName: 'Sách',
        weightKg: 1,
        codAmount: 100000,
        payer: 'RECEIVER',
      },
    },
    s,
    intent('CREATE_ORDER'),
  );
  Object.assign(s, preview.sessionPatch);
  assert.equal(createdPayloads.length, 0);

  const created = await handler.execute(
    { message: 'Xác nhận tạo đơn', action: 'CONFIRM_ORDER' },
    s,
    intent('CREATE_ORDER'),
  );
  assert.equal(createdPayloads.length, 1);
  assert.equal(created.orderPaymentQr, undefined);
  assert.ok(created.shipmentCards?.[0]?.code);
  assert.equal(createdPayloads[0].metadata.payer, 'RECEIVER');
  assert.equal(createdPayloads[0].metadata.shippingPaymentStatus, 'PAY_AT_DELIVERY');
});

test('opening claim form after asking about a specific order preserves that order code instead of stale selectedShipmentCode', async () => {
  const handler = orchestrator({
    trackShipment: async (code) => ({
      found: true,
      trackingNumber: code,
      status: 'DELIVERED',
      statusText: 'Đã giao hàng',
      itemName: '2 đôi giày',
      receiverName: 'Trần Thị B',
      receiverPhone: '0912345678',
      timeline: [],
    }),
  });

  const s = session('333305349891');

  // Turn 1: User asks about a different specific order 333535795316 while client still passes stale selectedShipmentCode=333305349891
  const r1 = await router.route(
    {
      message: 'đơn hàng 333535795316 của tôi gặp vấn đề, xử lí thế nào',
      selectedShipmentCode: '333305349891',
    },
    s,
  );
  const res1 = await handler.execute(
    {
      message: 'đơn hàng 333535795316 của tôi gặp vấn đề, xử lí thế nào',
      selectedShipmentCode: '333305349891',
    },
    s,
    r1,
  );
  assert.equal(res1.sessionPatch?.selectedCode, '333535795316');
  assert.equal(res1.sessionPatch?.pendingIntent, 'CLAIM');
  assert.equal(res1.actionChips?.[0]?.query, 'Mở form khiếu nại đơn 333535795316');
  Object.assign(s, res1.sessionPatch);

  // Turn 2a: User confirms via OPEN_CLAIM_FORM action without code in message and stale selectedShipmentCode=333305349891
  const dto2a = {
    message: 'Mở form khiếu nại',
    action: 'OPEN_CLAIM_FORM' as const,
    selectedShipmentCode: '333305349891',
  };
  const r2a = await router.route(dto2a, s);
  const res2a = await handler.execute(dto2a, s, r2a);
  assert.equal(res2a.claimFormRequested, true);
  assert.equal(res2a.claimFormData?.trackingCode, '333535795316');

  // Turn 2b: User confirms with plain text ("Đồng ý") while client still sends stale selectedShipmentCode
  const dto2b = {
    message: 'Đồng ý',
    selectedShipmentCode: '333305349891',
  };
  const r2b = await router.route(dto2b, s);
  assert.equal(r2b.intent, 'TRACK_CLAIM');
  const res2b = await handler.execute(dto2b, s, r2b);
  assert.equal(res2b.claimFormRequested, true);
  assert.equal(res2b.claimFormData?.trackingCode, '333535795316');
});

test('assistant persona identifies as Trợ lý AI and never exposes internal Supervisor/Worker Agent roles', async () => {
  let capturedSystemPrompt = '';
  const fakeLlm = {
    synthesizeAnswer: async (params: { systemPrompt: string }) => {
      capturedSystemPrompt = params.systemPrompt;
      return {
        answer: 'Dạ em chào anh/chị ạ! Em là Trợ lý AI của Nexus Logistics, em có thể hỗ trợ gì cho anh/chị hôm nay ạ?',
        agentModelUsed: 'test-model',
        llmStatusNote: 'Success',
      };
    },
  };
  const supervisor = new SupervisorAgent(router, fakeLlm as any);
  await supervisor.synthesizeNode({
    conversationId: 'conv-greeting-persona',
    dto: { message: 'Xin chào' },
    question: 'Xin chào',
    isGuest: true,
    userDisplayName: 'Quý khách',
    session: session(),
    routedIntent: intent('GREETING'),
    operationContext: '',
    knowledgeContext: '',
    citations: [],
    toolsUsed: [],
    sessionPatch: {},
    draftAnswer: '',
    agentModelUsed: '',
    llmStatusNote: '',
    reflectionCount: 0,
    handoffs: [],
    graphTrace: [],
  } as any);

  assert.match(capturedSystemPrompt, /Bạn là Trợ lý AI Chăm sóc Khách hàng của Nexus Logistics/);
  assert.doesNotMatch(capturedSystemPrompt, /Bạn là Supervisor Agent/i);

  const formatter = new ResponseFormatterService();
  assert.equal(
    formatter.cleanBotFormatting(
      'Dạ em chào anh/chị, em là Supervisor Agent (Điều phối viên & Tổng hợp CSKH cấp cao) của Nexus Logistics ạ.',
    ),
    'Dạ em chào anh/chị, em là Trợ lý AI của Nexus Logistics ạ.',
  );
  assert.equal(
    formatter.cleanBotFormatting(
      'Dạ em chào anh/chị, em là Trợ lý AI (Supervisor Agent) của Nexus Logistics ạ.',
    ),
    'Dạ em chào anh/chị, em là Trợ lý AI của Nexus Logistics ạ.',
  );
});

test('incoming shipments query routes with RECEIVED direction and prioritizes incoming deliveries', async () => {
  const routed = await router.route({ message: 'Tôi có những đơn hàng sắp nhận nào' }, session());
  assert.equal(routed.intent, 'LIST_USER_SHIPMENTS');
  assert.equal(routed.params.direction, 'RECEIVED');

  let capturedDirection: string | undefined;
  const handler = orchestrator({
    getUserShipments: async (_uid, _limit, _phone, direction) => {
      capturedDirection = direction;
      return {
        found: true,
        isUserSpecific: true,
        total: 2,
        items: [
          { code: '333111000001', status: 'OUT_FOR_DELIVERY', statusText: 'Đang giao hàng', itemName: 'Áo sơ mi', receiverCity: 'TP. Hồ Chí Minh', direction: 'RECEIVED' },
          { code: '333111000002', status: 'IN_TRANSIT', statusText: 'Đang trung chuyển', itemName: 'Sách', receiverCity: 'TP. Hồ Chí Minh', direction: 'RECEIVED' },
        ],
      };
    },
  });

  const res = await handler.execute(
    {
      message: 'Tôi có những đơn hàng sắp nhận nào',
      userId: '0909000001',
      userPhone: '0909000001',
      userName: 'Khách Hà Nội',
      senderRole: 'CUSTOMER',
    },
    session(),
    routed,
  );
  assert.equal(capturedDirection, 'RECEIVED');
  assert.equal(res.shipmentCards?.length, 2);
  assert.match(res.toolAugmentedContext, /đơn hàng sắp nhận/);
});

test('LlmClientService prefers Groq Safeguard when VALIDATION_PROVIDER=groq and fails over on HTTP 429 tool routing', async (t) => {
  const prevEnv = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    GROQ_OPERATION_MODEL: process.env.GROQ_OPERATION_MODEL,
    GROQ_KNOWLEDGE_MODEL: process.env.GROQ_KNOWLEDGE_MODEL,
    VALIDATION_PROVIDER: process.env.VALIDATION_PROVIDER,
    VALIDATION_MODEL: process.env.VALIDATION_MODEL,
  };
  process.env.GEMINI_API_KEY = 'test-gemini';
  process.env.GROQ_API_KEY = 'test-groq';
  process.env.GROQ_OPERATION_MODEL = 'openai/gpt-oss-120b';
  process.env.GROQ_KNOWLEDGE_MODEL = 'qwen/qwen3.8-27b';
  process.env.VALIDATION_PROVIDER = 'groq';
  process.env.VALIDATION_MODEL = 'openai/gpt-oss-safeguard-20b';

  const calledModels: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: any, options: any) => {
    const body = options?.body ? JSON.parse(options.body) : {};
    const targetUrl = String(url);
    if (targetUrl.includes('groq.com')) {
      calledModels.push(`groq:${body.model}`);
      if (body.model === 'openai/gpt-oss-safeguard-20b') {
        return Response.json({
          choices: [{ message: { content: '{"approved":true,"issues":[]}' } }],
        });
      }
      if (body.model === 'openai/gpt-oss-120b') {
        return new Response(
          JSON.stringify({ error: { message: 'Rate limit reached. Please try again in 30s.' } }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (body.model === 'qwen/qwen3.8-27b') {
        return Response.json({
          choices: [
            {
              message: {
                tool_calls: [{ function: { name: 'list_user_shipments', arguments: '{"direction":"RECEIVED"}' } }],
              },
            },
          ],
        });
      }
    }
    calledModels.push(`other:${targetUrl}`);
    return Response.json({});
  });

  try {
    const client = new LlmClientService();
    const judge = await client.evaluateValidationJudge({
      draftAnswer: 'Chào anh/chị, em đã hiển thị danh sách đơn hàng.',
      factsContext: 'Đã hiển thị 2 đơn hàng.',
    });
    assert.equal(judge.approved, true);
    assert.match(judge.modelUsed, /openai\/gpt-oss-safeguard-20b/);
    assert.deepEqual(calledModels, ['groq:openai/gpt-oss-safeguard-20b']);

    calledModels.length = 0;
    const routed1 = await client.callToolRouter(
      'Select tool',
      'Tôi có những đơn hàng sắp nhận nào',
      [],
      [{ type: 'function', function: { name: 'list_user_shipments', description: 'list', parameters: { type: 'object', properties: {} } } }],
    );
    assert.equal(routed1?.toolName, 'list_user_shipments');
    assert.equal(routed1?.modelUsed, 'qwen/qwen3.8-27b');
    assert.deepEqual(calledModels, ['groq:openai/gpt-oss-120b', 'groq:qwen/qwen3.8-27b']);

    // Second call skips cooling-down openai/gpt-oss-120b directly
    calledModels.length = 0;
    const routed2 = await client.callToolRouter(
      'Select tool',
      'Tôi có những đơn hàng sắp nhận nào',
      [],
      [{ type: 'function', function: { name: 'list_user_shipments', description: 'list', parameters: { type: 'object', properties: {} } } }],
    );
    assert.equal(routed2?.modelUsed, 'qwen/qwen3.8-27b');
    assert.deepEqual(calledModels, ['groq:qwen/qwen3.8-27b']);
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('HmasGraphOrchestrator isolates toolsUsed, citations, and traces per turn on the same conversationId', async () => {
  const guardrails = new CarrierGuardrailsService();
  let turnIndex = 0;
  const fakeSupervisor = {
    planNode: async () => {
      turnIndex += 1;
      return {
        routedIntent: intent(turnIndex === 1 ? 'LIST_USER_SHIPMENTS' : 'CREATE_ORDER'),
        plan: {
          primaryAgent: 'OPERATION_AGENT' as const,
          handoffToKnowledge: false,
          requiresValidationReflection: false,
          routingReason: `turn-${turnIndex}`,
        },
        handoffs: [`SUPERVISOR_PLAN_T${turnIndex} -> OPERATION_AGENT`],
      };
    },
    synthesizeNode: async () => ({ draftAnswer: 'Fallback', handoffs: [] }),
  };
  const fakeOperation = {
    execute: async (state: any) => ({
      operationContext: state.routedIntent?.intent === 'LIST_USER_SHIPMENTS' ? 'Danh sách đơn' : '[KHỞI TẠO BIỂU MẪU TẠO ĐƠN HÀNG]',
      toolsUsed: [state.routedIntent?.intent === 'LIST_USER_SHIPMENTS' ? 'getUserShipments(User:0909000001)' : 'extractOrderEntities(NLP-Hybrid-Prefill)'],
      citations: state.routedIntent?.intent === 'LIST_USER_SHIPMENTS' ? [{ file: 'turn1.md', title: 'T1', snippet: 't1', score: 0.9 }] : [],
      draftAnswer: `Turn ${state.routedIntent?.intent}`,
      orderFormRequested: state.routedIntent?.intent === 'CREATE_ORDER',
      orderFormData: state.routedIntent?.intent === 'CREATE_ORDER' ? { itemName: 'Sách' } : undefined,
      handoffs: ['OPERATION_AGENT -> VALIDATION_AGENT'],
    }),
  };
  const fakeKnowledge = { execute: async () => ({}) };
  const fakeValidation = {
    execute: async () => ({
      validation: { approved: true, issues: [], modelUsed: 'Fast-Deterministic-Pass' },
    }),
  };

  const graph = new HmasGraphOrchestrator(
    guardrails,
    fakeSupervisor as any,
    fakeOperation as any,
    fakeKnowledge as any,
    fakeValidation as any,
    new ResponseFormatterService(),
  );

  const convId = 'conv-turn-isolation-test';
  const r1 = await graph.run({ conversationId: convId, message: 'Đơn của tôi' }, convId, session());
  assert.deepEqual(r1.response.toolsUsed, ['getUserShipments(User:0909000001)']);
  assert.equal(r1.response.citations.length, 1);

  const r2 = await graph.run({ conversationId: convId, message: 'Tạo đơn gửi sách' }, convId, session());
  assert.deepEqual(r2.response.toolsUsed, ['extractOrderEntities(NLP-Hybrid-Prefill)']);
  assert.equal(r2.response.citations.length, 0);
  assert.equal(r2.response.orderFormRequested, true);
});

test('ValidationAgent skips Tier 2 judge for LIST_USER_SHIPMENTS and passes userDisplayName for authenticated turns', async () => {
  let judgeCalls = 0;
  let capturedFacts = '';
  const agent = new ValidationAgent(
    new CarrierGuardrailsService(),
    {
      hasAnyLlmKey: () => true,
      evaluateValidationJudge: async (params: { factsContext: string }) => {
        judgeCalls += 1;
        capturedFacts = params.factsContext;
        return { approved: true, issues: [], modelUsed: 'MockJudge' };
      },
    } as any,
  );

  const listRes = await agent.execute({
    conversationId: 'conv-list',
    dto: { message: 'Đơn sắp nhận' },
    question: 'Đơn sắp nhận',
    isGuest: false,
    userDisplayName: 'Nguyễn Văn Khách',
    session: session(),
    routedIntent: intent('LIST_USER_SHIPMENTS'),
    operationContext: '[DANH SÁCH CÁC ĐƠN HÀNG]: 5 đơn',
    knowledgeContext: '',
    draftAnswer: 'Chào anh Nguyễn Văn Khách, em đã hiển thị 5 đơn hàng.',
    reflectionCount: 0,
    handoffs: [],
    toolsUsed: [],
  });
  assert.equal(judgeCalls, 0);
  assert.equal(listRes.validation?.approved, true);

  const pricingRes = await agent.execute({
    conversationId: 'conv-pricing',
    dto: { message: 'Tính cước 2kg từ TP.HCM đi Hà Nội' },
    question: 'Tính cước 2kg từ TP.HCM đi Hà Nội',
    isGuest: false,
    userDisplayName: 'Nguyễn Văn Khách',
    session: session(),
    routedIntent: intent('CALCULATE_PRICING'),
    operationContext: '[BẢNG BÁO GIÁ CƯỚC]: 35.500 VNĐ',
    knowledgeContext: '',
    draftAnswer: 'Chào anh Nguyễn Văn Khách, cước tạm tính là 35.500 VNĐ.',
    reflectionCount: 0,
    handoffs: [],
    toolsUsed: [],
  });
  assert.equal(judgeCalls, 1);
  assert.match(capturedFacts, /Nguyễn Văn Khách/);
  assert.equal(pricingRes.validation?.approved, true);
});

test('KnowledgeAgent retrieves top 5 chunks in both hybridSearch and keywordFallbackSearch', async () => {
  const chunks = Array.from({ length: 7 }, (_, i) => ({
    id: `sop.md#chunk-${i + 1}`,
    sourceFile: `sop-${i + 1}.md`,
    sectionTitle: `Mục ${i + 1}`,
    content: `Quy định bồi thường hàng hóa dễ vỡ mức ${i + 1}`,
    embedding: [1, 0, 0],
  }));

  let requestedTopK = 0;
  let hybridEnabled = true;
  const fakeVectorStore = {
    hybridSearch: (_emb: number[], _q: string, topK = 5) => {
      requestedTopK = topK;
      if (!hybridEnabled) return [];
      return chunks.slice(0, topK).map((chunk, idx) => ({ chunk, score: 0.9 - idx * 0.05 }));
    },
    getChunks: () => chunks,
  };
  const agent = new KnowledgeAgent(
    { rewriteForRetrieval: async (q: string) => ({ originalQuery: q, rewrittenQuery: q, wasRewritten: false, source: 'unchanged' }) } as any,
    { getEmbedding: async () => ({ embedding: [1, 0, 0], isMock: false }) } as any,
    fakeVectorStore as any,
    { hasAnyLlmKey: () => false, synthesizeAnswer: async () => ({ answer: '', agentModelUsed: 'Mock', llmStatusNote: 'Mock' }) } as any,
  );

  const baseState: any = {
    conversationId: 'conv-rag-top5',
    dto: { message: 'Chính sách bồi thường hàng dễ vỡ' },
    question: 'Chính sách bồi thường hàng dễ vỡ',
    isGuest: false,
    userDisplayName: 'Khách',
    session: session(),
    routedIntent: intent('KNOWLEDGE_RAG'),
    operationContext: '',
    toolsUsed: [],
    citations: [],
    handoffs: [],
  };

  const hybridRes = await agent.execute(baseState);
  assert.equal(requestedTopK, 5);
  assert.equal(hybridRes.citations?.length, 5);

  hybridEnabled = false;
  const fallbackRes = await agent.execute(baseState);
  assert.equal(fallbackRes.citations?.length, 5);
});
