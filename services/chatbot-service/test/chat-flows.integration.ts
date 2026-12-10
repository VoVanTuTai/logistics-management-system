import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { LogisticsToolsService } from '../src/tools/logistics-tools.service';
import { LogisticsOrchestratorService } from '../src/chat/handlers/logistics-orchestrator.service';
import { IntentRouterService } from '../src/chat/router/intent-router.service';
import type { ChatSessionContext } from '../src/chat/chat.types';

// Explicit local-only integration test. Creates uniquely named test shipments, tasks and CSKH tickets.
const gateway = 'http://127.0.0.1:3000';
const code = `333${String(Date.now()).slice(-9)}`;
async function request(path: string, body?: unknown, token?: string, method = body ? 'POST' : 'GET'): Promise<any> {
  const response = await fetch(`${gateway}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000),
  });
  const data: any = await response.json();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(data)}`);
  return data;
}
async function main() {
  const courier = await request('/courier/auth/auth/login', { username: '30000001', password: 'password', roleGroup: 'COURIER_APP' });
  assert.ok(courier.user.roles.includes('COURIER'));
  const customer = await request('/public/auth/auth/login', { username: '0909000001', password: 'password', roleGroup: 'CUSTOMER_APP' });
  assert.ok(customer.user.roles.includes('CUSTOMER'));
  const admin = await request('/ops/auth/auth/login', { username: '10000001', password: 'password', roleGroup: 'OPS' });
  const adminToken = admin.tokens.accessToken;
  const courierToken = courier.tokens.accessToken;
  const customerPhone = customer.user.phone;
  console.log('PASS: courier and customer login through their mobile gateway routes');

  const savedShipment = await request('/ops/shipment/shipments', {
    code, receiverPhone: customerPhone,
    metadata: {
      source: 'chat-regression-integration', currentHubCode: '00103W001', destinationHubCode: '00103W001',
      destinationHubName: 'Bưu cục Phường Dịch Vọng - Cầu Giấy (Hà Nội)',
      sender: { name: 'Người gửi kiểm thử', phone: '0909123456', province: 'Hồ Chí Minh', ward: 'Phường An Phú Đông' },
      receiver: { name: customer.user.displayName, phone: customerPhone, province: 'Hà Nội', ward: 'Phường Dịch Vọng', hubCode: '00103W001' },
      package: { itemName: 'Giày kiểm thử', weightKg: 3 },
      payment: { shippingFee: 42000, codAmount: 450000 }, codAmount: 450000,
    },
  }, adminToken);
  const tools = new LogisticsToolsService();
  const handler = new LogisticsOrchestratorService(tools, {} as any, {} as any, {} as any, {} as any);
  const router = new IntentRouterService({ hasAnyLlmKey: () => false } as any);
  let state: ChatSessionContext = { history: [], lastUpdated: Date.now() };
  const identity = { userName: customer.user.displayName, userPhone: customerPhone, userId: customer.user.id, senderRole: 'CUSTOMER' as const };
  async function chat(message: string, extra: any = {}) {
    const dto = { ...identity, message, ...extra };
    const routed = await router.route(dto, state);
    const result = await handler.execute(dto, state, routed);
    state = { ...state, ...result.sessionPatch };
    return result;
  }
  const tracking = await chat(`Tra cứu đơn hàng ${code}`);
  assert.equal(state.selectedCode, code);
  assert.ok(tracking.shipmentCards?.length);
  const fee = await chat('Phí vận chuyển của đơn hàng là bao nhiêu?');
  const expectedFee = savedShipment.metadata.estimatedFee ?? savedShipment.metadata.pricing?.totalFee ?? savedShipment.metadata.payment.shippingFee;
  assert.ok(fee.toolAugmentedContext.includes(`Cước vận chuyển: ${Number(expectedFee).toLocaleString('vi-VN')} VNĐ`));
  console.log(`PASS: lookup then fee follow-up uses the backend recorded ${expectedFee} VND fee`);

  const form = await chat('Mở form khiếu nại');
  assert.equal(form.claimFormRequested, true);
  assert.equal(form.claimFormData?.trackingCode, code);
  const submission = await chat('Gửi khiếu nại', { action: 'SUBMIT_CLAIM_TICKET', claimData: {
    shipmentCode: code, customerName: customer.user.displayName, customerPhone,
    description: 'Phiếu kiểm thử hồi quy chatbot, không phải sự cố thực tế.', images: [],
  } });
  assert.ok(submission.toolsUsed.some((tool) => tool.startsWith('createClaimTicket(POST')));
  const opsTickets = await request(`/ops/shipment/cskh/tickets?shipmentCode=${code}`, undefined, adminToken);
  const ticket = opsTickets.find((item: any) => item.shipmentCode === code);
  assert.ok(ticket?.ticketCode);
  assert.equal(ticket.assignedHubCode, '07912W001', 'PRE_PICKUP complaint routes to origin pickup hub, not unarrived destination');
  console.log(`PASS: complaint ${ticket.ticketCode} is persisted and visible through OPS with origin pickup hub (${ticket.assignedHubCode})`);

  const handoff = await chat('Tôi muốn gặp nhân viên thật');
  assert.ok(handoff.toolsUsed.includes('escalateToHumanAgent()'));
  const afterHandoff = await request(`/ops/shipment/cskh/tickets?shipmentCode=${code}`, undefined, adminToken);
  assert.ok(afterHandoff.some((item: any) => item.category === 'AI_HANDOVER'));
  console.log('PASS: human support handoff creates a real AI_HANDOVER ticket in OPS');

  const task = await request('/ops/dispatch/tasks', { taskType: 'DELIVERY', shipmentCode: code, taskCode: `CHAT-REGRESSION-${code}` }, adminToken);
  await request(`/ops/dispatch/tasks/${task.id}/assign`, { courierId: courier.user.id }, adminToken);
  const before = await request(`/courier/dispatch/tasks?courierId=${courier.user.id}&shipmentCode=${code}`, undefined, courierToken);
  assert.ok(before.some((item: any) => item.id === task.id));
  const schedule = await tools.scheduleRedelivery({ trackingNumber: code, preferredTime: 'Ngày mai lúc 09:00', notes: 'Kiểm thử hồi quy lịch giao lại' });
  assert.equal(schedule.apiSynced, true);
  const ndrCases = await request(`/ops/delivery/ndr?shipmentCode=${code}`, undefined, adminToken);
  assert.equal(ndrCases[0]?.status, 'RESCHEDULED');
  assert.ok(ndrCases[0]?.rescheduleAt, 'First reschedule must persist its date');
  const after = await request(`/courier/dispatch/tasks?courierId=${courier.user.id}&shipmentCode=${code}`, undefined, courierToken);
  const cancelledTask = after.find((item: any) => item.id === task.id);
  assert.equal(cancelledTask.status, 'CANCELLED');
  assert.match(cancelledTask.note, /KHÁCH HẸN GIAO LẠI/);
  console.log('PASS: redelivery is saved in NDR and the courier task reflects the customer request');
  console.log(`Integration checks complete; local test shipment ${code}.`);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
