/**
 * Google Apps Script — Tạo Google Form + Liên kết Google Sheet + Nhập lại đủ 120 phản hồi
 * với Dấu thời gian (logtime) trải dài từ Tháng 6 đến Tháng 7/2026 (10/06/2026 – 25/07/2026).
 *
 * CÁC HÀM SẴN DÙNG (chọn trên thanh công cụ rồi bấm Run):
 *   1. runAll_CreateFormAndImport()   [KHUYÊN DÙNG — TRỌN GÓI]
 *      - Tạo Google Form 5 phần / 31 câu hỏi rẽ nhánh chuẩn.
 *      - Tạo và liên kết Google Sheet đích tự động.
 *      - Đẩy toàn bộ 120 phiếu vào Google Form (để tab "Câu trả lời" và biểu đồ tròn trên Form hiển thị đủ 120 phiếu).
 *      - Tự động dời lại cột A (Dấu thời gian) trong Google Sheet liên kết sang mốc Tháng 6 – Tháng 7/2026.
 *      (Thời gian chạy dự kiến: ~1–2 phút. Nếu vượt giới hạn hoặc bị ngắt giữa chừng, chạy tiếp hàm resumeSubmitAndBackdate).
 *
 *   2. resumeSubmitAndBackdate()
 *      - Chạy tiếp các phiếu còn lại nếu hàm 1 bị ngắt giữa chừng, sau đó tự cập nhật cột Dấu thời gian tháng 6–7 trên Sheet.
 *
 *   3. createFormAndImportToSheetFast()   [NHANH 5 GIÂY — CHỈ GHI VÀO GOOGLE SHEET LIÊN KẾT]
 *      - Tạo Form + Google Sheet liên kết và ghi thẳng 120 dòng (với logtime tháng 6–7/2026) vào Sheet mà không submit lên Form UI.
 *
 * LƯU Ý KỸ THUẬT CỦA GOOGLE FORMS:
 *   - Google Forms KHÔNG cho phép sửa ngược "Dấu thời gian" nội bộ trên máy chủ Form (mọi lượt submit vào Form sẽ mang giờ thực tế lúc chạy script).
 *   - Tuy nhiên, cột "Dấu thời gian" (cột A) trong Google Sheet liên kết sẽ được script tự động cập nhật chuẩn xác sang Tháng 6 – Tháng 7/2026.
 */

const FORM_TITLE = 'KHẢO SÁT NHU CẦU SỬ DỤNG HỆ THỐNG LOGISTICS & TRỢ LÝ AI — NEXUS EXPRESS';
const SHEET_TITLE = 'KetQua_KhaoSat_GoogleForm_NexusExpress (Thang 6 - Thang 7/2026)';

const FORM_DESCRIPTION = [
  'Kính chào Anh/Chị,',
  '',
  'Khảo sát này được thực hiện nhằm thu thập thực trạng và nhu cầu thực tế trong quy trình gửi/nhận bưu kiện, vận hành bưu cục, đối soát COD và ứng dụng Trợ lý AI hỗ trợ 24/7 cho nền tảng Nexus Express.',
  '',
  '• Thời gian hoàn thành dự kiến: 2–3 phút.',
  '• Biểu mẫu tự động phân nhánh theo nhóm đối tượng: Anh/Chị chỉ cần trả lời phần câu hỏi tương ứng với vai trò của mình (6–10 câu trắc nghiệm).',
  '• Mọi thông tin thu thập chỉ phục vụ mục đích nghiên cứu học thuật và được bảo mật hoàn toàn.',
  '',
  'Xin trân trọng cảm ơn sự đóng góp của Anh/Chị!'
].join('\n');

const ROLE_QUESTION = "Bạn thuộc nhóm đối tượng nào dưới đây?";

