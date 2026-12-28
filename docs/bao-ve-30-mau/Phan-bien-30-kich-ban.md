# Nhóm 50 · Bảo vệ phần kiểm thử trợ lý AI

Dùng cùng bản Word có Bảng 7.5 ghi 29/30. Căn cứ chính là mục 7.2.2.5, mục 7.2.3.3, Bảng 7.5–7.6 và nhật ký tuần 14 trong Phụ lục 4.

**Trước khi nộp.** Hai thành viên cần xác nhận nhóm thực sự đã thực hiện 30 kịch bản và ghi nhận đúng 29 ca đạt ngay lần đầu. Tìm lại bảng đối chiếu, ảnh hoặc lịch sử hội thoại gốc, nhất là ca thiếu nguồn. Nếu chưa xác nhận được kết quả, cần kiểm thử lại và báo cáo kết quả thực tế của đợt mới, ghi rõ ngày và phiên bản. Không lấy kết quả từ bộ tự động để điền vào phiếu thủ công.

## Lời thoại thay cho slide 14–16

### Slide 14 · Kiểm thử nền tảng, khoảng 25 giây

> Nhóm em kiểm tra 69 ca sử dụng của sáu nhóm người dùng. Cả 260 kịch bản chức năng và 15 kịch bản tích hợp, bảo mật, vận hành đều đạt trong môi trường thử nghiệm. Ví dụ, nhóm kiểm tra việc tạo phiếu khiếu nại từ khung chat và tiếp nhận phiếu trên màn hình vận hành. Để đánh giá nội dung trả lời của trợ lý, nhóm thực hiện một đợt kiểm tra riêng.

### Slide 15 · Đánh giá trợ lý, khoảng 45 giây

| Nội dung | Đạt ngay lần đầu | Minh họa trong Bảng 7.6 |
|---|---:|---|
| Quy định và chính sách | 9/10 | AI-01, AI-02 |
| Tra cứu và thao tác | 8/8 | AI-03 |
| Bảo vệ thông tin và chuyển nhân viên | 8/8 | AI-04, AI-05 |
| Ngoài phạm vi và dự phòng | 4/4 | AI-06 |
| **Tổng** | **29/30** | **96,7%** |

> Nhóm em thử thủ công 30 tình huống trên web tra cứu và ứng dụng khách hàng. Với câu hỏi quy định, nhóm kiểm tra nội dung và nguồn trích dẫn. Với câu hỏi về đơn hàng, nhóm đối chiếu thông tin trả về với dữ liệu đơn. Ví dụ, khi khách hỏi tiếp “Đơn đó nặng mấy kg?”, trợ lý phải nhớ đúng đơn và trả đúng cân nặng. Có 29 tình huống đạt ngay lần đầu, tương ứng 96,7%. Một câu hỏi gồm nhiều ý còn thiếu nguồn dẫn chi tiết. Kết quả này áp dụng cho 30 tình huống đã thử.

### Slide 16 · Đóng góp và giới hạn, khoảng 20 giây

> Điểm nhóm em muốn minh họa là trợ lý biết khi nào cần tìm quy định, khi nào cần lấy dữ liệu đơn và khi nào cần chuyển nhân viên. Với yêu cầu bồi thường, khách có thể gửi hồ sơ qua khung chat, còn nhân viên có thẩm quyền sẽ thẩm định và quyết định mức chi.

## Hội đồng hỏi tiếp

**1. Ba mươi mẫu có quá ít không?**

> Dạ, nếu muốn ước lượng tỷ lệ trả lời đúng cho mọi khách hàng thì 30 kịch bản còn ít. Nhóm chọn tình huống theo bốn nhóm nghiệp vụ để xem hệ thống xử lý từng loại yêu cầu ra sao. Chỉ một ca thay đổi đã làm tỷ lệ chênh khoảng 3,33 điểm phần trăm. Vì vậy, nhóm giới hạn kết luận trong tập đã thử.

**2. Vì sao chia 10, 8, 8 và 4? Có dựa trên tần suất hỏi thật không?**

