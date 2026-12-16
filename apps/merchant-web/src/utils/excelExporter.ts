import { FinancialLedgerEntry, MerchantBankProfile, SettlementBatch, ShipmentRow } from '../types';
import { formatDate } from '../api';
import { resolveShipmentStatusLabel } from './shipment.utils';

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '""';
  const str = String(val).replace(/"/g, '""');
  return `"${str}"`;
}

function formatExcelText(val: string): string {
  if (!val) return '""';
  // Forces Excel to treat cell value strictly as text (preserves leading zeroes and prevents scientific notation)
  return `="""${val.replace(/"/g, '""')}"""`;
}

function triggerDownload(content: string, filename: string): void {
  // UTF-8 BOM (\uFEFF) ensures Excel opens Vietnamese accented characters correctly
  const blob = new Blob(['\uFEFF' + content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * 1. BẢNG KÊ ĐỐI SOÁT COD CHI TIẾT THEO PHIÊN (Settlement Statement)
 * Chuẩn mực kế toán bưu chính thương mại điện tử (GHTK, GHN, Viettel Post)
 */
export function exportBatchToExcel(
  batch: SettlementBatch,
  shipmentRows: ShipmentRow[],
  merchantBankProfile: MerchantBankProfile,
): void {
  const items = shipmentRows.filter((r) => batch.shipmentCodes.includes(r.shipment.code));
  
  const totalCod = items.reduce((sum, r) => sum + (r.codAmount || 0), 0);
  const totalFee = items.reduce((sum, r) => sum + (r.feeEstimate || 0), 0);
  const totalNet = totalCod - totalFee;

  const headerMetadata = [
    'TỔNG CÔNG TY CỔ PHẦN BƯU CHÍNH NEXUS LOGISTICS',
    'BẢNG KÊ ĐỐI SOÁT CƯỚC VẬN CHUYỂN VÀ TIỀN THU HỘ (COD)',
    `Mã phiên đối soát: ${batch.code} | Kỳ đối soát: ${batch.cycleName}`,
    `Thời gian chốt số liệu: Từ ${batch.fromDate || '-'} đến ${batch.toDate || '-'} | Ngày chi trả: ${batch.payoutDate}`,
    `Tài khoản thụ hưởng: ${merchantBankProfile.accountHolder || 'Chủ shop'} - STK: ${merchantBankProfile.accountNumber || '-'} (${merchantBankProfile.bankName || '-'})`,
    `Trạng thái phiên: ${batch.status === 'PAID' ? 'ĐÃ CHI TRẢ THÀNH CÔNG' : batch.status === 'PROCESSING' ? 'ĐANG XỬ LÝ THANH TOÁN' : 'CHỜ DUYỆT ĐỐI SOÁT'}`,
    '',
  ];

  const tableHeaders = [
    'STT',
    'Mã vận đơn',
    'Ngày gửi hàng',
    'Ngày giao / cập nhật',
    'Người nhận',
    'Số điện thoại',
    'Tỉnh/Thành nhận',
    'Khối lượng (kg)',
    'Dịch vụ',
    'Tiền thu hộ COD (VNĐ)',
    'Cước vận chuyển (VNĐ)',
    'Thực nhận Shop (VNĐ)',
    'Trạng thái giao hàng',
  ];

  const rows = items.map((r, idx) => {
    const cod = r.codAmount || 0;
    const fee = r.feeEstimate || 0;
    const net = cod - fee;
    return [
      idx + 1,
      formatExcelText(r.shipment.code),
      formatDate(r.shipment.createdAt),
      formatDate(r.shipment.updatedAt),
      escapeCsvCell(r.receiverName),
      formatExcelText(r.receiverPhone),
      escapeCsvCell(r.receiverProvince || r.receiverAddress),
      r.weightKg || 0.5,
      escapeCsvCell(r.serviceType || 'Tiêu chuẩn'),
      cod,
      fee,
      net,
      escapeCsvCell(resolveShipmentStatusLabel(r.shipment)),
    ].join(',');
  });

  const summaryRow = [
    escapeCsvCell(`TỔNG CỘNG (${items.length} đơn hàng)`),
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    totalCod,
    totalFee,
    totalNet,
    '""',
  ].join(',');

  const footerNotes = [
    '',
    `Ghi chú thanh toán: Đã cấn trừ ${totalFee.toLocaleString('vi-VN')} VNĐ cước vận chuyển vào ${totalCod.toLocaleString('vi-VN')} VNĐ tiền thu hộ COD.`,
    `Số tiền thực nhận vào tài khoản: ${totalNet.toLocaleString('vi-VN')} VNĐ.`,
    '',
    'Người lập biểu,,,,,,Kế toán bưu điện,,,,,,Kế toán trưởng / Chủ shop',
  ];

  const csvContent = [
    ...headerMetadata,
    tableHeaders.map(escapeCsvCell).join(','),
    ...rows,
    summaryRow,
    ...footerNotes,
  ].join('\r\n');

  triggerDownload(csvContent, `Bang_ke_doi_soat_${batch.code}.csv`);
}

/**
 * 2. SỔ CÁI CHI TIẾT TÀI KHOẢN VÀ BIẾN ĐỘNG SỐ DƯ (General Ledger)
 * Chuẩn mực sổ cái tài chính tách bạch Phát sinh Tăng (Có) và Phát sinh Giảm (Nợ)
 */
export function exportAllLedgerToExcel(
  financialLedger: FinancialLedgerEntry[],
  merchantBankProfile: MerchantBankProfile,
  netBalance: number,
): void {
  const resolveLedgerTypeLabel = (type: string): string => {
    switch (type) {
      case 'COD_COLLECTED':
        return 'Thu hộ COD (+)';
      case 'SHIPPING_FEE':
        return 'Cước vận chuyển (-)';
      case 'RETURN_FEE':
        return 'Phí chuyển hoàn 50% (-)';
      case 'CLAIM_COMPENSATION':
        return 'Bồi thường hư hỏng/mất hàng (+)';
      case 'PICKUP_SLA_COMPENSATION':
        return 'Bồi hoàn trễ hẹn lấy hàng (+)';
      case 'SETTLEMENT_PAYOUT':
        return 'Chi trả tiền COD về tài khoản (-)';
      case 'DEBT_TOPUP':
        return 'Nạp tiền bù âm số dư (+)';
      default:
        return type;
    }
  };

  let totalCredit = 0; // Phát sinh Tăng
  let totalDebit = 0;  // Phát sinh Giảm

  const headerMetadata = [
    'TỔNG CÔNG TY CỔ PHẦN BƯU CHÍNH NEXUS LOGISTICS',
    'SỔ CÁI CHI TIẾT TÀI KHOẢN VÀ BIẾN ĐỘNG SỐ DƯ (GENERAL LEDGER)',
    `Chủ tài khoản: ${merchantBankProfile.accountHolder || 'Chủ shop'} | STK: ${merchantBankProfile.accountNumber || '-'} (${merchantBankProfile.bankName || '-'})`,
    `Thời điểm xuất sổ: ${new Date().toLocaleString('vi-VN')} | Đơn vị tính: VNĐ`,
    `Số dư khả dụng hiện tại: ${netBalance.toLocaleString('vi-VN')} VNĐ`,
    '',
  ];

  const tableHeaders = [
    'STT',
    'Thời gian ghi sổ',
    'Mã bút toán / GD',
    'Mã vận đơn liên quan',
    'Loại nghiệp vụ',
    'Diễn giải nghiệp vụ',
    'Phát sinh TĂNG (Thu vào/Ghi Có - VNĐ)',
    'Phát sinh GIẢM (Cấn trừ/Ghi Nợ - VNĐ)',
    'Số dư lũy kế sau GD (VNĐ)',
    'Ghi chú chi tiết',
  ];

  const rows = financialLedger.map((e, idx) => {
    const isCredit = e.amount > 0;
    const credit = isCredit ? e.amount : 0;
    const debit = !isCredit ? Math.abs(e.amount) : 0;

    totalCredit += credit;
    totalDebit += debit;

    return [
      idx + 1,
      formatDate(e.occurredAt),
      formatExcelText(e.id),
      e.shipmentCode ? formatExcelText(e.shipmentCode) : '""',
      escapeCsvCell(resolveLedgerTypeLabel(e.type)),
      escapeCsvCell(e.title),
      credit,
      debit,
      e.balanceAfter,
      escapeCsvCell(e.note || ''),
    ].join(',');
  });

  const summaryRow = [
    escapeCsvCell(`TỔNG CỘNG PHÁT SINH (${financialLedger.length} bút toán)`),
    '""',
    '""',
    '""',
    '""',
    '""',
    totalCredit,
    totalDebit,
    netBalance,
    '""',
  ].join(',');

  const footerNotes = [
    '',
    `Tổng tiền thu vào (Có): ${totalCredit.toLocaleString('vi-VN')} VNĐ | Tổng tiền cấn trừ (Nợ): ${totalDebit.toLocaleString('vi-VN')} VNĐ.`,
    `Số dư cuối kỳ: ${netBalance.toLocaleString('vi-VN')} VNĐ.`,
    '',
    'Người lập biểu,,,,,,Kế toán viên,,,,,,Kế toán trưởng / Chủ shop',
  ];

  const csvContent = [
    ...headerMetadata,
    tableHeaders.map(escapeCsvCell).join(','),
    ...rows,
    summaryRow,
    ...footerNotes,
  ].join('\r\n');

  const dateStr = new Date().toISOString().slice(0, 10);
  triggerDownload(csvContent, `So_cai_tai_chinh_Nexus_${dateStr}.csv`);
}

/**
 * 3. XUẤT EXCEL DANH SÁCH VẬN ĐƠN (Shipments Export)
 * Phục vụ báo cáo vận đơn hàng ngày cho Shop
 */
export function exportShipmentsToExcel(
  shipments: ShipmentRow[],
  customTitle = 'Danh sách Vận đơn Shop',
): void {
  const totalCod = shipments.reduce((sum, r) => sum + (r.codAmount || 0), 0);
  const totalFee = shipments.reduce((sum, r) => sum + (r.feeEstimate || 0), 0);

  const headerMetadata = [
    'NEXUS LOGISTICS - HỆ THỐNG QUẢN LÝ ĐƠN HÀNG DÀNH CHO SHOP',
    customTitle.toUpperCase(),
    `Thời điểm xuất: ${new Date().toLocaleString('vi-VN')}`,
    `Tổng số lượng: ${shipments.length} đơn hàng`,
    '',
  ];

  const tableHeaders = [
    'STT',
    'Mã vận đơn',
    'Ngày tạo đơn',
    'Người nhận',
    'Số điện thoại',
    'Tỉnh/Thành nhận',
    'Địa chỉ giao hàng',
    'Dịch vụ',
    'Loại hàng',
    'Khối lượng (kg)',
    'Tiền thu hộ COD (VNĐ)',
    'Cước vận chuyển (VNĐ)',
    'Trạng thái đơn hàng',
    'Ghi chú giao hàng',
  ];

  const rows = shipments.map((r, idx) => [
    idx + 1,
    formatExcelText(r.shipment.code),
    formatDate(r.shipment.createdAt),
    escapeCsvCell(r.receiverName),
    formatExcelText(r.receiverPhone),
    escapeCsvCell(r.receiverProvince),
    escapeCsvCell(r.receiverAddress),
    escapeCsvCell(r.serviceType || 'Tiêu chuẩn'),
    escapeCsvCell(r.itemType || 'Hàng thông thường'),
    r.weightKg || 0.5,
    r.codAmount || 0,
    r.feeEstimate || 0,
    escapeCsvCell(resolveShipmentStatusLabel(r.shipment)),
    escapeCsvCell(r.deliveryNote || ''),
  ].join(','));

  const summaryRow = [
    escapeCsvCell(`TỔNG CỘNG (${shipments.length} đơn)`),
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    '""',
    totalCod,
    totalFee,
    '""',
    '""',
  ].join(',');

  const csvContent = [
    ...headerMetadata,
    tableHeaders.map(escapeCsvCell).join(','),
    ...rows,
    summaryRow,
  ].join('\r\n');

  const dateStr = new Date().toISOString().slice(0, 10);
  triggerDownload(csvContent, `Danh_sach_van_don_${dateStr}.csv`);
}
