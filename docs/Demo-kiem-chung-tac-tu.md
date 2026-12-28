# Chứng minh các tác tử đã phối hợp trong một lượt chat

**Nexus Express · Câu 53 · Thời lượng trình bày khoảng 1 phút**

Mở Terminal tại thư mục gốc dự án. Chạy `pm2 status` để kiểm tra `nexus-static-web`, `gateway-bff`, `chatbot-service` và `pricing-service` đang online. Dùng hai câu bên dưới để so sánh. Mỗi lệnh gửi một câu hỏi mẫu qua Guest Web ở cổng 5177, tạo một phiên mới và chỉ đọc dòng log PM2 khớp mã phiên.

## 1. Chỉ hỏi giá cước

```sh
node scripts/demo-agents.mjs cuoc
```

> Dạ, em hỏi giá trước. Thầy cô có thể thấy bước Operation và công cụ calculatePricing. Em sẽ giữ nguyên kiện hàng và thêm một yêu cầu về quy định đóng gói để kiểm tra luồng có thay đổi không.

## 2. Hỏi thêm về đóng gói hàng dễ vỡ

```sh
node scripts/demo-agents.mjs
```

| Chỉ vào đâu | Cách nói nếu quan sát thấy kết quả này |
|---|---|
| Đường đi từ graphTrace | Có thêm knowledge_agent và supervisor_synthesize. Luồng này đi qua sáu nút, trong đó Supervisor phụ trách cả lập kế hoạch và tổng hợp. |
| OPERATION_AGENT → KNOWLEDGE_AGENT | Sau khi xử lý giá cước, Operation chuyển việc tra quy định sang Knowledge. |
| toolsUsed | calculatePricing ghi nhận thao tác tính cước. hybridSearchRAG cho thấy có kết quả truy xuất. Nhãn này cũng được dùng khi tìm kiếm từ khóa dự phòng có kết quả. |
| citations | Em mở đúng [mục 2 của tài liệu đóng gói](knowledge-base/06-packaging-and-fragile-goods.md#2-quy-chuẩn-đóng-gói-hàng-dễ-vỡ-chuẩn-bưu-chính) và đối chiếu yêu cầu cách thành thùng ít nhất 5 cm với câu trả lời. |
| validation_gate | Đã chạy bước kiểm định. Riêng tên nút chưa cho biết tầng kiểm tra nào đã chạy. Nếu có VALIDATION_AGENT(LLMJudge) → SUPERVISOR_REFLECTION, mô hình kiểm định đã yêu cầu tổng hợp lại. |

## 3. Nếu hội đồng muốn xem bằng chứng gốc

Thêm `--goc` vào cuối lệnh để gửi **một lượt mới** có cả dòng log và JSON. Nếu muốn dùng đúng lượt đang trình chiếu, thêm cờ này ngay từ đầu. Đối chiếu `conversationId` của API với mã trong dấu ngoặc vuông của dòng `HMAS LangGraph`. Dòng log hiển thị danh sách tên nút rút ra từ `graphTrace`, không chứa toàn bộ thời gian từng nút. Mục model chỉ ghi model cuối lượt. Có thể kiểm tra [mã ghép log](../services/chatbot-service/src/chat/agents/hmas-graph.orchestrator.ts#L223) và [mã trả dữ liệu cho giao diện](../services/chatbot-service/src/chat/chat.service.ts#L80).

Nếu demo qua giao diện, mở [Guest Web](http://localhost:5177/) bằng cửa sổ riêng tư. Mở công cụ nhà phát triển của Chrome bằng **⌘ + ⌥ + I**, chọn **Network → Fetch/XHR** rồi lọc `ai-assistant/message`. Gửi câu hỏi trong khung chat. Chọn yêu cầu mới nhất, mở **Response** và tìm `toolsUsed`, `citations`, `conversationId`. Thay `MA_PHIEN` dưới đây bằng mã vừa thấy để xem đúng dòng log mới nhất của phiên đó.

```sh
grep -F 'HMAS LangGraph [MA_PHIEN]' .tmp/pm2-logs/chatbot-out.log | tail -n 1
```

Chỉ trình chiếu câu hỏi mẫu. Tránh chiếu toàn bộ log hay tab Headers của tài khoản đã đăng nhập. Nếu API hoặc log chưa sẵn sàng, nói rõ mình đang mở bản ghi của lần chạy thử dưới đây. Nếu đường đi thực tế thay đổi, mô tả đúng dữ liệu trên màn hình.

## 4. Bản ghi chạy thử ngày 22/12/2026

Các dòng sau là trích đoạn của hai lượt thật trên máy phát triển, dùng để ôn hoặc đối chiếu khi không có mạng. Mỗi mã phiên tương ứng với một câu hỏi. Trong báo cáo, xem Bảng 4.71 trang 233 về State và Hình 5.3 trang 253 về luồng điều phối.

### Lượt 1 · Chỉ hỏi cước

> Tính cước gửi kiện hàng 3 kg từ Hồ Chí Minh đến Hà Nội.

**Chỉ xử lý nghiệp vụ.** Có 4 nút và công cụ tính cước. Không có trích dẫn quy định.

**Nhật ký PM2 đã lược bỏ tiền tố**

```text
Supervisor plan [demo-hmas-2316e041-a8f4-44e8-b649-928b3da3d153]: intent=CALCULATE_PRICING (llm-tool-calling) -> OPERATION_AGENT
HMAS LangGraph [demo-hmas-2316e041-a8f4-44e8-b649-928b3da3d153] path=[stage0_guardrail -> supervisor_plan -> operation_agent -> validation_gate] handoffs=[STAGE0_GUARDRAIL(PASS) -> SUPERVISOR_PLAN | SUPERVISOR_PLAN -> OPERATION_AGENT | OPERATION_AGENT -> VALIDATION_AGENT] model=Groq LPU (openai/gpt-oss-120b) latency=2335ms
```

**Các trường chọn từ API** · Mỗi nguồn chỉ giữ tên tệp và tiêu đề.

```json
{
  "conversationId": "demo-hmas-2316e041-a8f4-44e8-b649-928b3da3d153",
  "toolsUsed": [
    "calculatePricing(HO CHI MINH->HA NOI:3kg)"
  ],
  "citations": []
}
```

**Trích lời đáp**

> • Cước tạm tính: 42.500 VNĐ (Cước cơ sở 18.000 đ + phụ trội cân nặng 17.500 đ + phụ phí tuyến 7.000 đ)

### Lượt 2 · Hỏi cước và cách đóng gói

> Tính cước gửi kiện hàng 3 kg từ Hồ Chí Minh đến Hà Nội. Hàng dễ vỡ cần đóng gói thế nào?

**Có hiệu chỉnh.** Tầng LLM Judge đánh giá bản nháp kết thúc giữa chừng. Cùng mã phiên có một lần quay về Supervisor rồi kiểm tra lại. Đồ thị có 6 nút khác nhau và 8 lần thực thi nút ở lượt này. Lần chạy khác có thể đi thẳng đến kết thúc. Dấu vết không đủ để xác nhận bản cuối được mô hình phê duyệt.

**Nhật ký PM2 đã lược bỏ tiền tố**

```text
Supervisor plan [demo-hmas-36456b8f-e2f7-4cee-b896-de69abda8b10]: intent=CALCULATE_PRICING (llm-tool-calling) -> OPERATION_AGENT + KNOWLEDGE_HANDOFF
ValidationAgent [Tầng 2 - LLM Judge] REJECTED draft for conv=demo-hmas-36456b8f-e2f7-4cee-b896-de69abda8b10 (reflection #0): Câu trả lời bị bỏ lửng ở cuối, vi phạm yêu cầu 'Kết thúc câu trọn vẹn, không bỏ lửng'.
HMAS LangGraph [demo-hmas-36456b8f-e2f7-4cee-b896-de69abda8b10] path=[stage0_guardrail -> supervisor_plan -> operation_agent -> knowledge_agent -> supervisor_synthesize -> validation_gate -> supervisor_synthesize -> validation_gate] handoffs=[STAGE0_GUARDRAIL(PASS) -> SUPERVISOR_PLAN | SUPERVISOR_PLAN -> OPERATION_AGENT | OPERATION_AGENT -> KNOWLEDGE_AGENT | KNOWLEDGE_AGENT -> SUPERVISOR_SYNTHESIS | SUPERVISOR_SYNTHESIS -> VALIDATION_AGENT | VALIDATION_AGENT(LLMJudge) -> SUPERVISOR_REFLECTION] model=Google Gemini (gemini-3.5-flash-lite) latency=15781ms
```

**Các trường chọn từ API** · Mỗi nguồn chỉ giữ tên tệp và tiêu đề.

```json
{
  "conversationId": "demo-hmas-36456b8f-e2f7-4cee-b896-de69abda8b10",
  "toolsUsed": [
    "calculatePricing(HO CHI MINH->HA NOI:3kg)",
    "queryRewrite(llm-rewriter: \"Tính cước gửi kiện hàng 3 kg từ Hồ Chí Minh đến Hà Nội và hướng dẫn cách đóng gói hàng dễ vỡ.\")",
    "hybridSearchRAG",
    "validationReflection(LLM_JUDGE_REJECT)"
  ],
  "citations": [
    {
      "file": "06-packaging-and-fragile-goods.md",
      "title": "2. Quy Chuẩn Đóng Gói Hàng Dễ Vỡ Chuẩn Bưu Chính"
    },
    {
      "file": "03-prohibited-and-restricted-goods.md",
      "title": "4. Quy Chuẩn Đóng Gói Hàng Dễ Vỡ (SOP Packaging Standard)"
    },
    {
      "file": "06-packaging-and-fragile-goods.md",
      "title": "4. Điều Kiện Mua Bảo Hiểm & Điều Khoản Miễn Trừ Bồi Thường Hàng Dễ Vỡ"
    },
    {
      "file": "02-insurance-and-claim-policy.md",
      "title": "A. Gói Vận Chuyển Tiêu Chuẩn (Miễn Phí Mặc Định)"
    }
  ]
}
```

**Trích lời đáp**

> Về cước phí và thời gian vận chuyển cho gói Tiêu chuẩn đường bộ đối với trọng lượng 3 kg trên tuyến TP. Hồ Chí Minh → Hà Nội, tổng cước phí tạm tính là 42.500 VNĐ. Thời gian dự kiến giao hàng từ hôm nay (Thứ 3, ngày 22/12/2026) là từ Thứ 5, ngày 24/12/2026 đến Thứ 6, ngày 25/12/2026.

> 2. Chèn lót không gian rỗng: Đặt hàng vào thùng carton mới từ 3 đến 5 lớp sóng, đảm bảo sản phẩm cách các thành thùng tối thiểu 5 cm và dùng mút xốp PE Foam hoặc hạt xốp chèn kín các góc để khi lắc không có tiếng lọc cọc.
