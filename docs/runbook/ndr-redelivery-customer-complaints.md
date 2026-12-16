# NDR, điều phối giao lại và khiếu nại khách hàng

## Phạm vi thay đổi

- Tab NDR/chuyển hoàn đọc trực tiếp query của React Router, đồng bộ khi đi từ menu hoặc dùng Back/Forward.
- OPS điều phối hồ sơ `RESCHEDULED` qua `POST /ops/dispatch/tasks/redelivery`. Yêu cầu lịch đã đến, quét `INBOUND` sau khi phát sinh NDR, đúng bưu cục giữ hàng, có kiểm tồn sau NDR và bưu tá hoạt động thuộc bưu cục đó. Kiểm tra quyền dùng hub thực tế và quan hệ `parentCode` trong masterdata.
- Bộ điều phối tự động áp dụng cùng điều kiện lịch hẹn và hoàn kho. PostgreSQL khóa việc tạo nhiệm vụ theo vận đơn và thay đổi phân công theo nhiệm vụ, tránh tạo hai nhiệm vụ hoặc hai phân công đang hiệu lực khi chạy đồng thời.
- Sự kiện NDR/giao thất bại đến trễ không hủy nhiệm vụ giao lại mới. Khi giao thành công, cập nhật kết quả giao và đóng NDR cũ thành `RESOLVED` trong cùng transaction.
- Trang `/complaints` và mục Khiếu nại trên tracking đọc phiếu từ server theo tài khoản đăng nhập. Không giới hạn danh sách vào mã đơn vừa tra cứu. Không báo thành công bằng phiếu tự tạo ở local khi API lỗi.
- Gateway xác thực chủ tài khoản, kiểm tra quyền với vận đơn, chống gửi trùng bằng idempotency key, chặn truy cập CSKH qua đường public và chặn khách tự đổi trạng thái phiếu.
- Browser gọi API cùng origin qua Nginx, không gọi `localhost` trên máy người dùng. Ảnh JPEG/PNG/WebP được tải trực tiếp bằng URL PUT ký sẵn; tối đa 8 ảnh, 10 MB/ảnh. Loại khiếu nại thất lạc được đồng bộ giữa web, mobile và backend.

## Migration và thứ tự triển khai

Các thay đổi đã được build và kiểm thử local; tài liệu này không ghi nhận một lần deploy production.

1. Sao lưu `shipment_db`, `delivery_db` và ghi nhận image/commit hiện tại. Tuân thủ quy trình release của môi trường trước khi áp dụng trên production.
2. Áp dụng đúng hai file SQL vào đúng database, với `ON_ERROR_STOP=1`:

   | Database | File |
   | --- | --- |
   | `shipment_db` | `services/shipment-service/prisma/migrations/20261205040000_customer_ticket_ownership/migration.sql` |
   | `delivery_db` | `services/delivery-service/prisma/migrations/20261205043000_resolve_redelivery_ndr/migration.sql` |

   Migration shipment thêm hai cột nullable và index; không xóa hoặc ghi đè phiếu hiện có. Migration delivery thêm enum `RESOLVED`; commit migration trước khi khởi động code ghi trạng thái mới. Các file SQL có thể chạy lại. Không chạy `prisma migrate deploy` trên database chưa có migration baseline; môi trường này trước đây dùng `db push`.
3. Triển khai image đã build từ release tương ứng cho `shipment-service`, `delivery-service`, sau đó `gateway-bff`, `dispatch-service`, `guest-web`, `ops-web`.
4. Kiểm tra `S3_ENDPOINT`/`MINIO_PUBLIC_ENDPOINT` là địa chỉ HTTPS truy cập được từ browser và MinIO cho phép PUT từ origin tracking. Trong Compose, Nginx guest cần truy cập được `gateway-bff:3000`.
5. Bản sửa Courier không đổi giao diện/API nhận nhiệm vụ của app: dùng luồng phân công nhiệm vụ hiện có. Customer Mobile đã sửa mã nguồn dịch vụ CSKH, cần phát hành APK mới nếu muốn sử dụng phần sửa này trên app. Các APK phát hành trước đợt sửa này không được tính là đã cập nhật.

## Kiểm tra sau triển khai