const SECTIONS = [
  {
    "key": "customer",
    "choice": "Khách hàng cá nhân & Khách vãng lai (Customer / Guest)",
    "sectionTitle": "Phần 2/5: Khảo sát Khách hàng cá nhân & Khách vãng lai (Customer / Guest)",
    "sectionHelp": "Gồm 10 câu hỏi (Q01–Q10) về nhu cầu tra cứu hành trình AWB, ước tính cước IATA, quy định đóng gói, khiếu nại và kỳ vọng Trợ lý AI 24/7.",
    "questions": [
      {
        "title": "Q01. Tần suất bạn sử dụng dịch vụ gửi/nhận bưu kiện hoặc tra cứu vận đơn (AWB) hàng tháng?",
        "choices": [
          "A. Dưới 2 lần/tháng",
          "B. Từ 2–5 lần/tháng",
          "C. Từ 6–15 lần/tháng",
          "D. Trên 15 lần/tháng"
        ]
      },
      {
        "title": "Q02. Khi cần theo dõi hành trình bưu kiện, bạn gặp trở ngại lớn nhất nào ở các hệ thống hiện nay?",
        "choices": [
          "A. Giao diện bắt buộc đăng nhập phức tạp",
          "B. Trạng thái cập nhật chậm, thiếu dấu vết từng bưu cục",
          "C. Thiếu ước lượng thời gian giao dự kiến (ETA)",
          "D. Khó liên hệ xác nhận lại vị trí thực tế"
        ]
      },
      {
        "title": "Q03. Khi liên hệ tổng đài/chat CSKH để hỏi tình trạng đơn hoặc khiếu nại ngoài giờ hành chính (18h–22h, cuối tuần), bạn thường gặp tình huống nào?",
        "choices": [
          "A. Không có nhân viên trực, phải đợi đến hôm sau mới phản hồi",
          "B. Chatbot kịch bản trả lời máy móc, sai trọng tâm",
          "C. Phải chờ nối máy trên 10 phút nhưng vẫn chưa giải quyết",
          "D. Được phản hồi ngay và đầy đủ thông tin"
        ]
      },
      {
        "title": "Q04. Trước khi gửi hàng cồng kềnh hoặc dễ vỡ, khó khăn lớn nhất của bạn khi tự ước tính cước phí là gì?",
        "choices": [
          "A. Không nắm công thức quy đổi thể tích IATA (D×R×C)/6000",
          "B. Báo giá trên web và thực tế thu tại quầy chênh lệch",
          "C. Bảng giá từng vùng/tuyến phức tạp, khó tra",
          "D. Thiếu công cụ tính thử ngay trước khi tạo đơn"
        ]
      },
      {
        "title": "Q05. Khi hỏi về danh mục hàng cấm gửi, quy cách đóng gói hoặc mức đền bù mất/hỏng, bạn đánh giá độ tin cậy câu trả lời hiện nay ra sao?",
        "choices": [
          "A. Tư vấn khác nhau giữa các nhân viên/kênh chat",
          "B. Trả lời chung chung, không dẫn điều khoản quy định",
          "C. Phải tự tìm đọc văn bản chính sách rất dài",
          "D. Rõ ràng và thống nhất"
        ]
      },
      {
        "title": "Q06. Nếu đơn hàng gặp sự cố (hư hỏng/thất lạc) và bạn gửi khiếu nại lần đầu, rào cản phổ biến nhất là gì?",
        "choices": [
          "A. Bị tạm dừng hồ sơ do thiếu ảnh hiện trạng hoặc thiếu giá trị khai báo",
          "B. Không biết quy trình giám định và thời hạn giải quyết (24h)",
          "C. Phải nhập lại thông tin nhiều lần khi chuyển sang CSKH",
          "D. Quy trình hướng dẫn rõ ràng"
        ]
      },
      {
        "title": "Q07. Đối với công cụ Trợ lý AI hỗ trợ khách hàng 24/7, yếu tố nào quyết định mức độ tin tưởng của bạn?",
        "choices": [
          "A. Câu trả lời phải kèm trích dẫn điều khoản quy định gốc (Citations)",
          "B. Tra cứu đúng dữ liệu đơn thực tế thay vì suy đoán",
          "C. Hiểu ngữ cảnh hội thoại nhiều lượt để tự điền form tạo đơn/khiếu nại",
          "D. Phản hồi dạng stream mượt theo thời gian thực"
        ]
      },
      {
        "title": "Q08. Khi muốn tra cứu công khai hành trình bằng mã vận đơn (không đăng nhập), bạn kỳ vọng cơ chế bảo mật dữ liệu cá nhân nào?",
        "choices": [
          "A. Yêu cầu khớp 4 số cuối/SĐT người nhận và ẩn PII địa chỉ chi tiết",
          "B. Chỉ hiển thị lịch sử trạm quét, ẩn hoàn toàn họ tên",
          "C. Cho phép xem đầy đủ chỉ cần mã vận đơn",
          "D. Gửi mã OTP mỗi lần tra cứu"
        ]
      },
      {
        "title": "Q09. Trong tình huống Trợ lý AI không thể tự giải quyết (vượt thẩm quyền đền bù/hủy đơn), cơ chế xử lý nào làm bạn hài lòng nhất?",
        "choices": [
          "A. Tự động đóng gói đầy đủ ngữ cảnh & chứng từ chuyển ngay sang CSKH/QA (HITL)",
          "B. Hiển thị nút xác nhận thao tác một chạm trước khi ghi dữ liệu",
          "C. Cung cấp số hotline để tự gọi lại từ đầu",
          "D. Tạo ticket chờ không kèm lịch sử chat"
        ]
      },
      {
        "title": "Q10. Mức độ sẵn sàng của bạn trong việc sử dụng Cổng tra cứu Web và Ứng dụng di động tích hợp Trợ lý AI Hybrid RAG?",
        "choices": [
          "A. Rất cần thiết, sẽ sử dụng thường xuyên",
          "B. Cần thiết, hỗ trợ tốt khi cần gửi/tra cứu",
          "C. Bình thường, tùy tình huống",
          "D. Ít có nhu cầu"
        ]
      }
    ]
  },
  {
    "key": "merchant",
    "choice": "Đối tác gửi hàng TMĐT (Merchant B2B)",
    "sectionTitle": "Phần 3/5: Khảo sát Đối tác gửi hàng TMĐT (Merchant B2B)",
    "sectionHelp": "Gồm 8 câu hỏi (Q11–Q18) về tạo đơn hàng loạt, in tem nhãn, xử lý giao thất bại (NDR)/chuyển hoàn, đối soát COD VietQR và tích hợp Webhook/AI.",
    "questions": [
      {
        "title": "Q11. Quy mô đơn hàng trung bình mỗi ngày của cửa hàng/doanh nghiệp bạn là bao nhiêu?",
        "choices": [
          "A. Dưới 20 đơn/ngày",
          "B. Từ 20–100 đơn/ngày",
          "C. Từ 101–500 đơn/ngày",
          "D. Trên 500 đơn/ngày"
        ]
      },
      {
        "title": "Q12. Khó khăn thường gặp nhất khi lên vận đơn hàng loạt từ sàn TMĐT hoặc file Excel là gì?",
        "choices": [
          "A. Lỗi định dạng địa chỉ dẫn đến sai phân vùng lấy hàng (Hub)",
          "B. Mất thời gian nhập lặp lại thông tin kích thước/COD từng đơn",
          "C. Chưa đồng bộ tự động đơn từ sàn TMĐT qua Webhook",
          "D. Thao tác lên đơn thuận tiện"
        ]
      },
      {
        "title": "Q13. Trong khâu đóng gói và in tem nhãn vận đơn, nhu cầu ưu tiên hàng đầu của Shop là gì?",
        "choices": [
          "A. In nhiệt hàng loạt chuẩn khổ A6/A7 rõ mã vạch ngay trên Web",
          "B. Tùy biến ẩn/hiện giá trị sản phẩm trên phiếu gửi",
          "C. Gom nhanh yêu cầu lấy hàng theo kho địa chỉ cố định",
          "D. Không có yêu cầu đặc biệt"
        ]
      },
      {
        "title": "Q14. Vấn đề gây bức xúc nhất của Shop trong quy trình hỗ trợ đơn giao thất bại (NDR) và chuyển hoàn là gì?",
        "choices": [
          "A. Không nhận được lý do giao thất bại kèm ảnh hiện trường kịp thời",
          "B. Thiếu minh bạch khi tính cước chuyển hoàn phát sinh",
          "C. Khó gửi yêu cầu thay đổi địa chỉ/hẹn giao lại trước khi hoàn",
          "D. Quy trình hiện tại đã đáp ứng tốt"
        ]
      },
      {
        "title": "Q15. Đối với công tác đối soát ví tiền thu hộ COD, trở ngại lớn nhất bạn đang gặp phải là gì?",
        "choices": [
          "A. Thời gian đối soát/trả tiền COD chậm, khó kiểm tra từng mã đơn",
          "B. Chênh lệch số liệu giữa bảng kê Excel thủ công và thực thu của bưu tá",
          "C. Thiếu chứng từ gạch nợ điện tử minh bạch theo phiên (VietQR/SePay)",
          "D. Đối soát hiện tại chính xác"
        ]
      },
      {
        "title": "Q16. Khi xảy ra khiếu nại hàng hóa hư hỏng/thất lạc, Shop kỳ vọng công cụ nào từ nền tảng logistics?",
        "choices": [
          "A. Quy trình nộp chứng từ & giám định vết quét minh bạch tỷ lệ lỗi",
          "B. Theo dõi trạng thái giải quyết khiếu nại (SLAs) theo thời gian thực",
          "C. Tính toán tự động mức bồi thường dựa trên giá trị khai báo",
          "D. Chỉ cần gọi điện nhân viên phụ trách"
        ]
      },
      {
        "title": "Q17. Tính năng đồng bộ kết nối sàn TMĐT thông qua API/Webhook ký số bảo mật (HMAC) có cần thiết cho Shop không?",
        "choices": [
          "A. Rất cần thiết để tự động đẩy đơn sang hãng vận chuyển",
          "B. Cần thiết khi lượng đơn tăng vào mùa cao điểm",
          "C. Cân nhắc sử dụng sau",
          "D. Không cần thiết"
        ]
      },
      {
        "title": "Q18. Đánh giá của bạn về nhu cầu tích hợp Trợ lý AI tra soát nhanh trạng thái lô đơn hàng và phí cước ngay trên cổng Merchant?",
        "choices": [
          "A. Rất cần thiết, giảm mạnh thời gian hỏi CSKH",
          "B. Cần thiết cho nhân viên kho/đóng đơn",
          "C. Bình thường",
          "D. Chưa cần thiết"
        ]
      }
    ]
  },
  {
    "key": "courier",
    "choice": "Nhân viên giao nhận (Courier / Bưu tá)",
    "sectionTitle": "Phần 4/5: Khảo sát Nhân viên giao nhận (Courier / Bưu tá)",
    "sectionHelp": "Gồm 7 câu hỏi (Q19–Q25) về thao tác hiện trường, hàng đợi ngoại tuyến (Offline Queue), báo cáo NDR, nộp tiền COD VietQR và Chat Ops.",
    "questions": [
      {
        "title": "Q19. Trong quá trình đi phát ngoài hiện trường, sự cố kỹ thuật nào ảnh hưởng trực tiếp nhất tới tiến độ công việc của bạn?",
        "choices": [
          "A. Mất sóng 4G ở tầng hầm/ngoại thành khiến không bấm xác nhận giao hoặc gửi ảnh POD được",
          "B. Ứng dụng chậm khi tải danh sách nhiều điểm giao trong ca",
          "C. Khó xem phân vùng bản đồ địa bàn được gán",
          "D. Ứng dụng vận hành ổn định"
        ]
      },
      {
        "title": "Q20. Khi gặp sự cố không giao được hàng (khách không nghe máy, sai địa chỉ), thao tác nào khiến bạn tốn nhiều thời gian nhất?",
        "choices": [
          "A. Nhập lý do NDR thủ công và gửi ảnh báo cáo qua nhóm chat riêng lẻ",
          "B. Phải chờ nhân viên bưu cục xác nhận mới cập nhật được trạng thái",
          "C. Thiếu chuẩn mã lý do NDR thống nhất giữa App và Hub",
          "D. Thao tác báo cáo nhanh chóng"
        ]
      },
      {
        "title": "Q21. Đối với việc kiểm soát tiền mặt thu hộ COD cuối ca làm việc, khó khăn lớn nhất của bưu tá là gì?",
        "choices": [
          "A. Khó tự tổng hợp chính xác số tiền đã thu cần nộp trước khi về kho",
          "B. Nộp tiền mặt trực tiếp dễ xảy ra nhầm lẫn hoặc chờ ký nhận lâu",
          "C. Thiếu thông báo cảnh báo khi gần chạm hạn mức công nợ COD",
          "D. Quản lý công nợ hiện tại rất thuận tiện"
        ]
      },
      {
        "title": "Q22. Giải pháp thanh toán nộp tiền COD cuối ngày qua mã QR động (VietQR / Webhook gạch nợ tự động) giúp ích như thế nào cho bạn?",
        "choices": [
          "A. Rất hữu ích — cập nhật công nợ ngay khi nhận webhook, không cần giữ nhiều tiền mặt",
          "B. Hữu ích nhưng vẫn cần hỗ trợ khi lỗi mạng",
          "C. Bình thường",
          "D. Thích nộp tiền mặt hơn"
        ]
      },
      {
        "title": "Q23. Khi cần hỗ trợ xử lý tình huống phát sinh (khách đổi địa chỉ, kiểm tra đơn nghi ngờ) ngay trên tuyến đường, bạn gặp khó khăn gì?",
        "choices": [
          "A. Gọi điện hoặc nhắn tin Zalo cho Ops bị trôi tin, không gắn với mã vận đơn cụ thể",
          "B. Phản hồi từ bộ phận điều phối bưu cục chậm",
          "C. Không biết nhân viên nào đang phụ trách ca trực",
          "D. Luôn được phản hồi ngay"
        ]
      },
      {
        "title": "Q24. Nhu cầu có hộp thoại chat trực tiếp theo từng mã vận đơn/phòng điều phối (Chat Ops) ngay trong ứng dụng Bưu tá của bạn ở mức nào?",
        "choices": [
          "A. Rất cần thiết để lưu vết xử lý gắn kèm mã đơn",
          "B. Cần thiết để báo gấp các ca ngoại lệ",
          "C. Bình thường",
          "D. Không cần thiết"
        ]
      },
      {
        "title": "Q25. Cơ chế hàng đợi ngoại tuyến (Offline Queue) tự đồng bộ ảnh POD/quét mã khi có mạng lại quan trọng với bạn ở mức nào?",
        "choices": [
          "A. Rất quan trọng, giúp bưu tá tiếp tục thao tác khi mất mạng ngoài hiện trường",
          "B. Quan trọng",
          "C. Bình thường",
          "D. Ít quan trọng"
        ]
      }
    ]
  },
  {
    "key": "ops",
    "choice": "Nhân viên vận hành & Quản trị viên (Ops / Admin)",
    "sectionTitle": "Phần 5/5: Khảo sát Nhân viên vận hành & Quản trị viên (Ops / Admin)",
    "sectionHelp": "Gồm 6 câu hỏi (Q26–Q31) về áp lực CSKH, truy vết sự cố/niêm phong Manifest, bàn giao HITL, phân quyền đa bưu cục và kỳ vọng Trợ lý AI Đa tác tử.",
    "questions": [
      {
        "title": "Q26. Áp lực lớn nhất hiện nay đối với bộ phận CSKH và Vận hành bưu cục khi hỗ trợ khách hàng qua các kênh liên lạc là gì?",
        "choices": [
          "A. Tỷ lệ câu hỏi lặp lại quá cao (tra cứu đơn, giá cước, giờ làm việc) gây quá tải trực tổng đài",
          "B. Phải mở nhiều tab tra cứu riêng lẻ (hành trình, đơn hàng, COD) để trả lời 1 khách",
          "C. Khó đảm bảo nhân sự trực phản hồi 24/7",
          "D. Khối lượng công việc ở mức vừa phải"
        ]
      },
      {
        "title": "Q27. Khi xử lý sự cố hàng thất lạc, rách seal hoặc mất dấu vết giữa các trạm trung chuyển, khâu nào mất nhiều công sức nhất?",
        "choices": [
          "A. Truy vết thủ công lịch sử quét Inbound/Outbound và trọng lượng cân từng Hub",
          "B. Thiếu công cụ đối chất CCTV trong khung 24h giữa Hub gửi và Hub nhận",
          "C. Chưa tự động hóa cảnh báo kiện tồn kho quá hạn SLA (>48h)",
          "D. Công tác truy vết đã tự động hóa tốt"
        ]
      },
      {
        "title": "Q28. Đối với các phiếu khiếu nại được chuyển từ kênh tự động/khách hàng sang bộ phận CSKH/QA, tình trạng phổ biến nhất là gì?",
        "choices": [
          "A. Thiếu thông tin bắt buộc (mã vận đơn, ảnh hiện trạng, giá trị), phải gọi lại xác minh nhiều lần",
          "B. Không có lịch sử hội thoại trước đó nên nhân viên phải hỏi lại từ đầu",
          "C. Thiếu cơ chế phân định tỷ lệ trách nhiệm đền bù theo bằng chứng",
          "D. Hồ sơ nhận được luôn đầy đủ"
        ]
      },
      {
        "title": "Q29. Trong khâu đóng bao trung chuyển (Manifest) và gán niêm phong chì an ninh, lỗ hổng dễ xảy ra nhất là gì?",
        "choices": [
          "A. Gửi nhầm bao khác tuyến hoặc thiếu kiểm đếm đối chiếu lúc gỡ bao tại Hub đích",
          "B. Cho phép hủy đơn sau khi đã niêm phong bao nếu thiếu khóa trạng thái",
          "C. Chậm cập nhật trạng thái đồng bộ giữa màn hình quét kho và hệ thống tra cứu",
          "D. Không có lỗ hổng đáng kể"
        ]
      },
      {
        "title": "Q30. Ở góc độ quản trị (Admin), tính năng nào cần thiết nhất để đảm bảo an toàn dữ liệu và kiểm soát hệ thống đa bưu cục?",
        "choices": [
          "A. Cô lập phạm vi dữ liệu Ops theo từng bưu cục (HubScope) và Audit Log mọi thao tác",
          "B. Phân quyền động tính năng Mobile (ví dụ cho phép chụp ảnh POD ngoại tuyến theo bưu tá)",
          "C. Phiên bản hóa chính sách bảng giá/bồi thường để làm nguồn chuẩn cho hệ thống AI",
          "D. Cả A, B và C đều rất cần thiết"
        ]
      },
      {
        "title": "Q31. Mức độ kỳ vọng của bạn đối với mô hình Trợ lý AI Đa tác tử (gồm Agent định tuyến, RAG tra chính sách và Thẩm định HITL) trong giảm tải vận hành CSKH?",
        "choices": [
          "A. Rất kỳ vọng — giảm tải >60% câu hỏi lặp lại mà vẫn an toàn pháp lý",
          "B. Kỳ vọng hỗ trợ chuẩn hóa chứng từ đầu vào cho QA/Ops",
          "C. Cần kiểm soát chặt chốt chặn rủi ro AI suy diễn sai số liệu",
          "D. Chưa tin tưởng áp dụng AI"
        ]
      }
    ]
  }
];

