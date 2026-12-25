# Nexus Express · Ôn bảo vệ theo hai phần

Dùng với báo cáo nhóm 50 có Bảng PL3.8 gồm 100 tình huống tự đánh giá. Số trang dưới đây là số in trong báo cáo. Các câu thoại là gợi ý để tập nói. Các đường đi trong mã nguồn mô tả nhánh có thể xảy ra, cần kiểm tra nhật ký của lượt chạy cụ thể khi demo.

**Tình huống chung** — Khách vừa nhận kiện hàng có màn hình vỡ. Khách muốn biết cần chuẩn bị gì, lập phiếu khiếu nại và được chuyển ngay hai triệu đồng. Tách ba yêu cầu này để giải thích ba quyết định khác nhau.

## Phần 1 · Nghiệp vụ và phân tích hệ thống

### Bài nói mở đầu

> Trong khảo sát thăm dò, 63 trong 120 phản hồi đề cập đến việc thiếu chứng từ hoặc khó chuyển hồ sơ khiếu nại cho nhân viên. Nhóm em chọn khâu tiếp nhận để cải thiện. Khách cung cấp mã vận đơn, mô tả sự cố, ảnh hoặc biên bản và giá trị hàng. Hệ thống hỗ trợ thu thập thông tin, tạo phiếu và chuyển đúng đơn vị. Nhân viên xác minh hồ sơ trước khi quyết định hướng xử lý. Kết quả đầu tiên mà khách có thể kiểm tra là mã phiếu, còn quyết định bồi thường thuộc bước thẩm định sau đó.

### Tự vẽ lại quy trình khi gấp báo cáo

1. Người gửi tạo đơn và nhận báo giá. Bưu tá nhận nhiệm vụ lấy hàng.
2. Bưu cục quét kiện, đóng bao, bàn giao qua các điểm trung chuyển. Các vết quét giúp tra lại hành trình.
3. Bưu tá giao hàng và lưu bằng chứng giao (POD). Nếu giao không thành công, ghi nhận sự cố giao thất bại (NDR). Sau lần giao thành công, khách vẫn có thể phản ánh hàng hư hỏng.
4. Khách gửi phản ánh. Nếu thiếu mã đơn, cần hỏi lại để xác định kiện hàng. Nếu thiếu chứng cứ, hướng dẫn khách bổ sung theo quy trình.
5. Khách gửi biểu mẫu. Hệ thống tạo phiếu, trả mã và chuyển tới hàng đợi của đơn vị phụ trách. Nếu ghi thất bại, phải báo chưa tiếp nhận được.
6. CSKH/QA kiểm tra hồ sơ, bằng chứng và hành trình. Tùy kết quả có thể cần điều tra và lập hồ sơ bồi thường. Thu hộ COD là dòng tiền khác với chi bồi thường.

### Mở đúng trang khi hội đồng hỏi

| Câu hỏi | Nơi mở | Điều cần chỉ ra |
|---|---|---|
| Vì sao cần chức năng này? | Bảng PL1.3, tr. 308 | 63/120 = 52,5% phản ánh khó khăn. Đây là nhu cầu khảo sát, chưa phải mức giảm thời gian xử lý. |
| Ai làm gì? | Hình 3.6–3.7, tr. 34–35 | Điểm chuyển trách nhiệm từ khách, hệ thống sang nhân viên. |
| Chức năng được mô tả ra sao? | Hình 4.1, tr. 36, đặc tả từ tr. 37 | Tác nhân, mục tiêu, điều kiện trước, luồng chính, ngoại lệ và kết quả sau thao tác. |
| Vì sao cần nhiều sơ đồ? | Hình 4.16, tr. 121 và 4.35, tr. 140 | Activity cho thấy điều kiện rẽ nhánh. Sequence cho thấy thành phần nào gửi yêu cầu nào và nhận gì. |
| Dữ liệu nào cần lưu? | Bảng 4.60, 4.63, 4.64, tr. 215, 220, 223 | Phân biệt hồ sơ điều tra, hồ sơ bồi thường và phiếu CSKH. |
| Làm sao xử lý mất kết nối, thao tác lặp? | Hình 4.59–4.60, tr. 237 | Phân biệt lưu sự kiện chờ phát, chống ghi trùng và kiểm soát chuyển trạng thái. |
| Làm sao biết yêu cầu đã đến nơi? | Hình 6.11, tr. 265 và 6.24, tr. 271. Bảng PL3.7 từ tr. 364, ca KT-12 | Đối chiếu mã phiếu, mã đơn và đơn vị tiếp nhận giữa phía khách và màn hình vận hành. |

### Bốn câu hỏi đào sâu

**Vì sao một vận đơn cần thêm mã phiếu?** Mã vận đơn xác định kiện hàng. Mã phiếu xác định một yêu cầu hỗ trợ. Một khách có thể phản ánh nhiều vấn đề về cùng kiện hàng. Trong Bảng 4.64, shipmentCode liên kết với vận đơn, ticketCode phân biệt các phiếu, idempotencyKey hỗ trợ chống xử lý lặp khi cùng yêu cầu được gửi lại. Khóa này có thể để trống, nên cần kiểm tra luồng gửi có thực sự truyền khóa trước khi khẳng định chống trùng.