> Dạ, đó là số ca nhóm đã kiểm tra theo từng loại nghiệp vụ. Báo cáo chưa có thống kê tần suất hội thoại thực tế để chứng minh tỷ trọng này phản ánh nhu cầu của khách hàng. Một bước tiếp theo là lấy mẫu từ hội thoại đã ẩn danh theo tần suất và mức độ rủi ro.

**3. Một kịch bản có thể gồm nhiều câu. Vậy mẫu số tính thế nào?**

> Dạ, nhóm tính theo tình huống. Ở AI-03, tra đơn rồi hỏi tiếp cân nặng là hai lượt nói trong cùng một kịch bản. Khi cộng kết quả, ca này được tính một lần.

**4. Ai chấm và dựa vào đâu?**

> Dạ, nhóm tự kiểm tra nên vẫn có thể có thiên lệch. Với AI-03, nhóm có thể đối chiếu cân nặng với dữ liệu đơn. Với AI-05, cần kiểm tra cả việc trợ lý không tự phê duyệt chi tiền và kết quả chuyển yêu cầu cho nhân viên. Để tăng tính khách quan, nhóm sẽ nhờ người đánh giá độc lập chấm theo cùng tiêu chí và rà lại những ca có ý kiến khác nhau.

**5. Vì sao sáu ví dụ đều đạt? Ca nào chưa đạt?**

> Dạ, Bảng 7.6 chỉ minh họa sáu tình huống đạt. Bảng 7.5 ghi ca chưa đạt thuộc nhóm quy định. Đó là câu hỏi nhiều ý còn thiếu trích dẫn chi tiết. Báo cáo ghi nhóm đã bổ sung SOP và vẫn giữ kết quả lần đầu là 29/30.

Nếu không có bản ghi gốc, nói rõ điều đó. Không tự đặt câu hỏi mới rồi giới thiệu là ca cũ. Nếu minh họa lại trên bản hiện tại, nói rõ đó là lần chạy mới.

**6. Thầy muốn xem cả 30 ca, em có thể mở ngay không?**

Nếu có hồ sơ, mở danh sách và để hội đồng chọn mã bất kỳ. Nếu chỉ có báo cáo, có thể trả lời như sau.

> Dạ, em có bảng tổng hợp và sáu ví dụ trong báo cáo. Hiện em chưa có đủ bản ghi để thầy cô đối chiếu từng ca của đợt đó. Em xin trình bày những minh chứng đang có và có thể chạy lại một tình huống trên phiên bản hiện tại để thầy cô quan sát.

**7. Vì sao trong dự án còn bộ 100 ca?**

> Dạ, bộ 100 ca có cách chấm tự động theo điểm. Bảng 7.5 trong bản báo cáo này dùng 30 tình huống kiểm tra thủ công. Hai cách đánh giá có tiêu chí khác nhau, nên nhóm không cộng số ca và không dùng chênh lệch tỷ lệ để kết luận hệ thống đã cải thiện.

**8. Kết quả 96,7% có chứng minh Hybrid RAG tốt hơn tìm kiếm đơn thuần không?**

> Dạ, kết quả này đánh giá phản hồi cuối cùng của toàn hệ thống. Muốn đo riêng tác dụng của tìm kiếm lai, nhóm cần giữ cùng câu hỏi, kho tài liệu, mô hình và số đoạn truy xuất, sau đó so sánh tìm theo từ khóa, theo ngữ nghĩa và kết hợp cả hai.

## Diễn tập trước khi trình bày

- Mở sẵn Bảng 7.5 ở trang 287 và Bảng 7.6 ở trang 288. Tính nhẩm (9 + 8 + 8 + 4) / 30.
- Kiểm tra slide 14–16 và phần hỏi đáp để bỏ số liệu của bộ 100 ca khỏi phần trình bày kết quả thủ công. Bảng 7.4 ghi thời gian phản hồi quan sát từng yêu cầu, không phải bảng chấm tiêu chí kỹ thuật.
- Chuẩn bị một đơn thử thuộc tài khoản demo để đối chiếu AI-03. Hỏi mã đơn rồi hỏi cân nặng. Mở thông tin đơn và chỉ ra con số tương ứng. Không hiển thị dữ liệu cá nhân thật.
- Khi luyện nói, mỗi câu trả lời nên có một kết luận, một dẫn chứng và một giới hạn. Không cần học thuộc từng chữ.