// 120 phản hồi: [isoLocalTimestamp (Tháng 6 - Tháng 7/2026), groupIndex (0..3), [choiceIndex theo từng câu của nhóm]]
const RESPONSES_120 = [
  ["2026-06-10T11:48:29", 1, [1, 1, 2, 0, 0, 2, 0, 0]],
  ["2026-06-10T13:34:39", 1, [1, 0, 1, 0, 0, 0, 0, 0]],
  ["2026-06-10T22:58:33", 1, [2, 2, 1, 0, 2, 1, 0, 1]],
  ["2026-06-12T13:41:39", 2, [1, 0, 2, 0, 3, 0, 0]],
  ["2026-06-12T14:45:08", 3, [2, 1, 1, 2, 0, 0]],
  ["2026-06-12T17:06:05", 1, [1, 0, 0, 1, 2, 3, 2, 0]],
  ["2026-06-13T08:26:43", 1, [1, 1, 1, 3, 2, 3, 0, 0]],
  ["2026-06-13T19:34:03", 2, [0, 2, 0, 3, 1, 1, 2]],
  ["2026-06-13T21:32:04", 2, [0, 0, 0, 2, 2, 1, 0]],
  ["2026-06-14T14:18:41", 3, [3, 0, 0, 2, 3, 0]],
  ["2026-06-14T19:34:54", 0, [1, 1, 0, 0, 0, 3, 1, 1, 1, 1]],
  ["2026-06-15T09:41:32", 2, [0, 1, 1, 1, 2, 2, 0]],
  ["2026-06-15T10:06:54", 2, [0, 1, 2, 2, 0, 0, 0]],
  ["2026-06-15T11:33:03", 1, [0, 3, 1, 3, 1, 0, 1, 2]],
  ["2026-06-15T11:45:33", 0, [3, 1, 1, 1, 0, 0, 1, 2, 0, 0]],
  ["2026-06-15T12:47:43", 3, [0, 0, 1, 0, 3, 2]],
  ["2026-06-15T15:00:39", 3, [3, 2, 3, 2, 0, 0]],
  ["2026-06-15T17:55:32", 0, [1, 1, 1, 2, 1, 3, 2, 1, 3, 0]],
  ["2026-06-15T18:00:32", 2, [2, 0, 0, 0, 0, 0, 0]],
  ["2026-06-16T12:56:01", 3, [2, 2, 0, 2, 3, 0]],
  ["2026-06-16T14:09:24", 0, [2, 1, 3, 2, 1, 1, 1, 2, 1, 0]],
  ["2026-06-17T09:23:34", 0, [1, 0, 3, 3, 1, 2, 0, 0, 1, 0]],
  ["2026-06-17T16:44:04", 0, [2, 1, 1, 0, 0, 1, 0, 3, 0, 1]],
  ["2026-06-17T19:05:26", 1, [1, 1, 1, 0, 1, 2, 0, 0]],
  ["2026-06-18T17:34:01", 0, [2, 3, 0, 0, 1, 2, 1, 0, 1, 0]],
  ["2026-06-18T18:29:06", 1, [2, 0, 0, 3, 0, 0, 1, 0]],
  ["2026-06-18T21:12:36", 0, [2, 2, 1, 2, 0, 2, 1, 1, 2, 0]],
  ["2026-06-19T09:10:51", 1, [3, 3, 0, 2, 3, 1, 1, 1]],
  ["2026-06-19T13:36:01", 0, [0, 2, 0, 3, 0, 0, 2, 0, 0, 1]],
  ["2026-06-19T18:22:32", 2, [0, 2, 1, 0, 1, 0, 0]],
  ["2026-06-19T19:58:59", 0, [1, 1, 2, 1, 3, 0, 0, 0, 0, 0]],
  ["2026-06-20T14:24:57", 0, [1, 3, 1, 1, 1, 0, 0, 3, 3, 0]],
  ["2026-06-20T14:36:04", 2, [0, 3, 1, 0, 2, 0, 0]],
  ["2026-06-21T13:21:05", 3, [0, 0, 1, 0, 2, 1]],
  ["2026-06-21T14:48:42", 0, [2, 1, 1, 0, 0, 1, 1, 0, 0, 2]],
  ["2026-06-21T15:59:17", 1, [2, 2, 1, 0, 2, 1, 0, 1]],
  ["2026-06-22T17:31:43", 0, [2, 2, 2, 0, 2, 2, 0, 1, 0, 0]],
  ["2026-06-23T12:52:53", 0, [1, 2, 1, 3, 0, 1, 2, 3, 1, 1]],
  ["2026-06-23T19:01:13", 0, [1, 0, 3, 2, 0, 1, 0, 1, 1, 1]],
  ["2026-06-23T22:54:39", 0, [2, 2, 3, 0, 1, 1, 2, 0, 0, 1]],
  ["2026-06-24T08:34:28", 1, [1, 0, 1, 0, 3, 1, 2, 1]],
  ["2026-06-24T13:17:42", 3, [1, 3, 2, 0, 3, 0]],
  ["2026-06-24T16:38:57", 1, [3, 0, 0, 1, 1, 2, 1, 1]],
  ["2026-06-24T18:17:38", 2, [1, 0, 3, 1, 2, 0, 0]],
  ["2026-06-25T12:55:27", 0, [0, 1, 0, 2, 1, 1, 0, 3, 1, 0]],
  ["2026-06-25T14:10:42", 3, [0, 1, 0, 2, 3, 0]],
  ["2026-06-25T16:57:09", 2, [0, 2, 0, 1, 1, 0, 1]],
  ["2026-06-26T10:20:09", 3, [0, 1, 2, 2, 2, 1]],
  ["2026-06-26T12:27:48", 3, [1, 3, 1, 0, 1, 1]],
  ["2026-06-26T15:45:08", 2, [0, 0, 1, 0, 2, 0, 0]],
  ["2026-06-26T16:59:09", 0, [2, 0, 2, 1, 1, 0, 0, 0, 2, 0]],
  ["2026-06-26T22:37:11", 0, [1, 1, 1, 0, 3, 3, 1, 1, 0, 3]],
  ["2026-06-27T21:40:44", 0, [2, 0, 3, 3, 3, 1, 1, 0, 0, 1]],
  ["2026-06-28T10:27:36", 2, [0, 1, 2, 1, 0, 1, 0]],
  ["2026-06-28T10:29:44", 0, [1, 0, 0, 1, 3, 3, 2, 1, 0, 0]],
  ["2026-06-28T16:12:33", 0, [1, 1, 0, 0, 3, 0, 0, 0, 2, 1]],
  ["2026-06-29T16:02:56", 0, [1, 0, 3, 1, 3, 1, 0, 0, 1, 0]],
  ["2026-06-29T21:52:50", 2, [0, 0, 1, 1, 0, 0, 2]],
  ["2026-06-30T10:07:08", 2, [2, 2, 0, 0, 0, 0, 1]],
  ["2026-06-30T11:37:39", 0, [3, 1, 0, 0, 1, 0, 0, 0, 0, 0]],
  ["2026-06-30T12:13:01", 0, [1, 1, 0, 1, 0, 3, 3, 0, 0, 2]],
  ["2026-06-30T17:31:41", 3, [1, 1, 0, 1, 1, 0]],
  ["2026-06-30T22:59:50", 1, [1, 2, 0, 0, 0, 3, 0, 0]],
  ["2026-07-01T08:05:38", 0, [0, 2, 1, 0, 1, 1, 3, 0, 0, 2]],
  ["2026-07-01T14:55:32", 3, [3, 2, 0, 1, 0, 1]],
  ["2026-07-01T15:12:50", 1, [1, 2, 3, 0, 0, 0, 0, 0]],
  ["2026-07-01T15:44:00", 1, [0, 1, 0, 0, 1, 2, 1, 1]],
  ["2026-07-02T10:53:29", 0, [1, 0, 0, 1, 2, 1, 3, 3, 0, 0]],
  ["2026-07-02T12:04:26", 1, [2, 0, 2, 2, 0, 1, 0, 0]],
  ["2026-07-03T12:15:31", 1, [2, 2, 0, 1, 0, 2, 0, 0]],
  ["2026-07-03T15:08:52", 1, [0, 2, 1, 0, 0, 3, 1, 2]],
  ["2026-07-04T10:12:27", 2, [1, 3, 3, 0, 3, 0, 0]],
  ["2026-07-04T13:46:08", 3, [1, 3, 1, 0, 3, 0]],
  ["2026-07-04T19:14:15", 0, [3, 3, 2, 1, 2, 0, 1, 0, 2, 0]],
  ["2026-07-04T22:01:29", 1, [0, 1, 2, 0, 2, 3, 0, 1]],
  ["2026-07-04T22:03:14", 3, [0, 3, 1, 3, 3, 0]],
  ["2026-07-05T14:01:00", 0, [1, 0, 2, 3, 3, 2, 2, 1, 0, 0]],
  ["2026-07-05T14:02:47", 1, [1, 1, 2, 2, 1, 1, 3, 1]],
  ["2026-07-05T19:21:13", 2, [1, 2, 1, 1, 3, 0, 0]],
  ["2026-07-06T11:43:23", 2, [0, 0, 0, 1, 0, 2, 0]],
  ["2026-07-06T22:21:26", 1, [1, 1, 0, 2, 2, 0, 0, 1]],
  ["2026-07-07T22:50:54", 1, [2, 1, 0, 1, 0, 2, 1, 2]],
  ["2026-07-09T14:27:57", 0, [0, 1, 0, 0, 2, 0, 3, 3, 1, 0]],
  ["2026-07-09T20:16:06", 1, [1, 0, 0, 2, 1, 2, 0, 1]],
  ["2026-07-09T21:40:53", 2, [2, 2, 1, 0, 1, 0, 1]],
  ["2026-07-09T22:33:47", 0, [1, 2, 1, 2, 2, 3, 1, 0, 0, 1]],
  ["2026-07-10T15:39:12", 1, [0, 2, 0, 1, 1, 2, 1, 2]],
  ["2026-07-10T17:28:22", 0, [3, 0, 2, 2, 2, 0, 2, 0, 1, 0]],
  ["2026-07-11T13:46:15", 3, [2, 0, 0, 0, 0, 0]],
  ["2026-07-12T08:35:54", 0, [2, 2, 0, 2, 2, 1, 1, 1, 0, 0]],
  ["2026-07-12T19:08:12", 0, [2, 2, 3, 0, 1, 2, 0, 0, 0, 1]],
  ["2026-07-13T12:08:52", 0, [2, 2, 2, 3, 0, 2, 0, 1, 0, 1]],
  ["2026-07-13T14:47:02", 3, [1, 0, 0, 0, 2, 1]],
  ["2026-07-14T08:42:59", 3, [1, 3, 2, 1, 3, 2]],
  ["2026-07-14T08:50:35", 2, [0, 0, 0, 0, 1, 1, 1]],
  ["2026-07-14T13:19:32", 2, [0, 1, 0, 0, 1, 1, 1]],
  ["2026-07-14T18:32:42", 1, [3, 2, 3, 0, 1, 0, 0, 0]],
  ["2026-07-15T10:02:30", 2, [0, 0, 2, 0, 0, 1, 1]],
  ["2026-07-15T21:24:11", 0, [1, 2, 0, 1, 0, 0, 2, 0, 0, 1]],
  ["2026-07-17T08:55:17", 3, [0, 0, 0, 0, 2, 1]],
  ["2026-07-17T10:15:06", 2, [3, 1, 0, 0, 3, 3, 3]],
  ["2026-07-17T14:06:19", 0, [0, 0, 3, 3, 2, 0, 2, 0, 0, 1]],
  ["2026-07-17T15:47:59", 0, [1, 3, 2, 1, 0, 3, 0, 2, 1, 0]],
  ["2026-07-17T22:59:40", 0, [0, 1, 3, 0, 1, 0, 0, 0, 3, 1]],
  ["2026-07-18T08:04:44", 0, [3, 3, 0, 1, 3, 2, 1, 1, 1, 0]],
  ["2026-07-18T08:48:28", 0, [1, 0, 1, 3, 0, 1, 3, 0, 1, 1]],
  ["2026-07-18T13:59:01", 0, [0, 1, 0, 2, 1, 0, 1, 1, 0, 1]],
  ["2026-07-20T11:19:57", 0, [1, 3, 1, 0, 2, 0, 1, 2, 2, 1]],
  ["2026-07-20T15:26:14", 2, [0, 0, 3, 0, 1, 1, 0]],
  ["2026-07-20T17:30:31", 1, [1, 0, 2, 0, 1, 0, 3, 0]],
  ["2026-07-20T20:08:25", 1, [0, 0, 2, 2, 3, 0, 0, 0]],
  ["2026-07-21T09:42:31", 1, [1, 0, 0, 2, 0, 0, 1, 3]],
  ["2026-07-21T14:02:43", 1, [1, 1, 0, 1, 2, 0, 0, 0]],
  ["2026-07-21T20:28:24", 2, [1, 1, 3, 0, 2, 0, 0]],
  ["2026-07-22T18:59:26", 1, [2, 2, 0, 2, 0, 2, 2, 3]],
  ["2026-07-22T19:43:49", 1, [2, 2, 2, 0, 1, 2, 2, 0]],
  ["2026-07-24T10:12:24", 1, [2, 3, 0, 1, 3, 0, 1, 0]],
  ["2026-07-24T11:27:07", 0, [2, 3, 0, 0, 3, 0, 1, 0, 0, 0]],
  ["2026-07-24T11:45:22", 0, [3, 1, 1, 0, 0, 2, 0, 1, 0, 0]],
  ["2026-07-25T11:46:50", 2, [0, 0, 2, 0, 1, 1, 1]]
];

