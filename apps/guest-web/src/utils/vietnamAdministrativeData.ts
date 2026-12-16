import type { HubRecord, VietnamProvince } from '../services/api/masterdata.api';

export interface AdminUnitWard {
  code: number | string;
  name: string;
  district?: string;
  displayName: string;
}

export interface AdminUnitProvince {
  name: string;
  wards: AdminUnitWard[];
}

export const VIETNAM_ADMINISTRATIVE_DATA: AdminUnitProvince[] = [
  {
    name: 'Thành phố Hồ Chí Minh',
    wards: [
      { code: '7901', name: 'Phường Bến Nghé', district: 'Quận 1', displayName: 'Phường Bến Nghé (Quận 1)' },
      { code: '7902', name: 'Phường Bến Thành', district: 'Quận 1', displayName: 'Phường Bến Thành (Quận 1)' },
      { code: '7903', name: 'Phường Tân Định', district: 'Quận 1', displayName: 'Phường Tân Định (Quận 1)' },
      { code: '7904', name: 'Phường Phạm Ngũ Lão', district: 'Quận 1', displayName: 'Phường Phạm Ngũ Lão (Quận 1)' },
      { code: '7905', name: 'Phường Võ Thị Sáu', district: 'Quận 3', displayName: 'Phường Võ Thị Sáu (Quận 3)' },
      { code: '27133', name: 'Phường 13', district: 'Quận 3', displayName: 'Phường 13 (Quận 3)' },
      { code: '27280', name: 'Phường 2', district: 'Quận 5', displayName: 'Phường 2 (Quận 5)' },
      { code: '26965', name: 'Phường 13', district: 'Quận Tân Bình', displayName: 'Phường 13 (Quận Tân Bình)' },
      { code: '7920', name: 'Phường 15', district: 'Quận Gò Vấp', displayName: 'Phường 15 (Quận Gò Vấp)' },
      { code: '7921', name: 'Phường 10', district: 'Quận Gò Vấp', displayName: 'Phường 10 (Quận Gò Vấp)' },
      { code: '7912', name: 'Phường Thảo Điền', district: 'TP. Thủ Đức', displayName: 'Phường Thảo Điền (TP. Thủ Đức)' },
      { code: '7913', name: 'Phường An Phú', district: 'TP. Thủ Đức', displayName: 'Phường An Phú (TP. Thủ Đức)' },
      { code: '7914', name: 'Phường Linh Trung', district: 'TP. Thủ Đức', displayName: 'Phường Linh Trung (TP. Thủ Đức)' },
      { code: '7910', name: 'Phường Tân Phong', district: 'Quận 7', displayName: 'Phường Tân Phong (Quận 7)' },
      { code: '26740', name: 'Phường Sài Gòn', district: 'Quận 1', displayName: 'Phường Sài Gòn (Quận 1)' },
      { code: '26758', name: 'Phường Cầu Ông Lãnh', district: 'Quận 1', displayName: 'Phường Cầu Ông Lãnh (Quận 1)' },
      { code: '26767', name: 'Phường An Phú Đông', district: 'Quận 12', displayName: 'Phường An Phú Đông (Quận 12)' },
      { code: '26773', name: 'Phường Thới An', district: 'Quận 12', displayName: 'Phường Thới An (Quận 12)' },
      { code: '26782', name: 'Phường Tân Thới Hiệp', district: 'Quận 12', displayName: 'Phường Tân Thới Hiệp (Quận 12)' },
      { code: '26785', name: 'Phường Trung Mỹ Tây', district: 'Quận 12', displayName: 'Phường Trung Mỹ Tây (Quận 12)' },
      { code: '26791', name: 'Phường Đông Hưng Thuận', district: 'Quận 12', displayName: 'Phường Đông Hưng Thuận (Quận 12)' },
      { code: '26800', name: 'Phường Linh Xuân', district: 'TP. Thủ Đức', displayName: 'Phường Linh Xuân (TP. Thủ Đức)' },
      { code: '26803', name: 'Phường Tam Bình', district: 'TP. Thủ Đức', displayName: 'Phường Tam Bình (TP. Thủ Đức)' },
      { code: '26809', name: 'Phường Hiệp Bình', district: 'TP. Thủ Đức', displayName: 'Phường Hiệp Bình (TP. Thủ Đức)' },
      { code: '26824', name: 'Phường Thủ Đức', district: 'TP. Thủ Đức', displayName: 'Phường Thủ Đức (TP. Thủ Đức)' },
      { code: '26833', name: 'Phường Long Bình', district: 'TP. Thủ Đức', displayName: 'Phường Long Bình (TP. Thủ Đức)' },
      { code: '26842', name: 'Phường Tăng Nhơn Phú', district: 'TP. Thủ Đức', displayName: 'Phường Tăng Nhơn Phú (TP. Thủ Đức)' },
      { code: '26848', name: 'Phường Phước Long', district: 'TP. Thủ Đức', displayName: 'Phường Phước Long (TP. Thủ Đức)' },
      { code: '26857', name: 'Phường Long Phước', district: 'TP. Thủ Đức', displayName: 'Phường Long Phước (TP. Thủ Đức)' },
      { code: '26860', name: 'Phường Long Trường', district: 'TP. Thủ Đức', displayName: 'Phường Long Trường (TP. Thủ Đức)' },
      { code: '26876', name: 'Phường An Nhơn', district: 'Quận Gò Vấp', displayName: 'Phường An Nhơn (Quận Gò Vấp)' },
      { code: '26878', name: 'Phường An Hội Đông', district: 'Quận Gò Vấp', displayName: 'Phường An Hội Đông (Quận Gò Vấp)' },
      { code: '26882', name: 'Phường An Hội Tây', district: 'Quận Gò Vấp', displayName: 'Phường An Hội Tây (Quận Gò Vấp)' },
      { code: '26884', name: 'Phường Gò Vấp', district: 'Quận Gò Vấp', displayName: 'Phường Gò Vấp (Quận Gò Vấp)' },
      { code: '26890', name: 'Phường Hạnh Thông', district: 'Quận Gò Vấp', displayName: 'Phường Hạnh Thông (Quận Gò Vấp)' },
      { code: '26898', name: 'Phường Thông Tây Hội', district: 'Quận Gò Vấp', displayName: 'Phường Thông Tây Hội (Quận Gò Vấp)' },
      { code: '26905', name: 'Phường Bình Lợi Trung', district: 'Quận Bình Thạnh', displayName: 'Phường Bình Lợi Trung (Quận Bình Thạnh)' },
      { code: '26911', name: 'Phường Bình Quới', district: 'Quận Bình Thạnh', displayName: 'Phường Bình Quới (Quận Bình Thạnh)' },
      { code: '26929', name: 'Phường Bình Thạnh', district: 'Quận Bình Thạnh', displayName: 'Phường Bình Thạnh (Quận Bình Thạnh)' },
      { code: '26944', name: 'Phường Gia Định', district: 'Quận Bình Thạnh', displayName: 'Phường Gia Định (Quận Bình Thạnh)' },
      { code: '26956', name: 'Phường Thạnh Mỹ Tây', district: 'Quận Bình Thạnh', displayName: 'Phường Thạnh Mỹ Tây (Quận Bình Thạnh)' },
      { code: '26968', name: 'Phường Tân Sơn Nhất', district: 'Quận Tân Bình', displayName: 'Phường Tân Sơn Nhất (Quận Tân Bình)' },
      { code: '26977', name: 'Phường Tân Sơn Hoà', district: 'Quận Tân Bình', displayName: 'Phường Tân Sơn Hoà (Quận Tân Bình)' },
      { code: '26983', name: 'Phường Bảy Hiền', district: 'Quận Tân Bình', displayName: 'Phường Bảy Hiền (Quận Tân Bình)' },
      { code: '26995', name: 'Phường Tân Hoà', district: 'Quận Tân Bình', displayName: 'Phường Tân Hoà (Quận Tân Bình)' },
      { code: '27004', name: 'Phường Tân Bình', district: 'Quận Tân Bình', displayName: 'Phường Tân Bình (Quận Tân Bình)' },
      { code: '27007', name: 'Phường Tân Sơn', district: 'Quận Tân Bình', displayName: 'Phường Tân Sơn (Quận Tân Bình)' },
      { code: '27013', name: 'Phường Tây Thạnh', district: 'Tân Phú', displayName: 'Phường Tây Thạnh (Tân Phú)' },
      { code: '27019', name: 'Phường Tân Sơn Nhì', district: 'Tân Phú', displayName: 'Phường Tân Sơn Nhì (Tân Phú)' },
      { code: '27022', name: 'Phường Phú Thọ Hoà', district: 'Tân Phú', displayName: 'Phường Phú Thọ Hoà (Tân Phú)' },
      { code: '27028', name: 'Phường Phú Thạnh', district: 'Tân Phú', displayName: 'Phường Phú Thạnh (Tân Phú)' },
      { code: '27031', name: 'Phường Tân Phú', district: 'Tân Phú', displayName: 'Phường Tân Phú (Tân Phú)' },
      { code: '27043', name: 'Phường Đức Nhuận', district: 'Phú Nhuận', displayName: 'Phường Đức Nhuận (Phú Nhuận)' },
      { code: '27058', name: 'Phường Cầu Kiệu', district: 'Phú Nhuận', displayName: 'Phường Cầu Kiệu (Phú Nhuận)' },
      { code: '27073', name: 'Phường Phú Nhuận', district: 'Phú Nhuận', displayName: 'Phường Phú Nhuận (Phú Nhuận)' },
      { code: '27094', name: 'Phường An Khánh', district: 'TP. Thủ Đức', displayName: 'Phường An Khánh (TP. Thủ Đức)' },
      { code: '27097', name: 'Phường Bình Trưng', district: 'TP. Thủ Đức', displayName: 'Phường Bình Trưng (TP. Thủ Đức)' },
      { code: '27112', name: 'Phường Cát Lái', district: 'TP. Thủ Đức', displayName: 'Phường Cát Lái (TP. Thủ Đức)' },
      { code: '27139', name: 'Phường Xuân Hoà', district: 'Quận 3', displayName: 'Phường Xuân Hoà (Quận 3)' },
      { code: '27142', name: 'Phường Nhiêu Lộc', district: 'Quận 3', displayName: 'Phường Nhiêu Lộc (Quận 3)' },
      { code: '27154', name: 'Phường Bàn Cờ', district: 'Quận 3', displayName: 'Phường Bàn Cờ (Quận 3)' },
      { code: '27163', name: 'Phường Hoà Hưng', district: 'Quận 3-5-10-11', displayName: 'Phường Hoà Hưng (Quận 3-5-10-11)' },
      { code: '27169', name: 'Phường Diên Hồng', district: 'Quận 3-5-10-11', displayName: 'Phường Diên Hồng (Quận 3-5-10-11)' },
      { code: '27190', name: 'Phường Vườn Lài', district: 'Quận 3-5-10-11', displayName: 'Phường Vườn Lài (Quận 3-5-10-11)' },
      { code: '27211', name: 'Phường Hoà Bình', district: 'Quận 3-5-10-11', displayName: 'Phường Hoà Bình (Quận 3-5-10-11)' },
      { code: '27226', name: 'Phường Phú Thọ', district: 'Quận 3-5-10-11', displayName: 'Phường Phú Thọ (Quận 3-5-10-11)' },
      { code: '27232', name: 'Phường Bình Thới', district: 'Quận 3-5-10-11', displayName: 'Phường Bình Thới (Quận 3-5-10-11)' },
      { code: '27238', name: 'Phường Minh Phụng', district: 'Quận 3-5-10-11', displayName: 'Phường Minh Phụng (Quận 3-5-10-11)' },
      { code: '27259', name: 'Phường Xóm Chiếu', district: 'Quận 4-6-8', displayName: 'Phường Xóm Chiếu (Quận 4-6-8)' },
      { code: '27265', name: 'Phường Khánh Hội', district: 'Quận 4-6-8', displayName: 'Phường Khánh Hội (Quận 4-6-8)' },
      { code: '27286', name: 'Phường Vĩnh Hội', district: 'Quận 4-6-8', displayName: 'Phường Vĩnh Hội (Quận 4-6-8)' },
      { code: '27301', name: 'Phường Chợ Quán', district: 'Quận 5', displayName: 'Phường Chợ Quán (Quận 5)' },
      { code: '27316', name: 'Phường An Đông', district: 'Quận 5', displayName: 'Phường An Đông (Quận 5)' },
      { code: '27343', name: 'Phường Chợ Lớn', district: 'Quận 5', displayName: 'Phường Chợ Lớn (Quận 5)' },
      { code: '27349', name: 'Phường Phú Lâm', district: 'Quận 4-6-8', displayName: 'Phường Phú Lâm (Quận 4-6-8)' },
      { code: '27364', name: 'Phường Bình Phú', district: 'Quận 4-6-8', displayName: 'Phường Bình Phú (Quận 4-6-8)' },
      { code: '27367', name: 'Phường Bình Tây', district: 'Quận 4-6-8', displayName: 'Phường Bình Tây (Quận 4-6-8)' },
      { code: '27373', name: 'Phường Bình Tiên', district: 'Quận 4-6-8', displayName: 'Phường Bình Tiên (Quận 4-6-8)' },
      { code: '27418', name: 'Phường Chánh Hưng', district: 'Bình Tân - Quận 7', displayName: 'Phường Chánh Hưng (Bình Tân - Quận 7)' },
      { code: '27424', name: 'Phường Bình Đông', district: 'Bình Tân - Quận 7', displayName: 'Phường Bình Đông (Bình Tân - Quận 7)' },
      { code: '27427', name: 'Phường Phú Định', district: 'Bình Tân - Quận 7', displayName: 'Phường Phú Định (Bình Tân - Quận 7)' },
      { code: '27439', name: 'Phường Bình Hưng Hoà', district: 'Bình Tân - Quận 7', displayName: 'Phường Bình Hưng Hoà (Bình Tân - Quận 7)' },
      { code: '27442', name: 'Phường Bình Tân', district: 'Bình Tân - Quận 7', displayName: 'Phường Bình Tân (Bình Tân - Quận 7)' },
      { code: '27448', name: 'Phường Bình Trị Đông', district: 'Bình Tân - Quận 7', displayName: 'Phường Bình Trị Đông (Bình Tân - Quận 7)' },
      { code: '27457', name: 'Phường Tân Tạo', district: 'Bình Tân - Quận 7', displayName: 'Phường Tân Tạo (Bình Tân - Quận 7)' },
      { code: '27460', name: 'Phường An Lạc', district: 'Bình Tân - Quận 7', displayName: 'Phường An Lạc (Bình Tân - Quận 7)' },
      { code: '27475', name: 'Phường Tân Hưng', district: 'Bình Tân - Quận 7', displayName: 'Phường Tân Hưng (Bình Tân - Quận 7)' },
      { code: '27478', name: 'Phường Tân Thuận', district: 'Bình Tân - Quận 7', displayName: 'Phường Tân Thuận (Bình Tân - Quận 7)' },
      { code: '27484', name: 'Phường Phú Thuận', district: 'Bình Tân - Quận 7', displayName: 'Phường Phú Thuận (Bình Tân - Quận 7)' },
      { code: '27487', name: 'Phường Tân Mỹ', district: 'Bình Tân - Quận 7', displayName: 'Phường Tân Mỹ (Bình Tân - Quận 7)' },
      { code: '27496', name: 'Xã Tân An Hội', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Tân An Hội (Củ Chi - Hóc Môn)' },
      { code: '27508', name: 'Xã An Nhơn Tây', district: 'Củ Chi - Hóc Môn', displayName: 'Xã An Nhơn Tây (Củ Chi - Hóc Môn)' },
      { code: '27511', name: 'Xã Nhuận Đức', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Nhuận Đức (Củ Chi - Hóc Môn)' },
      { code: '27526', name: 'Xã Thái Mỹ', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Thái Mỹ (Củ Chi - Hóc Môn)' },
      { code: '27541', name: 'Xã Phú Hoà Đông', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Phú Hoà Đông (Củ Chi - Hóc Môn)' },
      { code: '27544', name: 'Xã Bình Mỹ', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Bình Mỹ (Củ Chi - Hóc Môn)' },
      { code: '27553', name: 'Xã Củ Chi', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Củ Chi (Củ Chi - Hóc Môn)' },
      { code: '27559', name: 'Xã Hóc Môn', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Hóc Môn (Củ Chi - Hóc Môn)' },
      { code: '27568', name: 'Xã Đông Thạnh', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Đông Thạnh (Củ Chi - Hóc Môn)' },
      { code: '27577', name: 'Xã Xuân Thới Sơn', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Xuân Thới Sơn (Củ Chi - Hóc Môn)' },
      { code: '27592', name: 'Xã Bà Điểm', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Bà Điểm (Củ Chi - Hóc Môn)' },
      { code: '27595', name: 'Xã Tân Nhựt', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Tân Nhựt (Củ Chi - Hóc Môn)' },
      { code: '27601', name: 'Xã Vĩnh Lộc', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Vĩnh Lộc (Củ Chi - Hóc Môn)' },
      { code: '27604', name: 'Xã Tân Vĩnh Lộc', district: 'Củ Chi - Hóc Môn', displayName: 'Xã Tân Vĩnh Lộc (Củ Chi - Hóc Môn)' },
      { code: '27610', name: 'Xã Bình Lợi', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã Bình Lợi (Bình Chánh - Nhà Bè - Cần Giờ)' },
      { code: '27619', name: 'Xã Bình Hưng', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã Bình Hưng (Bình Chánh - Nhà Bè - Cần Giờ)' },
      { code: '27628', name: 'Xã Hưng Long', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã Hưng Long (Bình Chánh - Nhà Bè - Cần Giờ)' },
      { code: '27637', name: 'Xã Bình Chánh', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã Bình Chánh (Bình Chánh - Nhà Bè - Cần Giờ)' },
      { code: '27655', name: 'Xã Nhà Bè', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã Nhà Bè (Bình Chánh - Nhà Bè - Cần Giờ)' },
      { code: '27658', name: 'Xã Hiệp Phước', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã Hiệp Phước (Bình Chánh - Nhà Bè - Cần Giờ)' },
      { code: '27664', name: 'Xã Cần Giờ', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã Cần Giờ (Bình Chánh - Nhà Bè - Cần Giờ)' },
      { code: '27667', name: 'Xã Bình Khánh', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã Bình Khánh (Bình Chánh - Nhà Bè - Cần Giờ)' },
      { code: '27673', name: 'Xã An Thới Đông', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã An Thới Đông (Bình Chánh - Nhà Bè - Cần Giờ)' },
      { code: '27676', name: 'Xã Thạnh An', district: 'Bình Chánh - Nhà Bè - Cần Giờ', displayName: 'Xã Thạnh An (Bình Chánh - Nhà Bè - Cần Giờ)' },
    ],
  },
  {
    name: 'Thành phố Hà Nội',
    wards: [
      { code: '101', name: 'Phường Hàng Bài', district: 'Quận Hoàn Kiếm', displayName: 'Phường Hàng Bài (Quận Hoàn Kiếm)' },
      { code: '1011', name: 'Phường Tràng Tiền', district: 'Quận Hoàn Kiếm', displayName: 'Phường Tràng Tiền (Quận Hoàn Kiếm)' },
      { code: '102', name: 'Phường Hàng Bạc', district: 'Quận Hoàn Kiếm', displayName: 'Phường Hàng Bạc (Quận Hoàn Kiếm)' },
      { code: '103', name: 'Phường Hàng Đào', district: 'Quận Hoàn Kiếm', displayName: 'Phường Hàng Đào (Quận Hoàn Kiếm)' },
      { code: '104', name: 'Phường Điện Biên', district: 'Quận Ba Đình', displayName: 'Phường Điện Biên (Quận Ba Đình)' },
      { code: '105', name: 'Phường Kim Mã', district: 'Quận Ba Đình', displayName: 'Phường Kim Mã (Quận Ba Đình)' },
      { code: '1051', name: 'Phường Cống Vị', district: 'Quận Ba Đình', displayName: 'Phường Cống Vị (Quận Ba Đình)' },
      { code: '106', name: 'Phường Dịch Vọng', district: 'Quận Cầu Giấy', displayName: 'Phường Dịch Vọng (Quận Cầu Giấy)' },
      { code: '107', name: 'Phường Dịch Vọng Hậu', district: 'Quận Cầu Giấy', displayName: 'Phường Dịch Vọng Hậu (Quận Cầu Giấy)' },
      { code: '108', name: 'Phường Yên Hòa', district: 'Quận Cầu Giấy', displayName: 'Phường Yên Hòa (Quận Cầu Giấy)' },
      { code: '109', name: 'Phường Mỹ Đình 1', district: 'Quận Nam Từ Liêm', displayName: 'Phường Mỹ Đình 1 (Quận Nam Từ Liêm)' },
      { code: '110', name: 'Phường Mỹ Đình 2', district: 'Quận Nam Từ Liêm', displayName: 'Phường Mỹ Đình 2 (Quận Nam Từ Liêm)' },
      { code: '111', name: 'Phường Cầu Diễn', district: 'Quận Nam Từ Liêm', displayName: 'Phường Cầu Diễn (Quận Nam Từ Liêm)' },
      { code: '112', name: 'Phường Trung Liệt', district: 'Quận Đống Đa', displayName: 'Phường Trung Liệt (Quận Đống Đa)' },
      { code: '1121', name: 'Phường Ô Chợ Dừa', district: 'Quận Đống Đa', displayName: 'Phường Ô Chợ Dừa (Quận Đống Đa)' },
      { code: '113', name: 'Phường Láng Hạ', district: 'Quận Đống Đa', displayName: 'Phường Láng Hạ (Quận Đống Đa)' },
      { code: '114', name: 'Phường Bách Khoa', district: 'Quận Hai Bà Trưng', displayName: 'Phường Bách Khoa (Quận Hai Bà Trưng)' },
      { code: '115', name: 'Phường Minh Khai', district: 'Quận Hai Bà Trưng', displayName: 'Phường Minh Khai (Quận Hai Bà Trưng)' },
      { code: '116', name: 'Phường Hoàng Liệt', district: 'Quận Hoàng Mai', displayName: 'Phường Hoàng Liệt (Quận Hoàng Mai)' },
      { code: '117', name: 'Phường Định Công', district: 'Quận Hoàng Mai', displayName: 'Phường Định Công (Quận Hoàng Mai)' },
      { code: '118', name: 'Phường Khương Mai', district: 'Quận Thanh Xuân', displayName: 'Phường Khương Mai (Quận Thanh Xuân)' },
      { code: '119', name: 'Phường Quang Trung', district: 'Quận Hà Đông', displayName: 'Phường Quang Trung (Quận Hà Đông)' },
      { code: '120', name: 'Phường Mộ Lao', district: 'Quận Hà Đông', displayName: 'Phường Mộ Lao (Quận Hà Đông)' },
      { code: '121', name: 'Thị trấn Đông Anh', district: 'Huyện Đông Anh', displayName: 'Thị trấn Đông Anh (Huyện Đông Anh)' },
      { code: '122', name: 'Thị trấn Trâu Quỳ', district: 'Huyện Gia Lâm', displayName: 'Thị trấn Trâu Quỳ (Huyện Gia Lâm)' },
    ],
  },
  {
    name: 'Thành phố Đà Nẵng',
    wards: [
      { code: '4801', name: 'Phường Hải Châu 1', district: 'Quận Hải Châu', displayName: 'Phường Hải Châu 1 (Quận Hải Châu)' },
      { code: '4802', name: 'Phường Thạch Thang', district: 'Quận Hải Châu', displayName: 'Phường Thạch Thang (Quận Hải Châu)' },
      { code: '48021', name: 'Phường Thanh Bình', district: 'Quận Hải Châu', displayName: 'Phường Thanh Bình (Quận Hải Châu)' },
      { code: '4803', name: 'Phường Vĩnh Trung', district: 'Quận Thanh Khê', displayName: 'Phường Vĩnh Trung (Quận Thanh Khê)' },
      { code: '4804', name: 'Phường An Hải Bắc', district: 'Quận Sơn Trà', displayName: 'Phường An Hải Bắc (Quận Sơn Trà)' },
      { code: '4805', name: 'Phường Mỹ An', district: 'Quận Ngũ Hành Sơn', displayName: 'Phường Mỹ An (Quận Ngũ Hành Sơn)' },
      { code: '4806', name: 'Phường Hòa Khánh Bắc', district: 'Quận Liên Chiểu', displayName: 'Phường Hòa Khánh Bắc (Quận Liên Chiểu)' },
      { code: '4807', name: 'Phường Khuê Trung', district: 'Quận Cẩm Lệ', displayName: 'Phường Khuê Trung (Quận Cẩm Lệ)' },
      { code: '4808', name: 'Xã Hòa Châu', district: 'Huyện Hòa Vang', displayName: 'Xã Hòa Châu (Huyện Hòa Vang)' },
    ],
  },
  {
    name: 'Tỉnh Bình Dương',
    wards: [
      { code: '7401', name: 'Phường Phú Hòa', district: 'Thành phố Thủ Dầu Một', displayName: 'Phường Phú Hòa (Thành phố Thủ Dầu Một)' },
      { code: '7402', name: 'Phường Hiệp Thành', district: 'Thành phố Thủ Dầu Một', displayName: 'Phường Hiệp Thành (Thành phố Thủ Dầu Một)' },
      { code: '7403', name: 'Phường Lái Thiêu', district: 'Thành phố Thuận An', displayName: 'Phường Lái Thiêu (Thành phố Thuận An)' },
      { code: '7404', name: 'Phường An Phú', district: 'Thành phố Thuận An', displayName: 'Phường An Phú (Thành phố Thuận An)' },
      { code: '7405', name: 'Phường Dĩ An', district: 'Thành phố Dĩ An', displayName: 'Phường Dĩ An (Thành phố Dĩ An)' },
      { code: '7406', name: 'Phường Đông Hòa', district: 'Thành phố Dĩ An', displayName: 'Phường Đông Hòa (Thành phố Dĩ An)' },
      { code: '7407', name: 'Phường Mỹ Phước', district: 'Thị xã Bến Cát', displayName: 'Phường Mỹ Phước (Thị xã Bến Cát)' },
      { code: '7408', name: 'Phường Uyên Hưng', district: 'Thành phố Tân Uyên', displayName: 'Phường Uyên Hưng (Thành phố Tân Uyên)' },
    ],
  },
  {
    name: 'Tỉnh Đồng Nai',
    wards: [
      { code: '7501', name: 'Phường Quyết Thắng', district: 'Thành phố Biên Hòa', displayName: 'Phường Quyết Thắng (Thành phố Biên Hòa)' },
      { code: '7502', name: 'Phường Tân Phong', district: 'Thành phố Biên Hòa', displayName: 'Phường Tân Phong (Thành phố Biên Hòa)' },
      { code: '7503', name: 'Phường Trảng Dài', district: 'Thành phố Biên Hòa', displayName: 'Phường Trảng Dài (Thành phố Biên Hòa)' },
      { code: '7504', name: 'Phường Xuân An', district: 'Thành phố Long Khánh', displayName: 'Phường Xuân An (Thành phố Long Khánh)' },
      { code: '7505', name: 'Thị trấn Long Thành', district: 'Huyện Long Thành', displayName: 'Thị trấn Long Thành (Huyện Long Thành)' },
      { code: '7506', name: 'Thị trấn Hiệp Phước', district: 'Huyện Nhơn Trạch', displayName: 'Thị trấn Hiệp Phước (Huyện Nhơn Trạch)' },
      { code: '7507', name: 'Thị trấn Trảng Bom', district: 'Huyện Trảng Bom', displayName: 'Thị trấn Trảng Bom (Huyện Trảng Bom)' },
    ],
  },
  {
    name: 'Thành phố Cần Thơ',
    wards: [
      { code: '9201', name: 'Phường Tân An', district: 'Quận Ninh Kiều', displayName: 'Phường Tân An (Quận Ninh Kiều)' },
      { code: '9202', name: 'Phường An Khánh', district: 'Quận Ninh Kiều', displayName: 'Phường An Khánh (Quận Ninh Kiều)' },
      { code: '9203', name: 'Phường Bình Thủy', district: 'Quận Bình Thủy', displayName: 'Phường Bình Thủy (Quận Bình Thủy)' },
      { code: '9204', name: 'Phường Hưng Phú', district: 'Quận Cái Răng', displayName: 'Phường Hưng Phú (Quận Cái Răng)' },
      { code: '9205', name: 'Phường Châu Văn Liêm', district: 'Quận Ô Môn', displayName: 'Phường Châu Văn Liêm (Quận Ô Môn)' },
    ],
  },
  {
    name: 'Thành phố Hải Phòng',
    wards: [
      { code: '3101', name: 'Phường Hoàng Văn Thụ', district: 'Quận Hồng Bàng', displayName: 'Phường Hoàng Văn Thụ (Quận Hồng Bàng)' },
      { code: '3102', name: 'Phường Lạc Viên', district: 'Quận Ngô Quyền', displayName: 'Phường Lạc Viên (Quận Ngô Quyền)' },
      { code: '3103', name: 'Phường An Dương', district: 'Quận Lê Chân', displayName: 'Phường An Dương (Quận Lê Chân)' },
      { code: '3104', name: 'Phường Đằng Hải', district: 'Quận Hải An', displayName: 'Phường Đằng Hải (Quận Hải An)' },
      { code: '3105', name: 'Thị trấn Núi Đèo', district: 'Huyện Thủy Nguyên', displayName: 'Thị trấn Núi Đèo (Huyện Thủy Nguyên)' },
    ],
  },
  {
    name: 'Tỉnh Quảng Ninh',
    wards: [
      { code: '2201', name: 'Phường Bạch Đằng', district: 'Thành phố Hạ Long', displayName: 'Phường Bạch Đằng (Thành phố Hạ Long)' },
      { code: '2202', name: 'Phường Bãi Cháy', district: 'Thành phố Hạ Long', displayName: 'Phường Bãi Cháy (Thành phố Hạ Long)' },
      { code: '2203', name: 'Phường Cẩm Thành', district: 'Thành phố Cẩm Phả', displayName: 'Phường Cẩm Thành (Thành phố Cẩm Phả)' },
      { code: '2204', name: 'Phường Quang Trung', district: 'Thành phố Uông Bí', displayName: 'Phường Quang Trung (Thành phố Uông Bí)' },
      { code: '2205', name: 'Phường Ka Long', district: 'Thành phố Móng Cái', displayName: 'Phường Ka Long (Thành phố Móng Cái)' },
    ],
  },
  {
    name: 'Tỉnh Thừa Thiên Huế',
    wards: [
      { code: '4601', name: 'Phường Vĩnh Ninh', district: 'Thành phố Huế', displayName: 'Phường Vĩnh Ninh (Thành phố Huế)' },
      { code: '4602', name: 'Phường Phú Nhuận', district: 'Thành phố Huế', displayName: 'Phường Phú Nhuận (Thành phố Huế)' },
      { code: '4603', name: 'Phường Thuận Lộc', district: 'Thành phố Huế', displayName: 'Phường Thuận Lộc (Thành phố Huế)' },
      { code: '4604', name: 'Thị trấn Thuận An', district: 'Thành phố Huế', displayName: 'Thị trấn Thuận An (Thành phố Huế)' },
    ],
  },
  {
    name: 'Tỉnh Khánh Hòa',
    wards: [
      { code: '5601', name: 'Phường Lộc Thọ', district: 'Thành phố Nha Trang', displayName: 'Phường Lộc Thọ (Thành phố Nha Trang)' },
      { code: '5602', name: 'Phường Phương Sài', district: 'Thành phố Nha Trang', displayName: 'Phường Phương Sài (Thành phố Nha Trang)' },
      { code: '5603', name: 'Phường Vĩnh Hải', district: 'Thành phố Nha Trang', displayName: 'Phường Vĩnh Hải (Thành phố Nha Trang)' },
      { code: '5604', name: 'Phường Cam Phú', district: 'Thành phố Cam Ranh', displayName: 'Phường Cam Phú (Thành phố Cam Ranh)' },
    ],
  },
  {
    name: 'Tỉnh Nghệ An',
    wards: [
      { code: '4001', name: 'Phường Quang Trung', district: 'Thành phố Vinh', displayName: 'Phường Quang Trung (Thành phố Vinh)' },
      { code: '4002', name: 'Phường Lê Lợi', district: 'Thành phố Vinh', displayName: 'Phường Lê Lợi (Thành phố Vinh)' },
      { code: '4003', name: 'Phường Trường Thi', district: 'Thành phố Vinh', displayName: 'Phường Trường Thi (Thành phố Vinh)' },
      { code: '4004', name: 'Thị xã Cửa Lò', district: 'Thị xã Cửa Lò', displayName: 'Thị xã Cửa Lò' },
    ],
  },
  {
    name: 'Tỉnh Lâm Đồng',
    wards: [
      { code: '6801', name: 'Phường 1', district: 'Thành phố Đà Lạt', displayName: 'Phường 1 (Thành phố Đà Lạt)' },
      { code: '6802', name: 'Phường 2', district: 'Thành phố Đà Lạt', displayName: 'Phường 2 (Thành phố Đà Lạt)' },
      { code: '6803', name: 'Phường 9', district: 'Thành phố Đà Lạt', displayName: 'Phường 9 (Thành phố Đà Lạt)' },
      { code: '6804', name: 'Phường 1', district: 'Thành phố Bảo Lộc', displayName: 'Phường 1 (Thành phố Bảo Lộc)' },
      { code: '6805', name: 'Thị trấn Liên Nghĩa', district: 'Huyện Đức Trọng', displayName: 'Thị trấn Liên Nghĩa (Huyện Đức Trọng)' },
    ],
  },
  {
    name: 'Tỉnh Cao Bằng',
    wards: [
      { code: '401', name: 'Phường Hợp Giang', district: 'Thành phố Cao Bằng', displayName: 'Phường Hợp Giang (Thành phố Cao Bằng)' },
      { code: '402', name: 'Phường Sông Bằng', district: 'Thành phố Cao Bằng', displayName: 'Phường Sông Bằng (Thành phố Cao Bằng)' },
      { code: '403', name: 'Phường Đề Thám', district: 'Thành phố Cao Bằng', displayName: 'Phường Đề Thám (Thành phố Cao Bằng)' },
      { code: '404', name: 'Thị trấn Quảng Uyên', district: 'Huyện Quảng Hòa', displayName: 'Thị trấn Quảng Uyên (Huyện Quảng Hòa)' },
    ],
  },
  {
    name: 'Tỉnh Bắc Ninh',
    wards: [
      { code: '2401', name: 'Phường Tiền An', district: 'Thành phố Bắc Ninh', displayName: 'Phường Tiền An (Thành phố Bắc Ninh)' },
      { code: '2402', name: 'Phường Ninh Xá', district: 'Thành phố Bắc Ninh', displayName: 'Phường Ninh Xá (Thành phố Bắc Ninh)' },
      { code: '2403', name: 'Phường Đông Ngàn', district: 'Thành phố Từ Sơn', displayName: 'Phường Đông Ngàn (Thành phố Từ Sơn)' },
      { code: '2404', name: 'Thị trấn Chờ', district: 'Huyện Yên Phong', displayName: 'Thị trấn Chờ (Huyện Yên Phong)' },
    ],
  },
];

export function parseApiAdministrativeUnits(
  apiProvinces: VietnamProvince[],
): AdminUnitProvince[] {
  if (!Array.isArray(apiProvinces) || apiProvinces.length === 0) {
    return VIETNAM_ADMINISTRATIVE_DATA;
  }
  return apiProvinces.map((p) => {
    const wards: AdminUnitWard[] = (p.wards || []).map((w) => {
      let cleanWard = w.name;
      let district: string | undefined;
      const match = w.name.match(/^(.*?)\s*\((.*?)\)$/);
      if (match) {
        cleanWard = match[1].trim();
        district = match[2].trim();
      }
      return {
        code: String(w.code),
        name: cleanWard,
        district,
        displayName: w.name,
      };
    });
    return {
      name: p.name,
      wards: wards.length > 0 ? wards : getWardsForProvince(p.name),
    };
  });
}

export function getWardsForProvince(
  provinceName: string,
  customDataset?: AdminUnitProvince[],
): AdminUnitWard[] {
  if (!provinceName) return [];
  const normalized = normalizeProvinceName(provinceName);
  const rawLower = provinceName.trim().toLowerCase();
  const dataset = customDataset && customDataset.length > 0 ? customDataset : VIETNAM_ADMINISTRATIVE_DATA;
  const matched = dataset.find((p) => {
    const pNorm = normalizeProvinceName(p.name);
    const pRaw = p.name.trim().toLowerCase();
    return (
      pNorm === normalized ||
      pRaw === rawLower ||
      pNorm.includes(normalized) ||
      normalized.includes(pNorm) ||
      pRaw.includes(rawLower) ||
      rawLower.includes(pRaw) ||
      ((normalized === 'ho chi minh' || normalized === 'hcm') && (pNorm.includes('ho chi minh') || pNorm === 'hcm')) ||
      (normalized.includes('ha noi') && pNorm.includes('ha noi')) ||
      (normalized.includes('da nang') && pNorm.includes('da nang'))
    );
  });
  if (matched && matched.wards.length > 0) {
    return matched.wards;
  }
  // Default general wards if province has no specific list yet
  return [
    { code: '01', name: 'Phường 1', displayName: 'Phường 1' },
    { code: '02', name: 'Phường 2', displayName: 'Phường 2' },
    { code: '03', name: 'Phường 3', displayName: 'Phường 3' },
    { code: '04', name: 'Xã Trung Tâm', displayName: 'Xã Trung Tâm' },
    { code: '05', name: 'Thị Trấn Huyện Lỵ', displayName: 'Thị Trấn Huyện Lỵ' },
  ];
}

export function findMatchingHubsForLocation(
  hubs: HubRecord[],
  provinceName: string,
): HubRecord[] {
  if (!hubs || hubs.length === 0) return [];
  const normalized = provinceName.trim().toLowerCase();
  const filtered = hubs.filter((h) => {
    const hp = (h.province || '').toLowerCase();
    const hn = (h.name || '').toLowerCase();
    return (
      hp.includes(normalized) ||
      normalized.includes(hp) ||
      hn.includes(normalized) ||
      normalized.includes(hn)
    );
  });

  if (filtered.length > 0) {
    return filtered;
  }

  // Fallback: return any available hub
  return hubs.slice(0, 5);
}

export function removeAccents(str: string): string {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function normalizeProvinceName(name: string): string {
  if (!name) return '';
  return removeAccents(name)
    .replace(/^(tinh|thanh pho|tp\.?)\s+/i, '')
    .trim();
}

export function parseWardAndDistrict(rawWard: string): { ward: string; district?: string } {
  if (!rawWard) return { ward: '' };
  const match = rawWard.match(/^(.*?)\s*\((.*?)\)$/);
  if (match) {
    return {
      ward: match[1].trim(),
      district: match[2].trim(),
    };
  }
  return { ward: rawWard.trim() };
}

export function getWardsForProvinceName(
  provinceName: string,
  customDataset?: AdminUnitProvince[],
): AdminUnitWard[] {
  return getWardsForProvince(provinceName, customDataset);
}

/**
 * Tự động xác định Bưu cục điều phối lấy hàng hoặc phát hàng phù hợp
 * Đảm bảo 100% đơn hàng có mã bưu cục (hubCode) để gán đơn cho bưu tá
 */
export function resolveHubForAddress(
  province: string,
  ward: string,
  district?: string,
): { hubCode: string; hubName: string } {
  const normProv = normalizeProvinceName(province);
  const normWard = removeAccents(ward);
  const normDist = removeAccents(district || '');

  // 1. Hồ Chí Minh (và các tỉnh sáp nhập: Bình Dương, Bà Rịa - Vũng Tàu)
  if (
    normProv.includes('ho chi minh') ||
    normProv === 'hcm' ||
    normProv.includes('sai gon') ||
    normProv.includes('binh duong') ||
    normProv.includes('ba ria') ||
    normProv.includes('vung tau')
  ) {
    if (normWard.includes('an phu dong') || /\b(?:quan|q\.?)\s*12\b/.test(normDist)) {
      return { hubCode: '07912W001', hubName: 'Bưu cục Phường An Phú Đông - Quận 12' };
    }
    if (normWard.includes('an nhon') || normDist.includes('go vap')) {
      return { hubCode: '07904W001', hubName: 'Bưu cục Phường An Nhơn - Gò Vấp' };
    }
    if (normWard.includes('ben nghe')) {
      return { hubCode: '07901W002', hubName: 'Bưu cục Phường Bến Nghé (Quận 1)' };
    }
    if (/\b(?:quan|q\.?)\s*1\b/.test(normDist) || normWard.includes('ben thanh') || normWard.includes('tan dinh')) {
      return { hubCode: '07901W001', hubName: 'Bưu cục Phường Bến Thành (Quận 1)' };
    }
    if (/\b(?:quan|q\.?)\s*3\b/.test(normDist)) {
      return { hubCode: '07903W001', hubName: 'Bưu cục Phường 13 - Quận 3' };
    }
    if (/\b(?:quan|q\.?)\s*5\b/.test(normDist)) {
      return { hubCode: '07905W001', hubName: 'Bưu cục Phường 2 - Quận 5' };
    }
    if (normDist.includes('tan binh')) {
      return { hubCode: '07913W001', hubName: 'Bưu cục Phường 13 - Tân Bình' };
    }
    return { hubCode: '003079B001', hubName: 'Bưu cục Hồ Chí Minh' };
  }

  // 2. Hà Nội: resolve ward branches before the provincial centre.
  if (normProv.includes('ha noi')) {
    if (normWard.includes('dich vong') || normDist.includes('cau giay')) return { hubCode: '00103W001', hubName: 'Bưu cục Phường Dịch Vọng - Cầu Giấy' };
    if (normWard.includes('trung liet') || normDist.includes('dong da')) return { hubCode: '00104W001', hubName: 'Bưu cục Phường Trung Liệt - Đống Đa' };
    if (normWard.includes('kim ma') || normDist.includes('ba dinh')) return { hubCode: '00102W001', hubName: 'Bưu cục Phường Kim Mã - Ba Đình' };
    if (normWard.includes('hang bai') || normDist.includes('hoan kiem')) return { hubCode: '00101W001', hubName: 'Bưu cục Phường Hàng Bài - Hoàn Kiếm' };
    return { hubCode: '001001B001', hubName: 'Bưu cục Hà Nội' };
  }

  // 3. Đà Nẵng (gồm Quảng Nam)
  if (normProv.includes('da nang') || normProv.includes('quang nam')) {
    if (normWard.includes('thanh binh')) return { hubCode: '04801W002', hubName: 'Bưu cục Phường Thanh Bình - Hải Châu' };
    if (normWard.includes('thach thang') || normDist.includes('hai chau')) return { hubCode: '04801W001', hubName: 'Bưu cục Phường Thạch Thang - Hải Châu' };
    if (normWard.includes('an hai bac') || normDist.includes('son tra')) return { hubCode: '04802W001', hubName: 'Bưu cục Phường An Hải Bắc - Sơn Trà' };
    return { hubCode: '002048B001', hubName: 'Bưu cục Đà Nẵng' };
  }

  // 4. Các bưu cục cấp Tỉnh/Thành phố còn lại (chuẩn 34 tỉnh/thành + ánh xạ 63 tỉnh cũ)
  const PROVINCIAL_FALLBACKS: Array<[RegExp, string, string]> = [
    [/cao bang/, '001004B001', 'Bưu cục Cao Bằng'],
    [/tuyen quang|ha giang/, '001008B001', 'Bưu cục Tuyên Quang'],
    [/dien bien/, '001011B001', 'Bưu cục Điện Biên'],
    [/lai chau/, '001012B001', 'Bưu cục Lai Châu'],
    [/son la/, '001014B001', 'Bưu cục Sơn La'],
    [/lao cai|yen bai/, '001015B001', 'Bưu cục Lào Cai'],
    [/thai nguyen|bac kan|bac can/, '001019B001', 'Bưu cục Thái Nguyên'],
    [/lang son/, '001020B001', 'Bưu cục Lạng Sơn'],
    [/quang ninh/, '001022B001', 'Bưu cục Quảng Ninh'],
    [/bac ninh|bac giang/, '001024B001', 'Bưu cục Bắc Ninh'],
    [/phu tho|vinh phuc|hoa binh/, '001025B001', 'Bưu cục Phú Thọ'],
    [/hai phong|hai duong/, '001031B001', 'Bưu cục Hải Phòng'],
    [/hung yen|thai binh/, '001033B001', 'Bưu cục Hưng Yên'],
    [/ninh binh|ha nam|nam dinh/, '001037B001', 'Bưu cục Ninh Bình'],
    [/thanh hoa/, '002038B001', 'Bưu cục Thanh Hóa'],
    [/nghe an/, '002040B001', 'Bưu cục Nghệ An'],
    [/ha tinh/, '002042B001', 'Bưu cục Hà Tĩnh'],
    [/quang tri|quang binh/, '002044B001', 'Bưu cục Quảng Trị'],
    [/hue/, '002046B001', 'Bưu cục Huế'],
    [/quang ngai|kon tum/, '002051B001', 'Bưu cục Quảng Ngãi'],
    [/gia lai|binh dinh/, '002052B001', 'Bưu cục Gia Lai'],
    [/khanh hoa|ninh thuan/, '002056B001', 'Bưu cục Khánh Hòa'],
    [/dak lak|phu yen/, '002066B001', 'Bưu cục Đắk Lắk'],
    [/lam dong|dak nong|binh thuan/, '002068B001', 'Bưu cục Lâm Đồng'],
    [/dong nai|binh phuoc/, '003075B001', 'Bưu cục Đồng Nai'],
    [/tay ninh|long an/, '003080B001', 'Bưu cục Tây Ninh'],
    [/dong thap|tien giang/, '003082B001', 'Bưu cục Đồng Tháp'],
    [/vinh long|ben tre|tra vinh/, '003086B001', 'Bưu cục Vĩnh Long'],
    [/an giang|kien giang/, '003091B001', 'Bưu cục An Giang'],
    [/can tho|hau giang|soc trang/, '003092B001', 'Bưu cục Cần Thơ'],
    [/ca mau|bac lieu/, '003096B001', 'Bưu cục Cà Mau'],
  ];

  for (const [pattern, hubCode, hubName] of PROVINCIAL_FALLBACKS) {
    if (pattern.test(normProv)) {
      return { hubCode, hubName };
    }
  }

  return { hubCode: '003079B001', hubName: 'Bưu cục Hồ Chí Minh' };
}

