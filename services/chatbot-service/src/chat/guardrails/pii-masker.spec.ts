import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { maskPiiForExternalLlm, rehydrateToolArgsFromVault } from './pii-masker.util';
import { CarrierGuardrailsService } from './carrier-guardrails.service';
import { LlmClientService } from '../llm/llm-client.service';

test('masks Vietnamese phone numbers, full names, detailed addresses, emails, and CCCD while preserving tracking codes and admin regions', () => {
  const input =
    'Tôi là Nguyễn Văn An, SĐT 0909 123 456, email an.nguyen@gmail.com, CCCD 079204012345, ' +
    'địa chỉ 45/12 Lê Duẩn, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh. Kiểm tra đơn 333732877053 giúp em.';

  const res = maskPiiForExternalLlm(input);

  assert.equal(res.redacted, true);
  assert.ok(res.categories.includes('phone'));
  assert.ok(res.categories.includes('name'));
  assert.ok(res.categories.includes('address'));
  assert.ok(res.categories.includes('email'));
  assert.ok(res.categories.includes('id_number'));

  // Raw PII must NOT exist in maskedText
  assert.ok(!res.maskedText.includes('Nguyễn Văn An'));
  assert.ok(!res.maskedText.includes('0909 123 456'));
  assert.ok(!res.maskedText.includes('45/12 Lê Duẩn'));
  assert.ok(!res.maskedText.includes('an.nguyen@gmail.com'));
  assert.ok(!res.maskedText.includes('079204012345'));

  // Operational data & administrative regions MUST be preserved
  assert.ok(res.maskedText.includes('333732877053'));
  assert.ok(res.maskedText.includes('Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh'));
  assert.ok(res.maskedText.includes('090****456'));
});

test('masks labeled shipment tracking context before external LLM synthesis', () => {
  const context =
    `- Mã vận đơn: 333732877053\n` +
    `- Người gửi: Trần Tấn Tài (Số 12 Nguyễn Văn Bảo, Phường 4, Quận Gò Vấp, TP. Hồ Chí Minh)\n` +
    `- Người nhận: Võ Văn Tú Tài\n` +
    `- Số điện thoại người nhận: 0912345678\n` +
    `- Địa chỉ nhận hàng (Nơi giao đến): Số 45 Lê Duẩn, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh\n` +
    `- Khách đang chat: Khách vãng lai`;

  const res = maskPiiForExternalLlm(context);

  assert.ok(!res.maskedText.includes('Trần Tấn Tài'));
  assert.ok(!res.maskedText.includes('Võ Văn Tú Tài'));
  assert.ok(!res.maskedText.includes('0912345678'));
  assert.ok(!res.maskedText.includes('Số 12 Nguyễn Văn Bảo'));
  assert.ok(!res.maskedText.includes('Số 45 Lê Duẩn'));

  assert.ok(res.maskedText.includes('333732877053'));
  assert.ok(res.maskedText.includes('Phường 4, Quận Gò Vấp, TP. Hồ Chí Minh'));
  assert.ok(res.maskedText.includes('Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh'));
  assert.ok(res.maskedText.includes('091****678'));
  // Generic non-person label preserved
  assert.ok(res.maskedText.includes('Khách đang chat: Khách vãng lai'));
});

test('does not mask 12-digit waybill numbers (333..., 101..., 84...)', () => {
  const text = 'Đơn 333732877053, đơn 101234567890 và đơn 841234567890 nặng 5kg, Quận 1';
  const res = maskPiiForExternalLlm(text);

  assert.equal(res.redacted, false);
  assert.equal(res.maskedText, text);
});

test('Stage-0 Gatekeeper records piiMasker in toolsUsed and exposes maskedQuestion', () => {
  const guardrails = new CarrierGuardrailsService();
  const evalRes = guardrails.evaluateStage0(
    'Mình là Lê Minh Quân, SĐT 0987654321, nhà ở 88 Võ Văn Ngân, Phường Bình Thọ, TP. Thủ Đức. Tra đơn 333732877053',
  );

  assert.equal(evalRes.violated, false);
  assert.equal(evalRes.piiRedacted, true);
  assert.ok(evalRes.toolsUsed.some((t) => t.startsWith('piiMasker(MASKED:')));
  assert.ok(evalRes.maskedQuestion && !evalRes.maskedQuestion.includes('0987654321'));
  assert.ok(evalRes.maskedQuestion && !evalRes.maskedQuestion.includes('Lê Minh Quân'));
  assert.ok(evalRes.maskedQuestion && !evalRes.maskedQuestion.includes('88 Võ Văn Ngân'));
  assert.ok(evalRes.maskedQuestion && evalRes.maskedQuestion.includes('333732877053'));
});