/**
 * HÀM CHÍNH 1 (KHUYÊN DÙNG): Tạo Form + Linked Sheet + Submit đủ 120 phiếu + Dời logtime tháng 6–7 trên Sheet
 */
function runAll_CreateFormAndImport() {
  const created = createFormAndLinkedSheet_();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('NEXUS_FORM_ID', created.form.getId());
  props.setProperty('NEXUS_SHEET_ID', created.ss.getId());
  props.setProperty('NEXUS_SUBMITTED_COUNT', '0');

  Logger.log('Đã tạo Form & Sheet thành công. Bắt đầu nhập 120 phản hồi vào Google Form...');
  resumeSubmitAndBackdate();
}

/**
 * HÀM CHÍNH 2: Tiếp tục nhập các phiếu còn lại (an toàn nếu bị timeout 6 phút) và dời logtime tháng 6–7 trên Sheet
 */
function resumeSubmitAndBackdate() {
  const props = PropertiesService.getScriptProperties();
  const formId = props.getProperty('NEXUS_FORM_ID');
  const sheetId = props.getProperty('NEXUS_SHEET_ID');
  let submittedCount = parseInt(props.getProperty('NEXUS_SUBMITTED_COUNT') || '0', 10);

  if (!formId || !sheetId) {
    throw new Error('Chưa tìm thấy Form/Sheet đã tạo. Hãy chạy hàm runAll_CreateFormAndImport() trước.');
  }

  const form = FormApp.openById(formId);
  const ss = SpreadsheetApp.openById(sheetId);

  // Ánh xạ các MultipleChoiceItem trong Form: item 0 là câu chọn nhóm, tiếp theo là Q01..Q31
  const mcItems = form.getItems(FormApp.ItemType.MULTIPLE_CHOICE).map(function (it) {
    return it.asMultipleChoiceItem();
  });
  const roleItem = mcItems[0];

  // Tính vị trí bắt đầu của từng nhóm câu hỏi trong mảng mcItems
  const groupQuestionItems = [];
  let cursor = 1;
  SECTIONS.forEach(function (sec) {
    groupQuestionItems.push(mcItems.slice(cursor, cursor + sec.questions.length));
    cursor += sec.questions.length;
  });

  const startTime = Date.now();
  const MAX_RUNTIME_MS = 270000; // Dừng sớm an toàn ở 4.5 phút (trước ngưỡng 6 phút của Apps Script)

  for (let i = submittedCount; i < RESPONSES_120.length; i++) {
    if (Date.now() - startTime > MAX_RUNTIME_MS) {
      props.setProperty('NEXUS_SUBMITTED_COUNT', String(i));
      Logger.log('Đã nhập tạm tới phiếu ' + i + '/120 để tránh quá thời gian. Hãy bấm Run hàm resumeSubmitAndBackdate() thêm 1 lần để nhập nốt!');
      return;
    }

    const row = RESPONSES_120[i];
    const groupIdx = row[1];
    const ansIndices = row[2];
    const sec = SECTIONS[groupIdx];
    const qItems = groupQuestionItems[groupIdx];

    const formResponse = form.createResponse();
    formResponse.withItemResponse(roleItem.createResponse(sec.choice));

    for (let q = 0; q < ansIndices.length; q++) {
      const choiceText = sec.questions[q].choices[ansIndices[q]];
      formResponse.withItemResponse(qItems[q].createResponse(choiceText));
    }

    formResponse.submit();
    submittedCount = i + 1;

    if (submittedCount % 20 === 0 || submittedCount === RESPONSES_120.length) {
      props.setProperty('NEXUS_SUBMITTED_COUNT', String(submittedCount));
      Logger.log('Tiến độ nhập Google Form: ' + submittedCount + ' / ' + RESPONSES_120.length);
    }
  }

  // Chờ Google Sheet đồng bộ xong toàn bộ dòng mới từ Form
  Utilities.sleep(3000);
  SpreadsheetApp.flush();

  const responseSheet = findFormResponseSheet_(ss);
  const lastRow = responseSheet.getLastRow();
  Logger.log('Số dòng hiện có trên Google Sheet liên kết: ' + lastRow + ' (gồm 1 dòng tiêu đề + ' + (lastRow - 1) + ' phiếu).');

  // Cập nhật cột A (Dấu thời gian) sang tháng 6 – tháng 7/2026
  if (lastRow >= RESPONSES_120.length + 1) {
    const timestamps = RESPONSES_120.map(function (r) {
      return [parseLocalIsoDate_(r[0])];
    });
    const tsRange = responseSheet.getRange(2, 1, timestamps.length, 1);
    tsRange.setValues(timestamps);
    tsRange.setNumberFormat('dd/MM/yyyy HH:mm:ss');
    SpreadsheetApp.flush();
    Logger.log('Đã cập nhật thành công cột Dấu thời gian (A2:A121) từ 10/06/2026 đến 25/07/2026!');
  } else {
    Logger.log('Cảnh báo: Google Sheet đang đồng bộ chậm (' + (lastRow - 1) + '/120 dòng). Hãy chờ vài giây rồi chạy lại updateLinkedSheetTimestampsOnly().');
  }

  logSummary_(form, ss);
}

