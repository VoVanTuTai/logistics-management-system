# Ôn bảo vệ khóa luận · Nexus Express · Nhóm 50

Nguồn duy nhất là [bản Word của nhóm 50](BaoCaoKLTN_Nhom50_TranTanTai_VoVanTuTai.docx). Các trang tham chiếu theo mục lục và danh mục hình, bảng của báo cáo. Lời đáp dưới đây đã được rút gọn để luyện nói.

## 1. Nghiệp vụ và phân tích hệ thống

> Khách nhận hàng bị vỡ. Từ lúc tiếp nhận phản ánh đến lúc quyết định bồi thường, ai làm gì?

**1. Vì sao nhóm chọn bài toán này?**

Trong khảo sát thăm dò, 92/120 người phản ánh phải chờ hỗ trợ lâu. Có 63/120 người gặp khó khăn khi hồ sơ thiếu chứng từ hoặc chưa được chuyển cho bộ phận thẩm định. Trợ lý giúp hỏi đủ thông tin và chuyển hồ sơ.

*Bảng PL1.3 · tr. 308*

**2. Hệ thống phục vụ những ai?**

Nhóm xác định 6 vai trò gồm khách vãng lai, khách cá nhân, chủ shop, bưu tá, nhân viên vận hành và quản trị viên. Từ nhu cầu của họ, nhóm đặc tả 69 ca sử dụng.

*Hình 4.1 · tr. 36*

**3. Một kiện hàng đi qua những bước nào?**

Shop tạo đơn. Bưu tá lấy hàng. Bưu cục quét từng kiện, gom theo tuyến và đóng bao. Nơi nhận quét, gỡ bao và phân công giao. Bưu tá lưu bằng chứng giao hàng.

*Hình 3.1–3.3 · tr. 27–30*

**4. Cước được tính thế nào?**

Hệ thống lấy số lớn hơn giữa cân thực và cân quy đổi (dài × rộng × cao theo cm, chia 6.000), rồi áp giá theo tuyến và gói dịch vụ. Ở AI-033, kiện 35 × 25 × 15 cm quy đổi ra 2,19 kg. Kiện nặng 3 kg nên tính theo 3 kg.

*Mục 3.4.1 · tr. 26  /  AI-033*

**5. Giao thất bại thì xử lý ra sao?**

Bưu tá ghi lý do và bằng chứng giao thất bại (NDR). Bưu cục phối hợp với shop để hẹn giao lại. Nếu đã thất bại 3 lần, khách từ chối hoặc shop yêu cầu hoàn, bưu cục xác nhận chuyển hoàn.

*Hình 3.4 · tr. 31*

**6. Thu hộ COD bằng tiền mặt khác VietQR ở đâu?**

Tiền mặt được tính vào công nợ ca của bưu tá cho đến khi nộp lại. Với VietQR, tiền về tài khoản công ty. Hệ thống nhận thông báo giao dịch từ SePay để xác nhận đã thu.

*Hình 3.5 · tr. 33*

**7. Hàng vỡ thì AI làm đến đâu?**

Trợ lý hỏi mã vận đơn, ảnh hoặc biên bản và giá trị hàng, rồi hỗ trợ lập phiếu. Nhân viên xem bằng chứng và lịch sử quét. Bộ phận QA kết luận trách nhiệm và mức bồi thường. AI không tự duyệt chi.

*Hình 3.6–3.7 · tr. 34–35*

**8. Em dùng các sơ đồ để giải thích việc gì?**

Với ca hỗ trợ qua chat, BPMN cho thấy khi nào AI chuyển cho nhân viên. Use Case nêu mục tiêu người dùng. Activity mô tả các bước và nhánh xử lý. Sequence thể hiện thứ tự trao đổi giữa các bên.

*Hình 3.7, 4.1, 4.16, 4.35 · tr. 35, 36, 121, 140*

**9. Domain Model và ERD khác nhau thế nào?**

Domain Model mô tả các khái niệm và quan hệ nghiệp vụ. ERD thể hiện bảng, khóa và liên kết dữ liệu. Ví dụ, trong CskhTickets, ticketCode phân biệt từng phiếu và shipmentCode liên kết phiếu với vận đơn.

*Hình 4.44–4.45 · tr. 156–157  /  Bảng 4.64 · tr. 223*

**Nếu hỏi về triển khai**

14 dịch vụ cùng 1 tiến trình phục vụ 4 cổng Web tạo thành 15 tiến trình PM2. Một cụm PostgreSQL chứa 12 cơ sở dữ liệu.

*Bảng 6.5–6.6 · tr. 273, 276*

**Nếu hỏi về kiểm thử**

Báo cáo ghi nhận 260/260 kịch bản chức năng và 15/15 kịch bản tích hợp đạt yêu cầu. Bộ 100 tình huống AI được chấm riêng.

*Bảng 7.1, 7.3 · tr. 281, 286*

## 2. Tác tử AI và kết quả kiểm thử