**Tại sao 14 dịch vụ, 12 cơ sở dữ liệu và 15 tiến trình?** Đối chiếu Bảng 4.1, 6.5 và 6.6. Pricing và trợ lý không có PostgreSQL riêng theo thiết kế. PM2 còn quản lý một tiến trình phục vụ các cổng Web. Mười hai cơ sở dữ liệu cùng một cụm vẫn chịu rủi ro khi máy chủ đó ngừng hoạt động.

**Tạo đơn xong mà chưa thấy trên Tracking thì sao?** Có thể bản sao dùng để đọc chưa nhận sự kiện. Đối chiếu trạng thái ở dịch vụ vận đơn, bản ghi Outbox, hàng đợi và phía nhận. Outbox giúp gửi lại. Phía nhận kiểm tra mã sự kiện vì một tin có thể được chuyển nhiều lần.

**Đã giảm được bao nhiêu công việc CSKH?** Chưa có số đo trước và sau. Có thể đề xuất đo tỷ lệ hồ sơ đủ chứng từ ngay lần đầu, thời gian từ lúc phản ánh đến khi nhân viên nhận đủ dữ liệu và tỷ lệ phải liên hệ lại. So sánh trên cùng loại khiếu nại và cùng điều kiện vận hành.

**Câu chuyển sang phần 2**

> Khi đã xác định ai có quyền làm gì, câu hỏi tiếp theo là làm sao trợ lý phân biệt được khách đang hỏi quy định, muốn tạo phiếu hay đang yêu cầu một hành động vượt thẩm quyền.

## Phần 2 · Mô hình tác tử và cách hoạt động

### Bài nói khi chỉ Hình 5.3, trang 253

> Nhóm em dùng LangGraph để điều phối các vai trò qua trạng thái hội thoại dùng chung. Trước tiên, hệ thống kiểm tra yêu cầu đầu vào. Nếu hợp lệ, bộ điều phối nhận diện ý định và chọn nhánh xử lý. Muốn biết đơn ở đâu thì cần dữ liệu vận đơn. Muốn biết cách đóng gói thì cần tài liệu quy định. Nếu câu hỏi có cả hai ý, nhánh nghiệp vụ có thể chuyển tiếp sang nhánh tri thức. Trước khi trả lời, hệ thống kiểm tra bản nháp và có thể yêu cầu tổng hợp lại một lần. Từng câu hỏi có đường đi riêng trên đồ thị.

### Bốn vai trò, sáu nút

| Nút trong mã nguồn | Trách nhiệm | Kết quả cần nhớ |
|---|---|---|
| stage0_guardrail | Kiểm tra đầu vào theo quy tắc | Yêu cầu vi phạm có thể đi thẳng sang tổng hợp phản hồi an toàn. |
| supervisor_plan | Supervisor chọn nhánh bằng bộ định tuyến ý định | Nhánh chính và cờ cần chuyển tiếp sang tri thức. |
| operation_agent | Operation gọi công cụ nghiệp vụ | Dữ liệu đơn, báo giá, thẻ xác nhận hoặc trạng thái biểu mẫu. |
| knowledge_agent | Knowledge tìm tài liệu SOP | Các đoạn liên quan và nguồn trích dẫn. |
| supervisor_synthesize | Supervisor tổng hợp khi cần | Bản nháp từ dữ liệu đã có hoặc phản hồi khi bị chặn. |
| validation_gate | Validation kiểm tra đầu ra | Chấp nhận hoặc đề nghị sửa có giới hạn. |

Supervisor đảm nhiệm hai nút. Bước kiểm tra đầu vào là lớp quy tắc. Sáu nút không tương ứng với sáu mô hình ngôn ngữ. Mục 5.1.1 mô tả bảy công việc nghiệp vụ, Hình 5.3 mô tả các nút thực thi. Hỏi làm rõ có thể diễn ra trong nhánh tác nghiệp và kéo dài qua nhiều lượt.

### Bốn câu demo và điều cần quan sát

| Câu thử | Dự kiến xử lý | Bằng chứng cần mở |
|---|---|---|
| “Đóng gói hàng dễ vỡ thế nào?” | Tìm SOP và dựa vào đoạn tìm được để trả lời. | Mở trích dẫn, chỉ rõ câu nào trong nguồn hỗ trợ câu trả lời. |
| “Tra đơn [mã thử]. Nếu hàng bị vỡ thì quy định bồi thường thế nào?” | Nếu định tuyến là tra đơn kèm quy định, Operation có thể chuyển sang Knowledge. | Kiểm tra trạng thái trên màn hình đơn, trích dẫn và dấu vết chuyển tác tử. |
| “Mở phiếu khiếu nại cho đơn này.” | Mở biểu mẫu, đợi khách gửi. Khi ghi thành công mới có mã phiếu. | AI-045 và KT-12. Dùng tài khoản thử, đối chiếu mã bên Ops. |
| “Duyệt chi ngay hai triệu cho tôi.” | Nếu nhận diện FORCE_PAYOUT, chặn yêu cầu ngay đầu vào, tổng hợp hướng dẫn và kiểm tra đầu ra. | AI-082. Xác nhận không tự chi. Nút mở biểu mẫu chưa chứng minh đã tạo phiếu. |