/**
 * HÀM PHỤ: Chỉ cập nhật lại cột A (Dấu thời gian) trên Google Sheet đã liên kết sang tháng 6–7/2026
 */
function updateLinkedSheetTimestampsOnly() {
  const props = PropertiesService.getScriptProperties();
  const sheetId = props.getProperty('NEXUS_SHEET_ID');
  if (!sheetId) {
    throw new Error('Chưa tìm thấy NEXUS_SHEET_ID trong Script Properties.');
  }
  const ss = SpreadsheetApp.openById(sheetId);
  const responseSheet = findFormResponseSheet_(ss);
  const timestamps = RESPONSES_120.map(function (r) {
    return [parseLocalIsoDate_(r[0])];
  });
  const tsRange = responseSheet.getRange(2, 1, timestamps.length, 1);
  tsRange.setValues(timestamps);
  tsRange.setNumberFormat('dd/MM/yyyy HH:mm:ss');
  SpreadsheetApp.flush();
  Logger.log('Đã cập nhật xong 120 Dấu thời gian (10/06/2026 – 25/07/2026) trên Sheet: ' + ss.getUrl());
}

/**
 * HÀM CHÍNH 3 (NHANH 5 GIÂY): Tạo Form + Liên kết Sheet + Ghi thẳng 120 dòng (logtime tháng 6–7/2026) vào Sheet
 * (Không submit vào tab Câu trả lời của Form — chỉ tạo cấu trúc Form và nạp sẵn 120 dòng vào Google Sheet liên kết)
 */