> Khách hỏi đơn đang ở đâu và nếu hàng vỡ thì được xử lý thế nào. Mỗi ý cần nguồn dữ liệu nào?

**10. Vì sao chia thành nhiều tác tử?**

Tra đơn cần dữ liệu hiện tại, còn tư vấn bồi thường cần quy định. Nhóm tách nhiệm vụ để chọn đúng nguồn cho từng ý và kiểm tra phản hồi trước khi gửi khách.

*Bảng 2.2 · tr. 18  /  Mục 2.6.2 · tr. 19*

**11. Bốn vai trò phối hợp thế nào trên LangGraph?**

Supervisor chọn nhánh. Operation gọi API lấy dữ liệu đơn. Nếu cần thêm quy định, Knowledge tìm tài liệu. Supervisor tổng hợp hai kết quả và Validation kiểm tra. Đồ thị có 6 nút vì có thêm bước kiểm tra đầu vào và Supervisor đảm nhiệm 2 bước.

*Hình 5.3 · tr. 253*

**12. Các tác tử chia sẻ dữ liệu và nhớ đơn thế nào?**

Trong một lượt, State giữ kết quả tra đơn, đoạn quy định và bản nháp để bước sau dùng tiếp. Qua nhiều lượt, ChatSession giữ ngữ cảnh để hiểu khách đang nói tới đơn nào.

*Bảng 4.71–4.72 · tr. 233–234*

**13. Vì sao chọn Hybrid RAG? Đã chứng minh tốt hơn chưa?**

Tìm theo nghĩa giúp hiểu cách khách diễn đạt. Từ khóa và từ đồng nghĩa giúp tìm các cụm như “thất lạc, bồi thường” khi khách nói “mất, đền”. Báo cáo đánh giá cả trợ lý nên chưa đủ căn cứ kết luận tìm kiếm lai tốt hơn tìm riêng bằng vector.

*Mục 5.1.2 · tr. 248  /  Bảng 7.5 · tr. 288*

**14. Kho quy định được chuẩn bị và cập nhật ra sao?**

Theo báo cáo, nhóm chia 9 tài liệu nội bộ thành 59 đoạn và lập chỉ mục vector. Hệ thống tìm theo nghĩa và từ khóa, gộp điểm rồi chọn tối đa 5 đoạn kèm nguồn. Khi quy định đổi, nhóm nạp lại tài liệu.

*Hình 5.1 · tr. 249  /  Bảng 5.1 · tr. 250*

**15. Trợ lý kiểm soát sai sót và quyền thao tác ra sao?**

Hệ thống kiểm tra quyền xem đơn, che thông tin cá nhân và rà lại bản nháp. Nếu cần, hệ thống cho sửa tối đa một lần. Với yêu cầu nhạy cảm, khách phải xác nhận hoặc chuyển nhân viên duyệt.

*Mục 5.3 · tr. 251–253  /  AI-072, AI-082*

**16. Em kiểm thử AI như thế nào?**

Nhóm thử thủ công 100 mẫu về quy định, tác nghiệp, hội thoại nhiều lượt, an toàn và câu hỏi ngoài phạm vi hoặc mơ hồ. Nhóm tự chấm từ 1 đến 5 theo mức hiểu đúng ý, đúng dữ liệu, an toàn và rõ ràng, đủ ý.

*Mục 7.2.2 · tr. 283–285  /  Bảng PL3.8 · từ tr. 367*

**17. Vì sao vừa có 91% vừa có 92%?**

Có 74 mẫu tốt và 17 mẫu khá, tức 91/100 mẫu. Tính điểm cả 5 mức thì tổng là 460/500, tương đương 4,60/5 hay 92% số điểm tối đa. Đây là hai cách tổng hợp cùng một bộ mẫu.

*Bảng 7.5 · tr. 288*

**18. Có trường hợp nào AI trả lời sai?**

Ở AI-069, khách nhắc hai mã rồi hỏi lại đơn ban đầu. Trợ lý lấy nhầm đơn gần nhất. Kiểm thử nội bộ cho thấy hạn chế khi đổi ngữ cảnh. Nhóm chưa có dữ liệu dài hạn để kết luận hiệu quả tại doanh nghiệp.

*Bảng PL3.8 · AI-069  /  Mục 8.3.3 · tr. 296*

**Nếu hỏi về dự phòng**

Báo cáo mô tả ba mức phục vụ. Groq xử lý chính, Gemini dự phòng. Nếu cả hai gián đoạn, hệ thống ghép dữ liệu hoặc đoạn quy định có sẵn vào mẫu trả lời.

*Mục 5.2.3 · tr. 251  /  AI-092–094*

**Nếu hỏi cách kiểm chứng**

Xem graphTrace để biết các nút đã chạy, handoffs để biết ai chuyển việc cho ai, toolsUsed để xem công cụ và citations để kiểm tra nguồn.

*Bảng 4.71 · tr. 233  /  Hình 5.3 · tr. 253*
