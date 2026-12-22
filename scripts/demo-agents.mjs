// Chạy từ thư mục dự án với Node 20+ và các dịch vụ PM2 đã khởi động.
// node scripts/demo-agents.mjs [cuoc] [--goc]
import { randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

const args = process.argv.slice(2);
const log = new URL('../.tmp/pm2-logs/chatbot-out.log', import.meta.url);
const url = 'http://127.0.0.1:5177/api/v1/ai-assistant/message';
const message = 'Tính cước gửi kiện hàng 3 kg từ Hồ Chí Minh đến Hà Nội.'
  + (args.includes('cuoc') ? '' : ' Hàng dễ vỡ cần đóng gói thế nào?');
const conversationId = 'demo-hmas-' + randomUUID();

// Đọc phần cuối log, chỉ in dòng khớp mã phiên mới. PM2 có thể ghi chậm hơn HTTP.
async function findTrace() {
  const file = await open(log, 'r');
  try {
    for (let i = 0; i < 15; i++) {
      const { size } = await file.stat();
      const buffer = Buffer.alloc(Math.min(size, 256 * 1024));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, size - buffer.length);
      const lines = buffer.toString('utf8', 0, bytesRead).replace(/\x1b\[[\d;]*m/g, '').split('\n');
      const line = lines.find(s => s.includes(`HMAS LangGraph [${conversationId}]`) && /latency=\d+ms/.test(s));
      if (line) return line.slice(line.indexOf('HMAS LangGraph'));
      await wait(120);
    }
  } finally {
    await file.close();
  }
}

async function main() {
  console.log('\nNEXUS EXPRESS   •   DEMO TRỰC TIẾP   •   Khách vãng lai');
  console.log(message, '\nPhiên', conversationId);
  const res = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, conversationId, senderRole: 'GUEST' }),
    signal: AbortSignal.timeout(50000),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  if (data.conversationId !== conversationId) throw new Error('Mã phiên phản hồi không khớp.');
  const line = await findTrace().catch(() => undefined);
  const match = line?.match(/path=\[(.*?)\] handoffs=\[(.*?)\] model=(.*?) latency=(\d+)ms/);
  if (match) {
    const [, path, handoffs, model, ms] = match;
    console.log('\n01   Đường đi từ graphTrace  /  log PM2');
    console.log('     ' + path.replaceAll(' -> ', ' → '));
    console.log('\n02   Chuyển giao  /  handoffs');
    for (const hop of handoffs.split(' | ')) console.log('     ' + (hop || 'Không ghi nhận'));
    console.log('\n     Mô hình ghi ở cuối lượt ·', model, '   |   Thời gian ·', ms, 'ms');
  } else {
    console.warn('\nChưa đọc được đường đi và chuyển giao trong .tmp/pm2-logs/chatbot-out.log.');
    console.warn('Chỉ hiển thị dữ liệu từ API. Kiểm tra log chatbot-service theo mã phiên trên.');
    process.exitCode = 2;
  }
  console.log('\n03   Công cụ  /  toolsUsed');
  for (const tool of data.toolsUsed ?? []) console.log('     ' + (tool.startsWith('calculatePricing(') ? tool : tool.split('(')[0]));
  if (!data.toolsUsed?.length) console.log('     Không ghi nhận công cụ.');
  console.log('\n04   Nguồn  /  citations');
  for (const c of data.citations ?? []) console.log('     ' + [c.file, c.title].filter(Boolean).join('  ·  '));
  if (!data.citations?.length) console.log('     Không có trích dẫn.');
  if (args.includes('--goc')) {
    if (line) console.log('\nDòng log PM2\n' + line);
    console.log('\nPhản hồi API\n' + JSON.stringify(data, null, 2));
  }
}

main().catch(error => {
  console.error('Không hoàn tất lượt demo.', error.message);
  console.error('Kiểm tra pm2 status và Guest Web trên http://localhost:5177.');
  process.exitCode = 1;
});