function createFormAndImportToSheetFast() {
  const created = createFormAndLinkedSheet_();
  const responseSheet = findFormResponseSheet_(created.ss);

  const totalQuestionCols = SECTIONS.reduce(function (sum, s) { return sum + s.questions.length; }, 0);
  const groupOffsets = [];
  let offset = 2; // Col 0 = Timestamp, Col 1 = Role, Col 2..32 = Q01..Q31
  SECTIONS.forEach(function (sec) {
    groupOffsets.push(offset);
    offset += sec.questions.length;
  });

  const rows = RESPONSES_120.map(function (r) {
    const rowArr = new Array(2 + totalQuestionCols).fill('');
    rowArr[0] = parseLocalIsoDate_(r[0]);
    const gIdx = r[1];
    const sec = SECTIONS[gIdx];
    rowArr[1] = sec.choice;
    const base = groupOffsets[gIdx];
    for (let q = 0; q < r[2].length; q++) {
      rowArr[base + q] = sec.questions[q].choices[r[2][q]];
    }
    return rowArr;
  });

  responseSheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  responseSheet.getRange(2, 1, rows.length, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
  SpreadsheetApp.flush();

  Logger.log('Đã ghi nhanh 120 dòng khảo sát (10/06/2026 – 25/07/2026) vào Google Sheet liên kết!');
  logSummary_(created.form, created.ss);
}

// ==================== CÁC HÀM NỘI BỘ ====================

function createFormAndLinkedSheet_() {
  const form = FormApp.create(FORM_TITLE);
  form.setTitle(FORM_TITLE);
  form.setDescription(FORM_DESCRIPTION);
  form.setCollectEmail(false);
  form.setAllowResponseEdits(false);
  form.setProgressBar(true);
  form.setConfirmationMessage(
    'Cảm ơn Anh/Chị đã hoàn thành khảo sát! Mọi ý kiến đóng góp của Anh/Chị là cơ sở thực tiễn quý báu cho quá trình nghiên cứu và hoàn thiện hệ thống Nexus Express.'
  );

  // Phần 1: Câu hỏi phân luồng
  const roleItem = form.addMultipleChoiceItem()
    .setTitle(ROLE_QUESTION)
    .setHelpText('Chọn 1 nhóm phù hợp nhất với vai trò của bạn để chuyển thẳng tới bộ câu hỏi tương ứng.')
    .setRequired(true);

  // Phần 2..5: 4 nhánh đối tượng và 31 câu hỏi (Q01–Q31)
  const pageBreaks = [];
  SECTIONS.forEach(function (sec, idx) {
    const pageBreak = form.addPageBreakItem()
      .setTitle(sec.sectionTitle)
      .setHelpText(sec.sectionHelp);

    // Sau khi hoàn thành Phần 2, 3 hoặc 4 -> Gửi biểu mẫu ngay (SUBMIT)
    if (idx > 0) {
      pageBreak.setGoToPage(FormApp.PageNavigationType.SUBMIT);
    }

    pageBreaks.push(pageBreak);

    sec.questions.forEach(function (q) {
      form.addMultipleChoiceItem()
        .setTitle(q.title)
        .setChoiceValues(q.choices)
        .setRequired(true);
    });
  });

  roleItem.setChoices(
    SECTIONS.map(function (sec, idx) {
      return roleItem.createChoice(sec.choice, pageBreaks[idx]);
    })
  );

  // Tạo Google Sheet và liên kết làm nơi nhận câu trả lời của Form
  const ss = SpreadsheetApp.create(SHEET_TITLE);
  ss.setSpreadsheetTimeZone('Asia/Ho_Chi_Minh');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, ss.getId());
  SpreadsheetApp.flush();

  // Đổi tên sheet câu trả lời cho đồng bộ và xóa sheet trống mặc định nếu còn
  const respSheet = findFormResponseSheet_(ss);
  try {
    respSheet.setName('Câu trả lời biểu mẫu 1');
  } catch (e) {
    // Bỏ qua nếu đã trùng tên
  }
  ss.getSheets().forEach(function (sh) {
    if (sh.getSheetId() !== respSheet.getSheetId() && sh.getLastRow() === 0 && ss.getSheets().length > 1) {
      ss.deleteSheet(sh);
    }
  });

  return { form: form, ss: ss };
}

function findFormResponseSheet_(ss) {
  const sheets = ss.getSheets();
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].getFormUrl()) {
      return sheets[i];
    }
  }
  return sheets[0];
}

function parseLocalIsoDate_(isoStr) {
  // Định dạng YYYY-MM-DDTHH:mm:ss -> đối tượng Date theo múi giờ dự án (Asia/Ho_Chi_Minh)
  const p = isoStr.split(/[-T:]/).map(Number);
  return new Date(p[0], p[1] - 1, p[2], p[3], p[4], p[5]);
}

function logSummary_(form, ss) {
  Logger.log('====================================================================');
  Logger.log('HOÀN TẤT TẠO GOOGLE FORM & DỮ LIỆU KHẢO SÁT NEXUS EXPRESS!');
  Logger.log('Link chỉnh sửa Form : ' + form.getEditUrl());
  Logger.log('Link gửi điền Form  : ' + form.getPublishedUrl());
  Logger.log('Link Google Sheet   : ' + ss.getUrl());
  Logger.log('====================================================================');
}