1. Từ menu OPS bấm Quản lý chuyển hoàn, chuyển lại NDR, dùng Back/Forward; nội dung phải theo URL.
2. Tạo lịch hẹn ở tương lai: điều phối sớm phải bị từ chối. Với hồ sơ đến lịch, quét hoàn kho và kiểm tồn rồi chọn bưu tá: courier tương ứng phải thấy nhiệm vụ giao. OPS/bưu tá ngoài bưu cục phải bị chặn.
3. Gửi lặp thao tác điều phối và thử khi bộ điều phối tự động cùng chạy: một vận đơn chỉ có một nhiệm vụ giao đang hiệu lực, một nhiệm vụ chỉ có một phân công đang hiệu lực.
4. Giao thành công: NDR cũ phải thành `RESOLVED`, hồ sơ chuyển hoàn không bị tự đóng bởi thao tác này.
5. Đăng nhập tracking bằng hai browser hoặc hai máy cùng tài khoản; tạo phiếu có ảnh, kiểm tra phiếu xuất hiện ở cả hai và trong OPS. Đăng nhập tài khoản khác phải không xem được phiếu đó.
6. Thực hiện ca trên Windows Chrome/Edge thật. Kiểm thử local đã bao gồm browser DOM, URL/tên file Windows và Nginx Docker; chưa thay thế kiểm thử trên thiết bị Windows thật.
7. Ngắt kết nối API khi gửi/tải danh sách: hiển thị lỗi, không sinh phiếu thành công giả. Thử lại cùng yêu cầu không tạo phiếu trùng.

## Khôi phục khi release lỗi

- Dừng rollout và giữ dữ liệu đã tạo. Khôi phục image/commit theo quy trình release; không dùng thao tác drop cột để rollback ứng dụng.
- Giữ hai cột chủ sở hữu/idempotency và các index trong `shipment_db`; code cũ bỏ qua các cột nullable này. Xóa chúng sẽ làm mất liên kết tài khoản và khả năng chống trùng.
- Khi đã có NDR `RESOLVED`, giữ `delivery-service` có Prisma client hỗ trợ enum mới hoặc phát hành bản tương thích trước khi hạ phiên bản. Không đổi các NDR đã giao thành công về `RESCHEDULED`, vì có thể đưa đơn đã hoàn tất vào hàng chờ giao lại.
- Chỉ rollback schema bằng migration riêng được review nếu thật sự cần; không tự xóa phiếu hoặc trạng thái đã phát sinh.

## Kiểm thử đã chạy

- Build: Dispatch, Delivery, Shipment, Gateway BFF, OPS Web, Guest Web; typecheck Customer Mobile.
- OPS: navigation query/Back, điều phối chọn bưu tá, CSKH và smoke test (14 ca).
- Backend: điều kiện và quyền điều phối, lịch hẹn, sự kiện đến trễ, đóng NDR cùng transaction, chủ sở hữu phiếu, gửi lặp và kiểm tra HTTP gateway.
- Browser: gửi phiếu thật qua client, phiên độc lập cùng tài khoản, chuyển tài khoản khi yêu cầu còn đang gửi, không fallback phiếu local, upload signed PUT.
- PostgreSQL thật trên database tạm: tạo/phân công nhiệm vụ đồng thời; lưu phiếu đồng thời cùng idempotency key; đọc lại theo tài khoản và phiếu legacy; migration shipment chạy lại an toàn. Database thử được xóa trong `finally`.
- Nginx thật trong Docker: API cùng origin, Bearer, query có tên file Windows, POST và refresh SPA. Container/network thử được xóa trong `finally`.

Các bài tích hợp cần bật rõ ràng:

```sh
# Từ services/dispatch-service; chỉ sử dụng NEXUS-dev-postgres local.
RUN_DISPATCH_DB_TEST=1 node --test -r ts-node/register src/infrastructure/prisma/task-assignment-concurrency.spec.ts

# Từ services/shipment-service; tạo/xóa database thử riêng.
RUN_CSKH_DB_TEST=1 node --test -r ts-node/register src/application/services/cskh-persistence.spec.ts

# Từ root repository; tạo/xóa container và network thử riêng.
RUN_DOCKER_PROXY_TEST=1 node --test scripts/tests/guest-api-proxy.test.cjs
```

Phiếu cũ chỉ được tạo giả hoặc chỉ lưu trên thiết bị chưa từng lên server sẽ không tự xuất hiện ở máy khác. Phiếu legacy trên server nhưng chưa có `customerUserId` không được hiển thị cho bất kỳ tài khoản khách hàng nào; chỉ phiếu mới được gắn ID tài khoản ổn định mới xuất hiện trong danh sách của tài khoản đó.