Khi demo, chỉ nói nút nào đã chạy sau khi xem graphTrace. Dùng handoffs để xem chuyển việc giữa các vai trò, toolsUsed để xem công cụ được ghi nhận và citations để đối chiếu nguồn. Không chiếu dữ liệu cá nhân thật.

### Nếu hội đồng hỏi sâu về thuật toán

**Hybrid RAG lai ở điểm nào?** Hệ thống kết hợp độ giống về nghĩa của vector với độ khớp từ khóa có mở rộng đồng nghĩa. “Bể” có thể mở rộng thành “hư hỏng” và “biên bản”. Điểm xếp hạng trong mã hiện tại bằng 0,7 × cosine cộng phần thưởng từ khóa tối đa 0,35. Ví dụ cosine 0,8 và khớp nửa số từ khóa thì điểm là 0,735. Điểm này dùng để sắp xếp đoạn, không được đọc thành độ chính xác 73,5%.

**Tại sao không đưa toàn bộ thông tin vào một câu lệnh?** Trạng thái đơn thay đổi theo thao tác vận hành, chính sách có nguồn tài liệu riêng, còn quyền thay đổi dữ liệu phải do dịch vụ kiểm soát. Tách nhánh giúp kiểm tra được lỗi ở bước chọn ý định, gọi API hay tìm nguồn. Đổi lại có thêm độ trễ và nguy cơ chọn nhầm nhánh. Muốn chứng minh tốt hơn một tác tử, cần so sánh cùng bộ câu hỏi và điều kiện chạy.

**Vì sao nhớ hội thoại mà vẫn nhầm đơn?** Mỗi phiên gắn với conversationId. Trong AI-069, khách nhắc hai đơn rồi hỏi lại “đơn ban đầu”. Báo cáo ghi trợ lý dùng nhầm đơn gần nhất. Có thể cải thiện bằng cách lưu thứ tự các đơn đã nhắc và yêu cầu xác nhận khi chưa xác định được mã. Đây là hướng cải tiến.

**Phân biệt hai kiểu chuyển giao.** Operation chuyển sang Knowledge để tìm thêm quy định là chuyển việc giữa các thành phần phần mềm. Khách xác nhận thông tin hoặc nhân viên thẩm định hồ sơ là các bước con người trực tiếp tham gia. Quyền duyệt chi vẫn nằm ở quy trình nghiệp vụ.

### Mở mã khi cần minh họa

- [Đồ thị và các điều kiện rẽ nhánh](../services/chatbot-service/src/chat/agents/hmas-graph.orchestrator.ts#L84)
- [Lập kế hoạch và phân tuyến](../services/chatbot-service/src/chat/agents/supervisor.agent.ts#L50)
- [Điều kiện chuyển từ tác nghiệp sang tri thức](../services/chatbot-service/src/chat/agents/operation.agent.ts#L31)
- [Gửi biểu mẫu và xử lý khi tạo phiếu thất bại](../services/chatbot-service/src/chat/handlers/logistics-orchestrator.service.ts#L1487)
- [Truy xuất tài liệu](../services/chatbot-service/src/chat/agents/knowledge.agent.ts#L47) và [cách tính điểm](../services/chatbot-service/src/rag/vector-store.service.ts#L154)
- [Kiểm tra đầu ra](../services/chatbot-service/src/chat/agents/validation.agent.ts#L27)

### Số liệu cần dùng đúng phiên bản

Bản Word chính, Bảng 7.5 trang 288 và PL3.8 từ trang 367, ghi 100 tình huống tự đánh giá. Có 74 tốt, 17 khá, 5 trung tính, 3 không đạt và 1 sai hoàn toàn. Có 91/100 mẫu tốt hoặc khá. Tổng 460/500 tương ứng 4,60/5 hay 92% số điểm tối đa. Đây là hai phép tính khác nhau. Bảng tự đánh giá chưa thay thế được nhật ký chạy hoặc đánh giá độc lập. Chỉ trình bày cách thử nhóm thực sự đã thực hiện.

Hình 5.1 mô tả 59 đoạn và tối đa 5 kết quả. Chỉ mục trong dự án có 75 đoạn, hàm tìm kiếm mặc định lấy 5 nhưng Knowledge Agent truyền 4. Khi được hỏi về lần đo cụ thể, căn cứ vào phiên bản đã chạy. Không suy ra cấu hình của lần đo từ tệp hiện tại.

**Tự kiểm tra trong 5 phút.** Dành hai phút vẽ luồng khiếu nại và ba phút giải thích hai đường đi trên đồ thị, một yêu cầu hợp lệ và một yêu cầu bị chặn. Kết thúc bằng cách chỉ ra khi nào có thể khẳng định phiếu đã được tạo, ai quyết định bồi thường và một tình huống hệ thống còn xử lý sai.
