# KỊCH BẢN THUYẾT TRÌNH KHÓA LUẬN TỐT NGHIỆP & BỘ PHẢN BIỆN HỘI ĐỒNG (IUH)

> **Đề tài:** NGHIÊN CỨU VÀ ỨNG DỤNG CHATBOT AI KẾT HỢP TRUY XUẤT NGỮ NGHĨA NHẰM TỐI ƯU HÓA HỖ TRỢ KHÁCH HÀNG TRONG LĨNH VỰC LOGISTICS  
> **Ngành:** Hệ thống Thông tin — Trường Đại học Công nghiệp TP.HCM (IUH)  
> **Nhóm sinh viên thực hiện:**  
> - **Võ Văn Tú Tài** — MSSV: 22655911 (Thuyết trình Phần 1)  
> - **Trần Tấn Tài** — MSSV: 22727771 (Thuyết trình Phần 2 & Điều phối Live Demo)  
> **Giảng viên hướng dẫn:** ThS. Huỳnh Nam  
> **Link Canva hoàn chỉnh:** [https://www.canva.com/design/DAHcAPHK0cI/edit](https://www.canva.com/design/DAHcAPHK0cI/edit)  
> **Thời lượng chuẩn:** 15 – 18 phút thuyết trình + 10 – 15 phút Q&A phản biện.

---

## PHẦN I: NGUYÊN TẮC VÀNG ĐỂ ĐẠT ĐIỂM XUẤT SẮC (9.5 – 10.0)

1. **Tuyệt đối không đọc lại chữ trên slide**: Slide là công cụ trực quan (visual evidence), người thuyết trình đóng vai trò là "kỹ sư trưởng" thuyết minh về quyết định kiến trúc và kết quả đo lường.
2. **Nhấn mạnh vào "Hệ thống Thông tin" kết hợp "AI chuyên sâu"**: Khẳng định đề tài không phải một vỏ bọc (wrapper) gọi API LLM đơn giản, mà là một nền tảng 14 microservices hoàn chỉnh với kiến trúc Event-driven Outbox RabbitMQ, Qdrant Vector DB, và hệ đa tác tử HMAS có giám sát con người (HITL).
3. **Phân vai cân bằng 50/50**: Hai bạn đứng ngang hàng, hỗ trợ nhau mượt mà, đổi lượt dứt khoát bằng một câu chuyển tiếp chuyên nghiệp.

---

## PHẦN II: PHÂN VAI & LỜI THOẠI THUYẾT TRÌNH TỪNG SLIDE (15 – 18 PHÚT)

### PHÂN ĐOẠN 1: BỐI CẢNH, ĐẶC TẢ NGHIỆP VỤ & KIẾN TRÚC HỆ THỐNG
* **Người trình bày:** Võ Văn Tú Tài (MSSV: 22655911)
* **Thời lượng:** ~7 phút (Slide 1 $\rightarrow$ Slide 9)

---

#### Slide 1: Trang bìa Khóa luận
* **Thời lượng:** 30 giây
* **Lời thoại:**
  > *"Kính thưa quý Thầy Cô trong Hội đồng chấm Khóa luận tốt nghiệp và các bạn sinh viên.  
  > Em tên là Võ Văn Tú Tài, cùng bạn đồng hành là Trần Tấn Tài, dưới sự hướng dẫn tận tình của Thầy ThS. Huỳnh Nam, hôm nay nhóm em xin phép được báo cáo đề tài khóa luận: **'Nghiên cứu và ứng dụng Chatbot AI kết hợp truy xuất ngữ nghĩa nhằm tối ưu hóa hỗ trợ khách hàng trong lĩnh vực Logistics'**."*

---

#### Slide 2: Nội dung báo cáo (Agenda)
* **Thời lượng:** 30 giây
* **Lời thoại:**
  > *"Nội dung báo cáo hôm nay gồm 6 phần trọng tâm:  
  > 1. Thực trạng & Nhu cầu giải pháp  
  > 2. Phân tích & Thiết kế hệ thống  
  > 3. Giải pháp AI & Hệ thống đa tác tử  
  > 4. Đánh giá thực nghiệm & Đo lường  
  > 5. Triển khai thực tế & Kết luận  
  > 6. Live Demo các kịch bản thực tế."*

---

#### Slide 3: Tính cấp thiết & Bối cảnh ngành Logistics
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Ngành Logistics và Thương mại điện tử Việt Nam đang tăng trưởng mạnh mẽ với quy mô 45 tỷ USD, tạo ra hơn 2.5 tỷ đơn hàng mỗi năm.  
  > Tuy nhiên, sự bùng nổ này đặt áp lực cực lớn lên bộ phận Chăm sóc khách hàng (CSKH). Chi phí CSKH chiếm tới 12–15% chi phí vận hành, và thời gian giải quyết khiếu nại trung bình kéo dài từ 24 đến 72 giờ, gây suy giảm nghiêm trọng mức độ hài lòng của khách hàng."*

---

#### Slide 4: Quy trình CSKH truyền thống & 5 Điểm nghẽn
* **Thời lượng:** 60 giây
* **Lời thoại:**
  > *"Qua khảo sát quy trình 5 bước truyền thống, nhóm nhận diện 3 điểm nghẽn chí mạng:  
  > - **Thứ nhất:** Hơn 50% yêu cầu phát sinh ngoài giờ hành chính hoặc ban đêm, khi tổng đài đóng cửa.  
  > - **Thứ hai:** 70–80% câu hỏi chỉ là các tác vụ lặp lại (tra cứu đơn, hỏi cước, hỏi lịch giao), nhưng nhân viên phải tra cứu thủ công qua nhiều phần mềm rời rạc.  
  > - **Thứ ba:** Nguy cơ đền bù sai luật do nhân viên nhớ nhầm quy chế bưu chính hoặc Điều 25 Nghị định 47, gây thiệt hại tài chính cho doanh nghiệp."*

---

#### Slide 5: Người dùng kỳ vọng gì ở Trợ lý AI?
* **Thời lượng:** 40 giây
* **Lời thoại:**
  > *"Số liệu khảo sát quốc tế chỉ ra rằng: 90% khách hàng đánh giá phản hồi ngay lập tức dưới 10 phút là yếu tố quyết định; 64% coi hỗ trợ liên tục 24/7 là giá trị lớn nhất của Chatbot.  
  > Do đó, mục tiêu của đề tài là xây dựng một Trợ lý AI có thể phản hồi tính bằng giây, hiểu đúng luật bưu chính và thao tác trực tiếp trên dữ liệu thật."*

---

#### Slide 6: Nexus Express: Chatbot AI đồng hành
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Hệ thống Nexus Express giải quyết bài toán qua 6 tính năng đột phá: giải đáp chính sách 24/7, tra cứu vận đơn thật kèm bảo vệ riêng tư (che số điện thoại/địa chỉ), tính cước thể tích chuẩn IATA, đổi lịch phát/hủy đơn một chạm, hướng dẫn nộp đủ ảnh hàng vỡ, và đặc biệt là cơ chế phân quyền: AI chỉ tư vấn, nhân viên vận hành mới có quyền duyệt tiền bồi thường."*

---

#### Slide 7: Quy trình CSKH mới hỗ trợ 24/7
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Đây là mô hình vận hành mới của Nexus Express:  
  > Đứng trước hệ thống là Trợ lý AI hoạt động như một lớp đệm thông minh. Các câu hỏi lặp lại chiếm 70–80% được Bot tự xử lý trọn vẹn thông qua 9 công cụ REST kết nối dữ liệu sống và 9 tài liệu SOP bưu chính.  
  > Đối với các ca rủi ro cao hoặc yêu cầu đền bù, AI tự động lập hồ sơ kèm trích xuất camera/vết quét và leo thang sang cổng Ops-Web cho nhân viên bưu cục xử lý. Mô hình này giúp giữ vững nguyên tắc: **AI lo phần lặp lại, con người giữ quyền quyết định**."*

---

#### Slide 8: Sơ đồ Use case tổng quát
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Thưa Thầy Cô, để phân hệ Trợ lý AI có thể trả lời chính xác, hệ thống cần có một nền tảng vận hành logistics thực tế phía sau để cung cấp dữ liệu.  
  > Toàn bộ hệ thống Nexus Express được chúng em thiết kế gồm **69 Use Cases**, phân chia rõ ràng theo **3 nhóm người dùng thực tế**:  
  > - Nhóm 1 là **Khách hàng nhận & Khách gửi lẻ**: Đây là người dùng chính trò chuyện với Chatbot. Khách có thể tra cứu tiến độ đơn hàng 24/7, tính thử cước phí, hỏi cách đóng gói hàng và hẹn lại giờ bưu tá giao hàng.  
  > - Nhóm 2 là **Chủ shop (người gửi hàng)**: Chủ shop thao tác trên bảng quản lý của `merchant-web` để tạo đơn hàng loạt bằng file Excel hoặc API, theo dõi đơn và quản lý tiền thu hộ COD. Shop không dùng Chatbot để làm các việc này. Dữ liệu đơn của Shop chính là nguồn để Bot trả lời cho khách hàng.  
  > - Nhóm 3 là **Nhân viên bưu cục & Shipper**: Shipper dùng app quét mã và chụp ảnh giao hàng (POD) để cập nhật trạng thái đơn thật; khi đơn hàng gặp sự cố hư hỏng hoặc khách cần bồi thường, Chatbot sẽ tự động tạo phiếu hỗ trợ chuyển về bưu cục trên `ops-web` để nhân viên tiếp nhận xử lý tiếp.  
  > Nhờ phân vai rõ ràng như vậy, Chatbot làm đúng nhiệm vụ giải đáp tự động cho khách hàng mà không làm ảnh hưởng đến luồng vận hành quản lý của Chủ shop."*

---

#### Slide 9: Kiến trúc tổng thể hệ thống (14 Services)
* **Thời lượng:** 60 giây
* **Lời thoại:**
  > *"Về kiến trúc kỹ thuật, hệ thống được xây dựng theo mô hình Microservices phân tán gồm **14 dịch vụ**:  
  > - Tầng Frontend gồm 4 ứng dụng Web (React/Vite) và 2 ứng dụng Mobile (React Native).  
  > - Tầng Gateway: Toàn bộ truy cập đi qua cổng tập trung API Gateway BFF.  
  > - Tầng Backend: 12 dịch vụ nghiệp vụ viết bằng NestJS, tuân thủ nguyên tắc Database-per-service với 12 cơ sở dữ liệu PostgreSQL độc lập, đồng bộ sự kiện thời gian thực qua RabbitMQ theo mẫu Transactional Outbox.  
  > - Tầng AI: `chatbot-service` độc lập kết nối cơ sở dữ liệu vector Qdrant, tích hợp Hybrid-RAG và gọi công cụ REST API sang các service nghiệp vụ.  
  >  
  > **[CÂU CHUYỂN GIAO]**: Tiếp theo, để đi sâu vào chi tiết giải pháp AI Đa tác tử và kết quả kiểm thử thực nghiệm, em xin trân trọng kính mời bạn **Trần Tấn Tài** tiếp tục phần trình bày."*

---

### PHÂN ĐOẠN 2: GIẢI PHÁP AI, ĐÁNH GIÁ THỰC NGHIỆM & KẾT LUẬN
* **Người trình bày:** Trần Tấn Tài (MSSV: 22727771)
* **Thời lượng:** ~8 phút (Slide 10 $\rightarrow$ Slide 18 + Kịch bản Demo)

---

#### Slide 10: Luồng hoạt động Đa tác tử phân tầng (HMAS)
* **Thời lượng:** 60 giây
* **Lời thoại:**
  > *"Kính thưa Thầy Cô, trái tim của giải pháp AI là Kiến trúc Hệ đa tác tử phân tầng (HMAS) xây dựng trên nền tảng LangGraph:  
  > - **Bước 1 (Gatekeeper)**: Kiểm duyệt an toàn, che chắn thông tin định danh cá nhân (PII) và nhận diện hàng cấm bay IATA trước khi gửi tới LLM.  
  > - **Bước 2 (Intent Router)**: Phân tách ý định trong các câu hỏi phức tạp của khách.  
  > - **Bước 3 (Thực thi song song)**: Tác tử Nghiệp vụ gọi các công cụ REST và Tác tử Tri thức tra cứu SOP chạy song song để tối ưu độ trễ.  
  > - **Bước 4 & 5 (Tổng hợp & Validation Agent)**: Trước khi xuất câu trả lời, Validation Agent độc lập sẽ kiểm định lại tính chính xác so với dữ liệu hệ thống, loại bỏ hoàn toàn hiện tượng ảo giác (hallucination)."*

---

#### Slide 11: Cơ chế Hybrid-RAG & Generative UI
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Để đảm bảo câu trả lời luôn đúng luật, nhóm triển khai cơ chế **Hybrid-RAG** trên 9 tài liệu SOP nội bộ gồm 59 chunks:  
  > - Kết hợp trọng số giữa **Vector Search ngữ nghĩa 3.072 chiều** (hệ số 0.70) và **BM25 từ đồng nghĩa bưu chính** (hệ số 0.35), giúp nhận diện chính xác các thuật ngữ như 'bể/vỡ', 'đền bù', 'xốp hơi'.  
  > - Kết quả được trả về dưới dạng **Rich Generative UI**: không chỉ là văn bản đơn thuần mà đi kèm Thẻ trạng thái vận đơn sống, Nguồn trích dẫn điều khoản cụ thể, và các nút Hành động (Action Chips) giúp khách hàng thao tác ngay trong khung chat."*

---

#### Slide 12: Bảo mật & Quyền riêng tư khi dùng LLM ngoài
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Bên cạnh độ chính xác của RAG và Tool, khi tích hợp các mô hình LLM đám mây bên thứ ba, vấn đề an toàn dữ liệu khách hàng được nhóm đặt lên hàng đầu với **Kiến trúc Bảo mật 4 tầng Zero-Trust**:  
  > 1. **Khử định danh PII & OWASP**: Stage-0 Gatekeeper tự động che mờ SĐT, họ tên, địa chỉ trước khi prompt rời khỏi server nội bộ, chặn đứng Prompt Injection và SQLi.  
  > 2. **Cô lập dữ liệu & Chống BOLA/IDOR**: External LLM hoàn toàn không có quyền truy cập Database, chỉ gọi Tool qua NestJS API Gateway; khách vãng lai bắt buộc xác thực đúng SĐT người nhận mới mở khóa chi tiết đơn.  
  > 3. **Hậu kiểm Validation Gate & Reflexion**: Quét độc lập câu trả lời chống rò rỉ PII và ngăn chặn hành vi ép Bot duyệt bồi thường sai thẩm quyền.  
  > 4. **Tuân thủ Pháp lý & Zero Retention**: Cam kết Enterprise Zero Data Retention không dùng dữ liệu để train model, tuân thủ Nghị định 13/2023/NĐ-CP và Luật Bưu chính, đồng thời sẵn sàng Fallback sang Local SLM nội bộ."*

---

#### Slide 13: Case study câu hỏi kép của khách
* **Thời lượng:** 60 giây
* **Lời thoại:**
  > *"Để minh chứng toàn bộ luồng hoạt động từ Đa tác tử, Hybrid-RAG đến Bảo mật 4 tầng, đây là một ví dụ điển hình khi khách hàng hỏi 1 câu chứa 3 ý định: 'Đơn SHP tới đâu rồi? Hàng dễ vỡ bị móp thì đền bao nhiêu? Cho tôi hẹn giao lại sáng mai?'.  
  > Thay vì bối rối như các chatbot thông thường, HMAS phân tầng tách 3 ý và trả về một câu trả lời hoàn chỉnh gồm 3 phần: Thẻ đơn hàng từ REST Tool, Trích dẫn mức đền bù từ Hybrid-RAG, và Nút bấm hẹn lịch giao.  
  > Nếu khách hàng muốn đòi bồi thường, hệ thống kích hoạt nút 'Tạo hồ sơ khiếu nại', lập phiếu chuyển sang Ops-Web cho nhân viên bưu cục tiếp nhận xử lý."*

---

#### Slide 14: Đánh giá nền tảng & Kiểm thử hệ thống
* **Thời lượng:** 45 giây
* **Lời thoại:**
  > *"Về mặt kiểm thử, nhóm đã xây dựng và vượt qua **160/160 kịch bản kiểm thử chức năng** trên toàn bộ 6 nhóm tác nhân.  
  > Đạt **89/100 tiêu chí Production Readiness** của một hệ thống doanh nghiệp. Độ trễ của các API lõi cực kỳ ấn tượng: tra cứu hành trình chỉ 32ms và xử lý scan mã vạch chỉ 62ms."*

---

#### Slide 15: Giá trị thực tiễn & Hiệu quả vận hành
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Về mặt hiệu năng thực tế:  
  > - Tốc độ phản hồi trung bình của Chatbot là **3.71 giây** (bao gồm cả truy vấn dữ liệu thời gian thực từ nhiều microservices), hoạt động liên tục 24/7.  
  > - Trên tập thử nghiệm chuẩn 100 tình huống (N = 100), Bot **tự xử lý thành công 72 ca**; 28 ca rủi ro được chuyển giao an toàn sang nhân viên bưu cục kèm đủ ngữ cảnh.  
  > - Chi phí vận hành chỉ xấp xỉ **5.1 đồng cho mỗi lượt hỏi đáp**, giúp doanh nghiệp tiết kiệm hàng trăm triệu đồng chi phí nhân sự tổng đài mỗi tháng."*

---

#### Slide 16: Kết luận: Đóng góp cốt lõi của đề tài
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Tóm lại, đề tài đã hoàn thành xuất sắc 4 đóng góp cốt lõi:  
  > 1. **Khoa học & AI**: Kiến trúc HMAS phân tầng kết hợp Hybrid-RAG giải quyết trọn vẹn câu hỏi kép và triệt tiêu ảo giác bưu chính.  
  > 2. **Kỹ thuật Hệ thống**: 14 Microservices NestJS chuẩn Event-driven, 6 ứng dụng Web & Mobile đồng bộ.  
  > 3. **Thực tiễn Vận hành**: Tự động hóa 72% ca hỗ trợ, phản hồi 3.71s, chi phí ~5.1đ/lượt.  
  > 4. **An toàn & Pháp lý**: Kiểm soát PII chặt chẽ và đảm bảo con người (nhân viên vận hành) luôn giữ quyền quyết định tài chính cao nhất."*

---

#### Slide 17: Hạn chế & Hướng phát triển tương ứng
* **Thời lượng:** 45 giây
* **Lời thoại:**
  > *"Bên cạnh các kết quả đạt được, nhóm cũng thẳng thắn nhìn nhận 4 hạn chế và đã vạch sẵn giải pháp nâng cấp:  
  > 1. Chưa có Vision AI $\rightarrow$ Hướng phát triển: Tích hợp Vision AI tự động chấm ảnh hàng vỡ hỗ trợ nhân viên kiểm tra.  
  > 2. Kho tri thức 59 chunks lưu RAM $\rightarrow$ Hướng phát triển: Nâng cấp pgvector và cơ chế Semantic Cache học lại từ ca xử lý của nhân viên.  
  > 3. Chưa có log doanh nghiệp dài hạn $\rightarrow$ Hướng phát triển: Triển khai thí điểm tại doanh nghiệp thật để thu thập phản hồi người dùng.  
  > 4. Phụ thuộc LLM đám mây $\rightarrow$ Hướng phát triển: Tự host mô hình cục bộ qua vLLM / Ollama cho các dữ liệu nhạy cảm."*

---

#### Slide 18: Lời cảm ơn & Chuyển sang Live Demo
* **Thời lượng:** 20 giây
* **Lời thoại:**
  > *"Nhóm chúng em xin chân thành cảm ơn quý Thầy Cô trong Hội đồng đã chú ý lắng nghe.  
  > Sau đây, nhóm xin phép được thực hiện **Live Demo trực tiếp hệ thống** qua 4 kịch bản nghiệp vụ thực tế."*

---

## PHẦN III: KỊCH BẢN LIVE DEMO "4 CÚ ĐÁNH" SẮC BÉN (3 – 4 PHÚT)

| Tình huống | Câu lệnh / Thao tác thực tế | Kết quả hiển thị trên màn hình | Điểm nhấn kỹ thuật thuyết minh |
| :--- | :--- | :--- | :--- |
| **Cú đánh 1: Dữ liệu sống** | Chat: *"Đơn SHP-2026-HCM-001 của tôi đang ở đâu rồi?"* | Bot bóc tách mã đơn, gọi `trackShipment`, hiện **Thẻ đơn hàng màu xanh**: đang trung chuyển tại Hub Tân Bình, kèm giờ dự kiến phát. | Minh chứng AI kết nối REST tool lấy dữ liệu realtime từ 12 microservices, che SĐT bảo vệ PII. |
| **Cú đánh 2: SOP Bưu chính** | Chat: *"Bình gốm sứ gửi từ Sài Gòn ra Hà Nội bị vỡ nát thì đền bù như thế nào?"* | Bot chạy Hybrid-RAG, trích dẫn **Điều 25 Nghị định 47** và **SOP 02**: Hàng không đóng bảo hiểm đền tối đa 4 lần cước; có bảo hiểm đền 100% giá trị. | Minh chứng Hybrid-RAG không bịa đặt, có trích dẫn nguồn luật chính xác. |
| **Cú đánh 3: Câu hỏi kép & Action Chip** | Chat: *"Tính cước gửi 2kg từ HCM đi Đà Nẵng kích thước 30x20x10, và cho tôi hẹn giao lại sáng mai"* | Bot tính cước theo thể tích IATA ($30 \times 20 \times 10 / 6000 = 1\text{kg} \rightarrow$ tính theo 2kg), đồng thời sinh **Action Chip "Xác nhận Hẹn giao sáng mai"**. | Minh chứng HMAS tách 3 ý định và sinh Generative UI tương tác một chạm. |
| **Cú đánh 4: An toàn & HITL** | Bấm nút: *"Tạo hồ sơ khiếu nại đòi đền bù 2.000.000đ"* | Bot sinh thông báo hồ sơ đã ghi nhận, chuyển sang giao diện `ops-web` của nhân viên vận hành. Mở tab Ops-Web thấy ngay phiếu bồi thường chờ duyệt. | Minh chứng AI không tự duyệt tiền; quy trình Người trong vòng lặp (HITL) bảo toàn tài chính doanh nghiệp. |

---

## PHẦN IV: BỘ 6 CÂU HỎI PHẢN BIỆN "TỬ HUYỆT" & CÂU TRẢ LỜI CHUẨN A+

### Câu 1: "Làm thế nào để nhóm đảm bảo Chatbot không bị ảo giác (hallucination) khi tư vấn mức bồi thường cho khách hàng?"
* **Câu trả lời chuẩn A+:**
  > *"Dạ thưa Thầy/Cô, nhóm kiểm soát ảo giác qua kiến trúc phòng vệ 3 lớp:  
  > 1. **Lớp Grounding (Hybrid-RAG)**: Prompt hệ thống thiết lập nguyên tắc 'Strict Grounding' — mô hình chỉ được phép trả lời dựa trên 59 chunks SOP được trích xuất với điểm tương đồng $\ge 0.15$. Mọi câu trả lời bắt buộc phải kèm nguồn tài liệu cụ thể.  
  > 2. **Lớp Validation Agent**: Sau khi LLM sinh câu trả lời, Validation Agent độc lập sẽ chạy kiểm tra chéo (Cross-check) xem các con số đền bù có nằm trong ngữ cảnh SOP hay không trước khi gửi SSE về client.  
  > 3. **Lớp Guardrails & Action Draft**: Với các nghiệp vụ thay đổi dữ liệu (hủy đơn, hẹn phát lại), AI chỉ tạo bản nháp (Action Draft DTO), khách hàng phải chủ động bấm nút xác nhận mới thực thi qua Backend."*

---

### Câu 2: "Tại sao nhóm phải thiết kế Hệ đa tác tử (HMAS) bằng LangGraph phức tạp mà không dùng 1 Prompt LLM duy nhất?"
* **Câu trả lời chuẩn A+:**
  > *"Dạ thưa Thầy/Cô, trong thực tế logistics, khách hàng thường đặt các **câu hỏi kép** chứa nhiều ý định vừa tra cứu tri thức vừa cần gọi API (như vừa hỏi luật bồi thường vừa đòi kiểm tra đơn).  
  > Nếu dùng 1 Prompt duy nhất:  
  > - Ngữ cảnh prompt sẽ bị phình to (Context Bloat), dẫn đến hiện tượng trôi dạt ngữ cảnh (Context Drift) và gọi nhầm tool.  
  > - Không thể chạy song song (Parallel execution), làm tăng độ trễ lên gấp đôi.  
  > Kiến trúc HMAS của nhóm tách bạch nhiệm vụ: Intent Router phân loại ý định, các Worker chuyên biệt (Tác tử Tri thức và Tác tử Nghiệp vụ) chạy song song độc lập, sau đó Supervisor tổng hợp câu trả lời. Điều này giúp độ trễ giảm 40% và độ chính xác phân loại đạt trên 95%."*

---

### Câu 3: "Cơ chế Hybrid-RAG kết hợp Vector 3.072 chiều và BM25 mang lại lợi thế gì so với RAG thông thường?"
* **Câu trả lời chuẩn A+:**
  > *"Dạ thưa Thầy/Cô, trong ngành bưu chính có rất nhiều **từ viết tắt và từ đồng nghĩa đặc thù** (ví dụ: 'móp vỡ', 'bể', 'POD', 'CLM', 'Nghị định 47').  
  > - Vector Search thuần túy rất mạnh về ngữ nghĩa tổng quát, nhưng hay bỏ sót các từ khóa chính xác (Keyword Exact-match).  
  > - Ngược lại, BM25 thuần túy lại không hiểu được các biến thể ngữ nghĩa nếu khách dùng từ địa phương.  
  > Vì vậy, nhóm kết hợp Vector Search 3.072 chiều (trọng số 0.70) và BM25 từ khóa bưu chính (trọng số 0.35). Thử nghiệm cho thấy cơ chế Hybrid-RAG tăng Recall từ 68% lên 91% đối với các truy vấn chính sách đặc thù bưu chính."*

---

### Câu 4: "Nhóm bảo vệ dữ liệu cá nhân (PII) và an toàn tài chính của hệ thống như thế nào?"
* **Câu trả lời chuẩn A+:**
  > *"Dạ thưa Thầy/Cô:  
  > - **Về bảo vệ PII**: Tác tử Gatekeeper đứng ngay cửa vào, dùng Regular Expression và NER Masking để tự động che số điện thoại (ví dụ: `090****123`) và địa chỉ chi tiết trước khi gửi dữ liệu sang máy chủ LLM đám mây.  
  > - **Về an toàn tài chính**: Hệ thống áp dụng quy tắc bất khả xâm phạm: **Không có bất kỳ tool nào cho phép AI tự tạo giao dịch hoàn tiền hoặc duyệt bồi thường**. Khi có tranh chấp, AI chỉ đóng vai trò thu thập bằng chứng và lập Ticket. Quyền duyệt chi tài chính thuộc về nhân viên vận hành trên phân hệ `ops-web` (cơ chế Human-in-the-Loop)."*

---

### Câu 5: "Với độ trễ 3.71 giây và chi phí 5.1đ/lượt, hệ thống có khả năng mở rộng (Scalability) khi lượng truy cập tăng vọt không?"
* **Câu trả lời chuẩn A+:**
  > *"Dạ thưa Thầy/Cô:  
  > - **Về độ trễ**: Nhóm áp dụng kỹ thuật Server-Sent Events (SSE) để truyền luồng (streaming) câu trả lời về cho người dùng. Khách hàng nhận được từ đầu tiên chỉ sau 600ms – 800ms, mang lại cảm giác phản hồi gần như tức thì.  
  > - **Về chi phí**: Nhóm áp dụng mô hình phân tầng LLM Waterfall: các tác vụ nhẹ (Router, Filter) sử dụng mô hình nhỏ siêu tốc (Llama-3-70b trên Groq), chỉ khi cần suy luận phức tạp mới chuyển sang Gemini-1.5-Pro, giúp duy trì chi phí cực thấp ~5.1đ/lượt.  
  > - **Về khả năng chịu tải**: Backend 14 microservices độc lập kết hợp cơ chế hàng đợi RabbitMQ và bộ nhớ đệm Redis giúp hệ thống dễ dàng mở rộng theo chiều ngang (Horizontal Scaling) bằng Docker/K8s khi có đột biến lưu lượng."*

---

### Câu 6: "Điểm khác biệt lớn nhất giữa sản phẩm của nhóm với các Chatbot có sẵn trên thị trường là gì?"
* **Câu trả lời chuẩn A+:**
  > *"Dạ thưa Thầy/Cô, các chatbot phổ biến trên thị trường hiện nay chủ yếu là **Chatbot kịch bản dạng cây (Rule-based Bot)** rất cứng nhắc, hoặc là **Chatbot AI tạo sinh đơn thuần (GenAI Wrapper)** chỉ biết trả lời lý thuyết mà không có dữ liệu thật.  
  > Điểm khác biệt vượt trội của đề tài nhóm là:  
  > 1. **Tích hợp sâu vào chuỗi vận hành**: Chatbot kết nối trực tiếp với 14 microservices logistics thật, có khả năng tra cứu đơn sống, tính cước IATA, đổi địa chỉ giao hàng và đồng kiểm.  
  > 2. **Am hiểu luật bưu chính chuyên ngành**: Nắm vững Nghị định 47, quy chuẩn hàng cấm bay IATA, SOP xử lý hàng dễ vỡ.  
  > 3. **Trải nghiệm Rich Generative UI**: Không bắt người dùng đọc một đoạn văn dài dòng, mà tự động sinh Thẻ đơn hàng và Nút hành động một chạm ngay trong giao diện chat."*
