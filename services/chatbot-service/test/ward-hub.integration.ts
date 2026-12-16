import { strict as assert } from 'node:assert';
const gateway = 'http://127.0.0.1:3000';
const runId = Date.now();
async function request(path: string, body?: unknown, token?: string): Promise<any> {
  const response = await fetch(gateway + path, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000),
  });
  const json = await response.json();
  assert.ok(response.ok, `${path}: HTTP ${response.status} ${JSON.stringify(json)}`);
  return json;
}
function checkMetadata(meta: any, label: string) {
  for (const code of [meta.sender.hubCode, meta.senderHubCode, meta.originHubCode, meta.routing.originHubCode]) assert.equal(code, '07912W001', label + ' origin');
  for (const code of [meta.receiver.hubCode, meta.receiverHubCode, meta.destinationHubCode, meta.routing.destinationHubCode]) assert.equal(code, '00103W001', label + ' destination');
  assert.match(meta.originHubName, /An Phú Đông/);
  assert.match(meta.destinationHubName, /Dịch Vọng/);
  assert.equal(meta.sender.resolvedHubName, meta.originHubName);
  assert.equal(meta.receiver.resolvedHubName, meta.destinationHubName);
}
async function main() {
  const login = await request('/public/auth/auth/login', { username: '0909000001', password: 'password', roleGroup: 'CUSTOMER_APP' });
  const token = login.tokens.accessToken;
  try {
    const manual = await request('/customer/shipment/shipments', {
      code: `333${String(runId).slice(-9)}`,
      metadata: {
        source: 'ward-hub-regression-test', pickupType: 'PICKUP',
        sender: { name: 'Kiểm thử An Phú Đông', phone: login.user.phone, province: 'Hồ Chí Minh', ward: 'Phường An Phú Đông', district: 'Quận 12', addressDetail: '300 Hà Huy Giáp', hubCode: '07904W001' },
        receiver: { name: 'Kiểm thử Dịch Vọng', phone: '0912345678', province: 'Hà Nội', ward: 'Phường Dịch Vọng', district: 'Quận Cầu Giấy', addressDetail: '25 Tràng Tiền', hubCode: '00104W001' },
        originHubCode: '07904W001', destinationHubCode: 'HUB-HN-001', routing: { originHubCode: '07904W001', destinationHubCode: '00104W001' },
        package: { itemName: '2 đôi giày kiểm thử', weightKg: 3 }, codAmount: 450000,
      },
    }, token);
    checkMetadata(manual.metadata, 'Manual create response');
    const detail = await request(`/customer/shipment/shipments/${manual.code}`, undefined, token);
    checkMetadata(detail.metadata, 'Manual saved detail');
    console.log(`PASS manual form → persisted detail: ${manual.code}, 07912W001 → 00103W001`);
    const identity = { conversationId: `ward-hub-regression-${runId}`, userId: login.user.id, userName: login.user.displayName, userPhone: login.user.phone, senderRole: 'CUSTOMER' };
    const message = (message: string, fields: any = {}) => request('/api/v1/ai-assistant/message', { ...identity, message, ...fields });
    const form = await message('Tạo đơn gửi hàng: Người gửi Nguyễn Văn A, 0909123456, 300 Hà Huy Giáp, Phường An Phú Đông, TP.HCM. Người nhận Trần Thị B, 0912345678, 25 Tràng Tiền,Phường Dịch Vọng, Hà Nội. Gửi 2 đôi giày 3kg, thu hộ COD 450000');
    assert.equal(form.orderFormData?.senderHubCode, '07912W001');
    assert.equal(form.orderFormData?.receiverHubCode, '00103W001');
    assert.match(form.orderFormData.receiverHubName, /Dịch Vọng/);
    console.log('PASS actual AI chat response: extracted wards and matching hub codes');
    const preview = await message('Gửi thông tin tạo đơn', { action: 'SUBMIT_ORDER_FORM', orderData: { ...form.orderFormData, senderHubCode: '07904W001', receiverHubCode: 'HUB-HN-001' } });
    assert.equal(preview.orderConfirmation?.senderHubCode, '07912W001');
    assert.equal(preview.orderConfirmation?.receiverHubCode, '00103W001');
    console.log('PASS AI confirmation: stale branch codes corrected before confirmation');
    const created = await message('Xác nhận tạo đơn', { action: 'CONFIRM_ORDER' });
    const aiCode = created.shipmentCards?.[0]?.code;
    assert.ok(aiCode, JSON.stringify(created));
    assert.ok(created.answer.includes(aiCode));
    assert.ok(created.answer.includes('07912W001'));
    assert.ok(created.answer.includes('00103W001'));
    const aiDetail = await request(`/customer/shipment/shipments/${aiCode}`, undefined, token);
    checkMetadata(aiDetail.metadata, 'AI saved detail');
    console.log(`PASS AI confirmation → persisted detail: ${aiCode}, 07912W001 → 00103W001`);
  } finally {
    await request('/public/auth/auth/logout', { accessToken: token, refreshToken: login.tokens.refreshToken }, token);
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