test('LlmClientService masks outbound HTTP payload and rehydrates Tool Router args locally', async (t) => {
  const prevGroq = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'test-groq-key';
  t.after(() => {
    if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroq;
  });

  const client = new LlmClientService();
  let capturedBody = '';

  const origFetch = global.fetch;
  t.after(() => {
    global.fetch = origFetch;
  });

  // 1. Verify callOpenAiCompatible never sends raw PII over the wire
  global.fetch = (async (_url: any, init: any) => {
    capturedBody = String(init?.body || '');
    return new Response(
      JSON.stringify({ choices: [{ message: { content: 'Đã kiểm tra đơn 333732877053 ạ.' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as any;

  await client.callOpenAiCompatible(
    'https://api.groq.com/openai/v1/chat/completions',
    'test-groq-key',
    'openai/gpt-oss-120b',
    'Khách đang chat: Nguyễn Văn An (Khách hàng)\n- Số điện thoại người nhận: 0909123456\n- Địa chỉ nhận hàng: Số 45 Lê Duẩn, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
    'Tôi là Nguyễn Văn An, SĐT 0909123456, kiểm tra đơn 333732877053',
    [{ role: 'user', content: 'SĐT cũ của tôi là 0912345678' }],
  );

  assert.ok(!capturedBody.includes('Nguyễn Văn An'), 'Raw full name leaked in outbound LLM payload');
  assert.ok(!capturedBody.includes('0909123456'), 'Raw phone leaked in outbound LLM payload');
  assert.ok(!capturedBody.includes('0912345678'), 'Raw history phone leaked in outbound LLM payload');
  assert.ok(!capturedBody.includes('Số 45 Lê Duẩn'), 'Raw street address leaked in outbound LLM payload');
  assert.ok(capturedBody.includes('090****456'), 'Expected masked phone in outbound payload');
  assert.ok(capturedBody.includes('333732877053'), 'Tracking code should remain intact');

  // 2. Verify callToolRouter sends indexed PII token ([PHONE_1]) over wire, and rehydrates original phone locally in args
  global.fetch = (async (_url: any, init: any) => {
    capturedBody = String(init?.body || '');
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  function: {
                    name: 'track_shipment',
                    arguments: JSON.stringify({
                      trackingCode: '333732877053',
                      receiverPhone: '[PHONE_1]',
                    }),
                  },
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as any;

  const decision = await client.callToolRouter(
    'Route logistics intent',
    'Kiểm tra đơn 333732877053, SĐT người nhận 0909123456',
    [],
    [{ type: 'function', function: { name: 'track_shipment', description: 'Track', parameters: { type: 'object', properties: {} } } }],
  );

  assert.ok(!capturedBody.includes('0909123456'), 'Tool router outbound payload must NOT contain raw phone');
  assert.ok(capturedBody.includes('[PHONE_1]'), 'Expected indexed token [PHONE_1] in outbound tool router payload');
  assert.equal(decision?.args?.trackingCode, '333732877053');
  assert.equal(decision?.args?.receiverPhone, '0909123456', 'Backend tool args must receive locally rehydrated phone');
});

test('tokenized PII Vault isolates two parties (names, phones including 0123456789, and two addresses in same ward) without collision', () => {
  const prompt =
    'Tạo giúp tôi đơn hàng với các thông tin sau: Người gửi Nguyễn Văn A, SĐT 0773586656, 300 Hà Huy Giáp, Phường An Phú Đông, TP.HCM. ' +
    'Người nhận Trần Thị B, SĐT 0123456789, 25 Hà Huy Giáp, Phường An Phú Đông, TP.HCM. Gửi 2 đôi giày 3kg, thu hộ COD 0';

  const res = maskPiiForExternalLlm(prompt, undefined, { mode: 'tokenized' });

  // Zero raw PII sent to external LLM
  assert.ok(!res.maskedText.includes('Nguyễn Văn A'));
  assert.ok(!res.maskedText.includes('Trần Thị B'));
  assert.ok(!res.maskedText.includes('0773586656'));
  assert.ok(!res.maskedText.includes('0123456789'));
  assert.ok(!res.maskedText.includes('300 Hà Huy Giáp'));
  assert.ok(!res.maskedText.includes('25 Hà Huy Giáp'));

  // Distinct collision-free tokens preserved with admin regions & cargo details intact
  assert.ok(res.maskedText.includes('[PERSON_1]'));
  assert.ok(res.maskedText.includes('[PERSON_2]'));
  assert.ok(res.maskedText.includes('[PHONE_1]'));
  assert.ok(res.maskedText.includes('[PHONE_2]'));
  assert.ok(res.maskedText.includes('[ADDR_1]'));
  assert.ok(res.maskedText.includes('[ADDR_2]'));
  assert.ok(res.maskedText.includes('Phường An Phú Đông, TP.HCM'));
  assert.ok(res.maskedText.includes('2 đôi giày 3kg'));

  // Rehydrate simulated LLM tool args locally
  const restored = rehydrateToolArgsFromVault(
    {
      senderName: '[PERSON_1]',
      senderPhone: '[PHONE_1]',
      senderAddress: '[ADDR_1]',
      senderWard: 'Phường An Phú Đông',
      senderCity: 'TP. Hồ Chí Minh',
      receiverName: '[PERSON_2]',
      receiverPhone: '[PHONE_2]',
      receiverAddress: '[ADDR_2]',
      receiverWard: 'Phường An Phú Đông',
      receiverCity: 'TP. Hồ Chí Minh',
      itemName: '2 đôi giày',
      weightKg: 3,
      codAmount: 0,
    },
    res.vault,
  );

  assert.equal(restored.senderName, 'Nguyễn Văn A');
  assert.equal(restored.senderPhone, '0773586656');
  assert.equal(restored.senderAddress, '300 Hà Huy Giáp');
  assert.equal(restored.receiverName, 'Trần Thị B');
  assert.equal(restored.receiverPhone, '0123456789');
  assert.equal(restored.receiverAddress, '25 Hà Huy Giáp');
});

test('rehydrateToolArgsFromVault handles nested objects and arrays safely', () => {
  const vault = new Map<string, string>([
    ['090****456', '0909123456'],
    ['***', '45 Lê Duẩn'],
  ]);
  const restored = rehydrateToolArgsFromVault(
    { receiverPhone: '090****456', nested: { address: '***, Quận 1' }, list: ['090****456'] },
    vault,
  );
  assert.deepEqual(restored, {
    receiverPhone: '0909123456',
    nested: { address: '45 Lê Duẩn, Quận 1' },
    list: ['0909123456'],
  });
});
