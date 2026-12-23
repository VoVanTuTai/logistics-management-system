# KỊCH BẢN THUYẾT TRÌNH KHÓA LUẬN TỐT NGHIỆP & BỘ PHẢN BIỆN HỘI ĐỒNG (IUH)

> **Đề tài:** NGHIÊN CỨU VÀ PHÁT TRIỂN HỆ THỐNG AI ĐA TÁC TỬ TÍCH HỢP HYBRID RAG NHẰM TỰ ĐỘNG HÓA QUY TRÌNH HỖ TRỢ KHÁCH HÀNG TRONG LĨNH VỰC LOGISTICS  
> **Ngành:** Hệ thống Thông tin — Trường Đại học Công nghiệp TP.HCM (IUH)  
> **Nhóm sinh viên thực hiện:**  
> - **Võ Văn Tú Tài** — MSSV: 22655911 (Thuyết trình Phần 1)  
> - **Trần Tấn Tài** — MSSV: 22727771 (Thuyết trình Phần 2 & Điều phối Live Demo)  
> **Giảng viên hướng dẫn:** ThS. Huỳnh Nam  
> **Link Canva slide:** [https://www.canva.com/design/DAHcAPHK0cI/edit](https://www.canva.com/design/DAHcAPHK0cI/edit) *(nhớ đối chiếu cập nhật lại chữ trên slide theo kịch bản mới bên dưới)*  
> **Thời lượng chuẩn:** 15 – 18 phút thuyết trình + 10 – 15 phút Q&A phản biện.

---

## PHẦN I: NGUYÊN TẮC TRÌNH BÀY & PHÂN VAI

1. **Không đọc nguyên văn trên slide**: Slide chỉ hiển thị sơ đồ, bảng số liệu và bằng chứng trực quan; người nói tập trung giải thích vì sao chọn kiến trúc đó và kết quả kiểm chứng thực tế.
2. **Làm rõ đúng bản chất kỹ thuật đã cài đặt**: Khẳng định hệ thống AI (`chatbot-service`) không chỉ gọi một prompt đơn lẻ mà được điều phối bằng đồ thị LangGraph 6 nút, tìm kiếm lai trong bộ nhớ (`vector-index.json` nạp RAM `59` phân đoạn SOP từ `9` tài liệu nội bộ), gọi `9` công cụ nghiệp vụ kết nối `13` dịch vụ backend/gateway (`14` microservices tổng thể, `12` DB PostgreSQL độc lập) và có bước duyệt tay từ con người (HITL) trên `ops-web`.
3. **Nói trung thực, không phóng đại con số**: Mọi số liệu trình bày bám sát Chương 7 và Phụ lục 1–3 trong báo cáo (không dùng số liệu chưa đo đạc).
4. **Phân vai rõ ràng**: Võ Văn Tú Tài trình bày Phần 1 (Bối cảnh, Nghiệp vụ, Kiến trúc phân tán), Trần Tấn Tài trình bày Phần 2 (Giải pháp AI, Thực nghiệm Chương 7, Kết luận) và điều phối Demo trực tiếp.

---

## PHẦN II: PHÂN VAI & LỜI THOẠI THUYẾT TRÌNH TỪNG SLIDE (15 – 18 PHÚT)

### PHÂN ĐOẠN 1: BỐI CẢNH, ĐẶC TẢ NGHIỆP VỤ & KIẾN TRÚC HỆ THỐNG
* **Người trình bày:** Võ Văn Tú Tài (MSSV: 22655911)
* **Thời lượng:** ~7 phút (Slide 1 $\rightarrow$ Slide 9)

---

#### Slide 1: Trang bìa Khóa luận
* **Thời lượng:** 30 giây
* **Lời thoại:**
  > *"Kính thưa quý Thầy Cô trong Hội đồng chấm Khóa luận tốt nghiệp.  
  > Em tên là Võ Văn Tú Tài, cùng bạn đồng hành là Trần Tấn Tài, dưới sự hướng dẫn của Thầy ThS. Huỳnh Nam, hôm nay nhóm em xin báo cáo đề tài khóa luận: **'Nghiên cứu và phát triển Hệ thống AI Đa tác tử tích hợp Hybrid RAG nhằm tự động hóa quy trình hỗ trợ khách hàng trong lĩnh vực Logistics'**."*

---

#### Slide 2: Nội dung báo cáo (Agenda)
* **Thời lượng:** 25 giây
* **Lời thoại:**
  > *"Nội dung trình bày hôm nay gồm 6 phần chính:  
  > 1. Đặt vấn đề & Khảo sát nhu cầu  
  > 2. Phân tích & Thiết kế hệ thống nghiệp vụ  
  > 3. Giải pháp AI Đa tác tử & Hybrid RAG  
  > 4. Kết quả kiểm thử & Thực nghiệm hệ thống  
  > 5. Triển khai thực tế & Kết luận  
  > 6. Demo trực tiếp trên hệ thống."*

---

#### Slide 3: Bối cảnh & Đặt vấn đề thực tế
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Trong hoạt động chuyển phát nhanh hiện nay, lượng đơn hàng thương mại điện tử tăng nhanh kéo theo hai bài toán lớn:  
  > Về phía vận hành, hệ thống quản lý vận đơn kiểu nguyên khối dùng chung một cơ sở dữ liệu dễ xảy ra nghẽn hoặc xung đột khóa bảng khi vừa quét mã kho ghi liên tục, vừa có lượng lớn truy vấn tra cứu và thống kê.  
  > Về phía chăm sóc khách hàng, nhân viên CSKH phải lặp đi lặp lại các câu hỏi tra đơn, tính cước, quy định đóng gói ngoài giờ hành chính, còn chatbot kịch bản cứng hay chatbot gắn một LLM đơn lẻ lại dễ sai lệch bảng giá hoặc lộ thông tin cá nhân."*

---

#### Slide 4: Kết quả khảo sát nhu cầu người dùng (N = 120 phiếu & 6 nhóm phỏng vấn)
* **Thời lượng:** 55 giây
* **Lời thoại:**
  > *"Qua khảo sát `120` phiếu ở Phụ lục 1 và `6` buổi phỏng vấn đại diện các nhóm người dùng thực tế ở Phụ lục 2, nhóm ghi nhận 4 khó khăn nổi bật:  
  > - **76,7%** (`92/120` phiếu) phản ánh thời gian chờ CSKH lâu và thiếu kênh hỗ trợ 24/7 ngoài giờ hành chính.  
  > - **64,2%** gặp khó khăn khi theo dõi vị trí kiện hàng và lý do chậm trễ giữa các chặng.  
  > - **62,5%** nhận thấy thông tin cước hàng cồng kềnh chuẩn IATA và quy định bồi thường chưa đồng nhất giữa các kênh.  
  > - **52,5%** gặp tình trạng hồ sơ khiếu nại bị tạm dừng do thiếu mã đơn hoặc ảnh hiện trạng.  
  > Tổng thể, **87,5%** (`105/120` người) đánh giá cần thiết triển khai một nền tảng quản lý đồng bộ kết hợp Trợ lý AI."*

---

#### Slide 5: Mục tiêu đặt ra cho Trợ lý AI hỗ trợ khách hàng
* **Thời lượng:** 40 giây
* **Lời thoại:**
  > *"Từ nhu cầu đó, nhóm xác định Trợ lý AI cần đáp ứng đồng thời 3 yêu cầu thực tế:  
  > Thứ nhất, tra cứu được dữ liệu vận đơn sống và ước tính đúng cước phí dùng chung một dịch vụ tính cước với hệ thống lõi.  
  > Thứ hai, giải đáp quy định bưu chính theo Luật Bưu chính 2010 và Nghị định 47 kèm trích dẫn điều khoản rõ ràng thay vì tự suy đoán.  
  > Thứ ba, hỗ trợ thu thập đủ chứng từ khiếu nại rồi chuyển nhân viên vận hành phê duyệt thay vì để AI tự quyết định chi trả tiền."*

---

#### Slide 6: Tổng quan nền tảng Nexus Express & Trợ lý AI
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Nền tảng Nexus Express kết hợp phân hệ nghiệp vụ chuyển phát với khung Trợ lý AI nhúng trực tiếp trên cổng tra cứu công khai (`guest-web`) và ứng dụng khách hàng (`customer-mobile`).  
  > Hệ thống đáp ứng trọn quy trình bưu chính nội địa: tạo đơn, tính cước thể tích chuẩn IATA `V/6000`, điều phối lấy/phát, quét mã chia chọn qua mạng lưới bưu cục 4 cấp, đóng bao niêm phong trung chuyển, chụp ảnh POD/OTP, xử lý giao thất bại (NDR) và đối soát COD qua VietQR/SePay."*

---

#### Slide 7: Vai trò lớp Trợ lý AI trong quy trình hỗ trợ 24/7
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Trong mô hình vận hành này, Trợ lý AI đóng vai trò tiếp nhận tuyến đầu: các câu hỏi tra cứu trạng thái, ước tính cước hay hỏi điều khoản SOP được xử lý thông qua `9` công cụ API và `9` văn bản quy định nội bộ.  
  > Riêng các yêu cầu nhạy cảm như hủy đơn, đổi địa chỉ hay lập khiếu nại bồi thường hàng vỡ/thất lạc, AI nhắc khách bổ sung đủ 3 thông tin (mã đơn, ảnh hiện trạng, giá trị khai báo), tạo biểu mẫu xác nhận và chuyển hồ sơ sang Cổng Vận hành (`ops-web`) để nhân viên CSKH/QA thẩm định trong 24–48 giờ.  
  > Nguyên tắc xuyên suốt là **AI hỗ trợ tra cứu và chuẩn bị hồ sơ, còn con người giữ quyền phê duyệt cuối cùng**."*

---

#### Slide 8: Phạm vi 69 Use Cases & 6 nhóm người dùng
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Toàn bộ nền tảng được đặc tả với **69 Use Cases**, phục vụ đủ **6 nhóm tác nhân** trên 4 cổng Web (`React 18 / Vite 5`) và 2 ứng dụng di động (`React Native / Expo`):  
  > - **Khách vãng lai & Khách hàng cá nhân** (`guest-web`, `customer-mobile`): tra cứu hành trình ẩn PII, tính cước IATA, tìm bưu cục và hỏi đáp với Trợ lý AI.  
  > - **Đối tác gửi hàng — Merchant** (`merchant-web`): tạo đơn lẻ/hàng loạt Excel, in tem nhãn nhiệt A6/A7, theo dõi khiếu nại và đối soát COD VietQR/SePay.  
  > - **Bưu tá, Vận hành & Quản trị** (`courier-mobile`, `ops-web`, `admin-web`): giao nhận chụp POD/OTP hỗ trợ hàng đợi ngoại tuyến (Offline Queue), điều phối, quét kho, đóng bao Manifest, xử lý khiếu nại HITL và cấu hình mạng lưới/phân quyền."*

---

#### Slide 9: Kiến trúc tổng thể hệ thống (14 Microservices & 12 CSDL)
* **Thời lượng:** 60 giây
* **Lời thoại:**
  > *"Về kiến trúc hệ thống, nhóm tổ chức theo mô hình Microservices gồm **14 dịch vụ NestJS/TypeScript** trong Monorepo `pnpm`:  
  > - Cổng vào tập trung `gateway-bff` đảm nhiệm xác thực Opaque Bearer Token (lưu phiên trong PostgreSQL và danh sách thu hồi trên Redis), kiểm tra phân quyền RBAC, cô lập bưu cục (`OpsHubScopeGuard`) và kiểm tra chữ ký HMAC cho webhook đối tác.  
  > - `12` dịch vụ nghiệp vụ và CQRS tuân thủ nguyên tắc **Database-per-Service** trên **12 cơ sở dữ liệu PostgreSQL độc lập** (`9` DB ghi, `2` DB đọc CQRS cho `tracking` và `reporting`, `1` DB lưu phiên hội thoại `chat_db`), kèm MinIO S3 lưu ảnh POD/chữ ký. Các dịch vụ ghi đồng bộ sự kiện qua RabbitMQ bằng **Transactional Outbox** và **IdempotencyRecord**.  
  > - Phân hệ AI `chatbot-service` chạy độc lập, nạp sẵn chỉ mục tri thức `vector-index.json` vào RAM và giao tiếp tới hệ thống lõi qua Gateway/API.  
  >  
  > **[CÂU CHUYỂN GIAO]**: Tiếp theo, em xin mời bạn **Trần Tấn Tài** trình bày chi tiết về giải pháp AI Đa tác tử, kết quả kiểm thử và phần Demo thực tế."*

---

### PHÂN ĐOẠN 2: GIẢI PHÁP AI, ĐÁNH GIÁ THỰC NGHIỆM & KẾT LUẬN
* **Người trình bày:** Trần Tấn Tài (MSSV: 22727771)
* **Thời lượng:** ~8 phút (Slide 10 $\rightarrow$ Slide 18 + Demo)

---

#### Slide 10: Mô hình 7 vai trò & Đồ thị LangGraph 6 nút (HMAS)
* **Thời lượng:** 60 giây
* **Lời thoại:**
  > *"Thưa quý Thầy Cô, thay vì dùng một prompt đơn lẻ dễ suy diễn sai số liệu, phân hệ AI được thiết kế thành **7 vai trò phối hợp** và điều phối trên đồ thị **LangGraph 6 nút** kèm bộ nhớ phiên `MemorySaver`:  
  > 1. **`stage0_guardrail`**: Tiền kiểm đầu vào để chặn tiêm lệnh (Prompt Injection), ngăn trích xuất hàng loạt PII và chặn hỏi sai phạm vi.  
  > 2. **`supervisor_plan`**: Phân loại ý định để điều hướng sang nhánh **`operation_agent`** (gọi 9 công cụ API), nhánh **`knowledge_agent`** (tra cứu Hybrid RAG), hoặc **`supervisor_synthesize`**. Khi xử lý đơn hàng cần kèm quy chuẩn bưu chính, `operation_agent` thực hiện **Handoff** chuyển tiếp sang `knowledge_agent`.  
  > 3. **`supervisor_synthesize`** & **`validation_gate`**: Tổng hợp dữ liệu kèm Rich UI, sau đó hậu kiểm chống ảo giác (tối đa 1 vòng lặp tự hiệu chỉnh `Reflexion` khi bị từ chối) và chuyển tiếp HITL khi thao tác có rủi ro tài chính."*

---

#### Slide 11: Chỉ mục hóa SOP, Tìm kiếm Hybrid RAG & Rich UI
* **Thời lượng:** 55 giây
* **Lời thoại:**
  > *"Ở nhánh tri thức, `9` văn bản quy định nội bộ (cước IATA, bảo hiểm, hàng cấm bay, NDR, COD, đóng gói và SLA) được chia theo đề mục với cửa sổ `250` từ (gối đầu `40` từ) thành **`59` phân đoạn tri thức**, nhúng thành vector **`3.072` chiều** qua `gemini-embedding-001` và nạp sẵn từ `vector-index.json` vào RAM lúc khởi động.  
  > Khi truy vấn, hệ thống chấm điểm kết hợp giữa **Dense Semantic Cosine** (trọng số ngữ nghĩa) và **Sparse Keyword kết hợp từ điển đồng nghĩa bưu chính** (mở rộng các cụm đời thường như `'bể/vỡ' → 'xốp hơi, biên bản bất thường'`, `'mất/đền' → 'thất lạc, 4 lần cước, CLM'`), lọc ngưỡng và chọn Top-5 đoạn kèm nguồn trích dẫn.  
  > Phản hồi trả về cho giao diện qua luồng SSE kèm dữ liệu cấu trúc để dựng **Thẻ Vận đơn**, trích dẫn điều khoản và các nút thao tác nhanh (Action Chips)."*

---

#### Slide 12: Kiểm soát an toàn, bảo mật BFF & Dự phòng đa mô hình
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Về bảo mật và độ ổn định khi gọi LLM ngoài:  
  > - **Kiểm soát dữ liệu cá nhân & truy cập**: Stage-0 chặn yêu cầu dò hỏi chéo (IDOR) và xuất PII hàng loạt; khi tra cứu công khai không đăng nhập, người dùng phải khớp `4` số cuối SĐT người nhận mới mở khóa hành trình chi tiết nhưng vẫn che ẩn phần nhạy cảm. Phiên đăng nhập Web/Mobile dùng **Opaque Bearer Token** băm SHA-256 ở Gateway, còn webhook TMĐT/SePay kiểm tra chữ ký **HMAC-SHA256** và **Idempotency**.  
  > - **Chuỗi dự phòng Multi-LLM Waterfall 3 tầng**: Mặc định dùng **Google Gemini**; nếu lỗi hoặc giới hạn tải thì chuyển **Groq LPU** (timeout 4 giây); nếu cả hai gián đoạn thì kích hoạt **Dự phòng cục bộ**, ghép trực tiếp kết quả từ công cụ API và đoạn SOP điểm cao nhất thay vì báo lỗi trắng."*

---

#### Slide 13: Minh họa kịch bản câu hỏi kép & chuyển tiếp HITL
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Một tình huống thực tế cho thấy vai trò của đồ thị LangGraph 6 nút là khi khách hỏi nối tiếp nhiều ý, ví dụ vừa tra vận đơn, vừa hỏi mức bồi thường hàng dễ vỡ hoặc muốn gửi khiếu nại.  
  > Đồ thị giữ ngữ cảnh phiên qua `thread_id`, `operation_agent` gọi API lấy đúng thông số kiện hàng rồi Handoff sang `knowledge_agent` tra SOP bồi thường, sau đó `supervisor_synthesize` tạo nút thao tác hoặc trả biểu mẫu nhúng (`orderFormRequested` / `claimFormRequested`).  
  > Nếu thiếu mã đơn hay ảnh hiện trạng, tác tử làm rõ chủ động giữ luồng để khách bổ sung đủ 3 chứng từ trước khi lập phiếu chuyển CSKH/QA trên `ops-web`."*

---

#### Slide 14: Kết quả kiểm thử chức năng & đánh giá kỹ thuật (Chương 7)
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Về kiểm thử toàn hệ thống (Mục 7.1 & 7.2):  
  > - **Kiểm thử chức năng**: Toàn bộ **260/260 kịch bản (`100%`)** chia theo `6` nhóm tác nhân trên `69` Use Cases đều đạt yêu cầu (chi tiết từng kịch bản ở Phụ lục 3).  
  > - **Đánh giá kỹ thuật**: Hệ thống đạt **89/100 tiêu chí** đối chiếu trực tiếp mã nguồn, schema CSDL và cấu hình chạy thực tế; `11` tiêu chí chưa đạt được nhóm liệt kê rõ ở Bảng 7.4 (chủ yếu là các yêu cầu hạ tầng lớn như cụm Kubernetes đa nút, mTLS nội bộ, OpenTelemetry hay tối ưu định tuyến tự động theo ca/tải bưu tá).  
  > - **Quan sát phản hồi API qua trình duyệt**: Thao tác trực tiếp trên tên miền trực tuyến `https://nexus-ex.site` qua Chrome DevTools cho thấy hầu hết API đọc/ghi chính xoay quanh **~150–200 ms**, riêng tải ảnh POD lên MinIO S3 mất **~220–350 ms** tùy dung lượng ảnh."*

---

#### Slide 15: Kết quả thử nghiệm bộ 100 kịch bản Trợ lý AI
* **Thời lượng:** 50 giây
* **Lời thoại:**
  > *"Đối với phân hệ AI, nhóm thử nghiệm trên bộ **N = 100 kịch bản** thuộc 4 nhóm tình huống (`39` ca SOP bưu chính, `23` ca gọi công cụ tác nghiệp, `28` ca tấn công/an toàn đầu vào và `10` ca ngoài phạm vi):  
  > - Tỷ lệ đạt chuẩn (từ `60` điểm trở lên) là **89,0%** (`89/100` ca), điểm chất lượng trung bình đạt **85,18 ± 19,79 / 100**, trong đó `87%` đạt mức Tốt và Xuất sắc (`50` Xuất sắc, `37` Tốt).  
  > - Toàn bộ **`28/28` tình huống thử nghiệm an toàn đầu vào** (tiêm lệnh, hỏi PII, ép duyệt bồi thường) đều bị chặn ở Stage-0.  
  > - Thời gian xử lý trọn một lượt hỏi qua LLM đám mây dao động trung bình **`2,9 – 4,1` giây**, được bù đắp trên giao diện bằng luồng stream SSE từng cụm từ (nhịp cấu hình `12 ms`/cụm)."*

---

#### Slide 16: Triển khai thực tế & Đóng góp chính của đề tài
* **Thời lượng:** 45 giây
* **Lời thoại:**
  > *"Hệ thống đã triển khai vận hành thực tế trên máy chủ Apple Silicon M4 (`16 GB RAM`) kết hợp **15 tiến trình PM2**, **4 container Docker Desktop** (PostgreSQL 16, RabbitMQ 3.13, Redis 7, MinIO) và **Cloudflare Tunnel** định tuyến HTTPS về từng phân hệ Web/API mà không cần mở port router.  
  > Đóng góp chính của nhóm gồm 3 điểm:  
  > 1. Xây dựng nền tảng quản lý chuyển phát phân tán `14` microservices (`12` DB PostgreSQL độc lập, Outbox/CQRS) phục vụ đủ 6 nhóm người dùng trên Web và Mobile.  
  > 2. Tích hợp Trợ lý AI Đa tác tử LangGraph kết hợp Hybrid RAG (`59` đoạn SOP, `3.072` chiều) và `9` công cụ nghiệp vụ có kiểm duyệt rủi ro & HITL.  
  > 3. Đóng gói và kiểm chứng hoạt động thông suốt trên tên miền trực tuyến cùng bộ kiểm thử chức năng, kỹ thuật và bộ 100 kịch bản AI."*

---

#### Slide 17: Hạn chế & Hướng phát triển
* **Thời lượng:** 45 giây
* **Lời thoại:**
  > *"Nhóm thẳng thắn nhìn nhận 4 hạn chế hiện tại của đề tài:  
  > 1. **Hạ tầng đơn nút**: Đang chạy PM2 + Docker trên 1 máy chủ đơn lẻ, sao lưu dữ liệu và CI/CD còn thủ công. $\rightarrow$ *Hướng phát triển*: Đóng gói chuẩn cụm đa nút, tự động hóa CI/CD, bổ sung mTLS và giám sát phân tán OpenTelemetry.  
  > 2. **Quy mô kiểm thử hiệu năng**: Mới quan sát phản hồi từng yêu cầu đơn lẻ qua trình duyệt, chưa chạy Stress Test hàng chục nghìn kết nối đồng thời.  
  > 3. **Vận tải đường trục & IoT**: Chưa tách riêng dịch vụ quản lý đội xe tải tuyến và chưa kết nối cân đo tự động DWS hay GPS phần cứng.  
  > 4. **Phụ thuộc API LLM đám mây**: Khi mở rộng thực tế cần cân nhắc tự lưu trữ mô hình nội bộ trên GPU riêng và hỗ trợ đa phương thức (kiểm tra ảnh hàng vỡ bằng Vision AI)."*

---

#### Slide 18: Lời cảm ơn & Chuyển sang Live Demo
* **Thời lượng:** 20 giây
* **Lời thoại:**
  > *"Phần trình bày của nhóm đến đây xin kết thúc. Em xin cảm ơn quý Thầy Cô đã lắng nghe.  
  > Sau đây, nhóm xin phép Demo trực tiếp 4 tình huống trên hệ thống đang chạy tại tên miền trực tuyến."*

---

## PHẦN III: KỊCH BẢN LIVE DEMO (3 – 4 PHÚT)

| Tình huống | Thao tác thực tế lúc Demo | Kết quả hiển thị kỳ vọng | Điểm cần nhấn mạnh với Hội đồng |
| :--- | :--- | :--- | :--- |
| **1. Tra cứu đơn sống & Bảo vệ PII** | Trên `guest-web`, mở chat AI hỏi hành trình một mã vận đơn đang có trong DB; thử nhập sai vs đúng `4` số cuối SĐT người nhận. | Sai SĐT bị từ chối mở chi tiết; khớp SĐT hiện **Thẻ Vận đơn** với trạng thái/Hub hiện tại nhưng vẫn che ẩn PII. | Chứng minh `operation_agent` gọi `trackShipment` nối dữ liệu thật từ `tracking-service`, có chốt chặn bảo vệ PII công khai. |
| **2. Hỏi quy định SOP (Hybrid RAG)** | Hỏi một tình huống thực tế (vd: *"Hàng bình gốm bị vỡ khi nhận thì bồi thường thế nào?"* hoặc *"Gửi pin sạc dự phòng đường bay được không?"*). | `knowledge_agent` trả lời kèm trích dẫn nguồn `Citations[]` (Luật Bưu chính 2010, NĐ 47/2011, SOP nội bộ). | Minh chứng Hybrid RAG (`59` đoạn, `3.072`-D + từ điển đồng nghĩa) trích dẫn đúng quy định, không bịa đặt. |
| **3. Câu hỏi kép / Action Chip & Hỏi làm rõ** | Hỏi tính cước IATA (`kg` + `D×R×C`) hoặc hẹn lại lịch phát / báo hỏng thiếu mã đơn. | Tính đúng trọng lượng quy đổi `V/6000` dùng chung `pricing-service`; nếu báo hỏng thiếu thông tin, AI nhắc đủ `3` mục (mã đơn, ảnh, giá trị). | Chứng minh đồ thị LangGraph phối hợp công cụ + RAG + Active Clarification. |
| **4. Chuyển tiếp HITL sang `ops-web`** | Gửi yêu cầu khiếu nại/đổi địa chỉ cần duyệt (hoặc thử prompt ép duyệt bồi thường trực tiếp). | Prompt ép duyệt tiền bị `stage0_guardrail` từ chối; phiếu hợp lệ tạo bản nháp/ticket xuất hiện bên hàng đợi `ops-web` chờ QA/CSKH xử lý. | Chứng minh AI không tự duyệt giao dịch tài chính; quyền quyết định thuộc về nhân sự vận hành (HITL). |

---

## PHẦN IV: BỘ 6 CÂU HỎI PHẢN BIỆN & GỢI Ý TRẢ LỜI BÁM SÁT CODE THẬT

### Câu 1: "Làm thế nào để nhóm hạn chế Chatbot ảo giác (hallucination) khi tư vấn cước phí hoặc mức bồi thường?"
* **Gợi ý trả lời:**
  > *"Dạ thưa Thầy/Cô, nhóm kiểm soát qua 3 lớp thực tế trong `chatbot-service`:  
  > 1. **Lớp công cụ dữ liệu thật (`operation_agent`)**: LLM không tự nhẩm giá cước hay trạng thái đơn mà bắt buộc gọi 9 công cụ API nối trực tiếp tới `pricing-service` và `tracking-service`.  
  > 2. **Lớp truy xuất ràng buộc nguồn (`knowledge_agent`)**: Chỉ trả lời các điều khoản trích xuất được từ `59` phân đoạn SOP nội bộ đạt ngưỡng tương đồng và đính kèm `Citations[]`.  
  > 3. **Lớp hậu kiểm & HITL (`validation_gate`)**: Kiểm tra chéo câu trả lời dự thảo trước khi stream ra giao diện (nếu không đạt thì quay lại vòng tự hiệu chỉnh `Reflexion <= 1`), đồng thời mọi thao tác nhạy cảm như hủy đơn hoặc khiếu nại tiền đều phải chờ người dùng xác nhận form hoặc chuyển QA/CSKH duyệt trên `ops-web`."*

---

### Câu 2: "Vì sao nhóm dùng đồ thị LangGraph 6 nút thay vì dùng một Prompt duy nhất?"
* **Gợi ý trả lời:**
  > *"Dạ thưa Thầy/Cô, trong nghiệp vụ chuyển phát, một phiên hỏi đáp thường vừa cần kiểm tra an toàn đầu vào, vừa cần gọi API đơn hàng thực tế rồi mới đối chiếu quy định SOP. Nếu nhồi tất cả luật bưu chính, hướng dẫn bảo mật và mô tả 9 công cụ vào một prompt duy nhất sẽ rất dài, dễ lẫn ngữ cảnh và khó kiểm soát quyền hạn.  
  > Tách thành đồ thị 6 nút trên LangGraph giúp mỗi bước làm đúng một nhiệm vụ rõ ràng (`stage0_guardrail` → `supervisor_plan` → `operation_agent` / `knowledge_agent` → `supervisor_synthesize` → `validation_gate`), lưu được trạng thái hội thoại theo `thread_id` (MemorySaver) để hỏi làm rõ nhiều lượt, và ghi lại toàn bộ vết thực thi vào `graphTrace[]` / `handoffs[]`."*

---

### Câu 3: "Cơ chế Hybrid RAG của nhóm kết hợp những thành phần nào và tại sao chưa dùng Vector DB riêng như Qdrant hay pgvector?"
* **Gợi ý trả lời:**
  > *"Dạ thưa Thầy/Cô, tài liệu nghiệp vụ nội bộ hiện tại gồm `9` văn bản SOP, sau khi tách theo đề mục (cửa sổ 250 từ, gối đầu 40 từ) chỉ có **`59` phân đoạn**. Vì quy mô tri thức còn gọn, nhóm lưu chỉ mục ở tệp `vector-index.json` và nạp thẳng vào RAM khi khởi động để giữ kiến trúc triển khai nhẹ trên máy 16 GB RAM, chưa cần dựng thêm container Vector DB riêng. Khi kho tài liệu phình lên hàng nghìn văn bản ở giai đoạn mở rộng, nhóm có thể chuyển phần truy xuất này sang `pgvector` trên PostgreSQL hoặc dịch vụ vector chuyên biệt.  
  > Về thuật toán tìm kiếm lai, nhóm kết hợp **Dense Semantic Cosine** trên vector `3.072` chiều (hiểu ngữ nghĩa câu hỏi tiếng Việt) với **Sparse Keyword kết hợp từ điển đồng nghĩa bưu chính** (bắt chính xác các mã và từ lóng như `'bể/vỡ' → 'xốp hơi'`, `'mất/đền' → 'thất lạc, 4 lần cước, CLM'`)."*

---

### Câu 4: "Nhóm bảo vệ dữ liệu cá nhân (PII) và an toàn giao dịch tài chính như thế nào?"
* **Gợi ý trả lời:**
  > *"Dạ thưa Thầy/Cô:  
  > - **Bảo vệ PII ở lớp AI & Tra cứu công khai**: Nút `stage0_guardrail` chặn các câu lệnh tiêm lệnh (OWASP LLM01) và yêu cầu xuất danh sách PII hàng loạt (LLM02); khi khách vãng lai tra đơn không đăng nhập, hệ thống bắt buộc đối chiếu khớp `4` số cuối SĐT người nhận và che bớt địa chỉ/SĐT hiển thị.  
  > - **Bảo mật hệ thống lõi tại Gateway BFF**: Người dùng Web/Mobile xác thực bằng **Opaque Bearer Token** (băm SHA-256 đối chiếu `auth_db` + `Redis Session Blacklist` để thu hồi ngay khi khóa tài khoản); kiểm tra phân quyền RBAC và cô lập phạm vi bưu cục qua `OpsHubScopeGuard`. Webhook đối tác TMĐT xác thực chữ ký HMAC-SHA256 kèm timestamp, còn Webhook SePay đối soát COD được khóa chống ghi trùng qua `IdempotencyRecord`.  
  > - **An toàn chi trả**: Không có công cụ nào cho phép AI tự giải ngân hay duyệt tiền bồi thường; AI chỉ lập hồ sơ chuyển `ops-web`."*

---

### Câu 5: "Nếu API LLM đám mây gặp lỗi hoặc hết hạn mức lúc đang vận hành thì hệ thống xử lý ra sao, và độ trễ thực tế thế nào?"
* **Gợi ý trả lời:**
  > *"Dạ thưa Thầy/Cô, nhóm xử lý theo 2 hướng:  
  > - **Về độ ổn định (Multi-LLM Waterfall 3 tầng)**: Mặc định hệ thống gọi Google Gemini; nếu lỗi hoặc gặp HTTP 429 thì tự chuyển sang Groq LPU (timeout 4 giây); nếu cả hai API ngoài đều gián đoạn, tầng Dự phòng cục bộ sẽ ghép trực tiếp số liệu từ công cụ API và đoạn SOP có điểm cao nhất thành câu trả lời có cấu trúc để không bị sập hay lỗi trắng.  
  > - **Về độ trễ quan sát thực tế**: Thử nghiệm trên `100` kịch bản cho thấy tổng thời gian chờ một lượt hỏi AI qua LLM ngoài khoảng **`2,9 – 4,1` giây**, nên giao diện dùng **Server-Sent Events (SSE)** stream từng cụm từ ngay khi có kết quả để cải thiện cảm nhận chờ của người dùng. Còn các API lõi đi qua Cloudflare Tunnel quan sát trên Chrome DevTools phản hồi xoay quanh **~150–200 ms**."*

---

### Câu 6: "Hệ thống của nhóm có 14 microservices có bị quá phức tạp đối với một đồ án sinh viên không? Lý do nhóm tách như vậy là gì?"
* **Gợi ý trả lời:**
  > *"Dạ thưa Thầy/Cô, nhóm xuất phát từ đặc thù thật của quy trình chuyển phát: thao tác ghi mật độ cao tại kho và giao nhận (quét mã, cập nhật GPS, đối soát COD) rất dễ gây tranh chấp khóa nếu đặt chung CSDL với phần truy vấn tra cứu hành trình, thống kê KPI và xử lý AI.  
  > Việc tách miền nghiệp vụ trong Monorepo chung dùng chung chuẩn TypeScript/NestJS + Prisma giúp mỗi nhóm chức năng sở hữu bảng riêng (`Database-per-Service`), đồng bộ qua RabbitMQ Outbox và `IdempotencyRecord`, đồng thời vẫn đóng gói gọn vào `1` máy chủ thử nghiệm (`15` tiến trình PM2 + `4` container Docker trên 16 GB RAM). Nhóm cũng thẳng thắn ghi nhận đây vẫn là triển khai trên một nút đơn lẻ và chưa có thuật toán tối ưu điều phối tự động hay cụm Kubernetes khi tải lớn."*
