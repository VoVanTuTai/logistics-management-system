import * as XLSX from 'xlsx';
import type { CreateShipmentForm, HubLocationOption } from '../types';
import { computeEstimatedFee } from '../api';

export type BulkRowSubmitStatus = 'IDLE' | 'CREATING' | 'SUCCESS' | 'ERROR';

export interface BulkImportRow {
  id: string;
  rowNumber: number;
  receiverName: string;
  receiverPhone: string;
  receiverAddressDetail: string;
  receiverProvinceInput: string;
  receiverWardInput: string;
  receiverHubCodeInput: string;
  matchedHub: HubLocationOption | null;
  hubMatchNote: string | null;
  itemType: string;
  weightKg: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  volumetricWeightKg: number;
  codAmount: number;
  serviceType: 'STANDARD' | 'EXPRESS' | 'SAME_DAY';
  inspectionPolicy: 'NONE' | 'VIEW_ONLY' | 'TRY_ON';
  deliveryNote: string;
  estimatedFee: number;
  errors: string[];
  selected: boolean;
  submitStatus: BulkRowSubmitStatus;
  createdCode?: string;
  actualFee?: number;
  submitError?: string;
}

const TEMPLATE_HEADERS = [
  'Họ tên người nhận (*)',
  'SĐT người nhận (*)',
  'Địa chỉ chi tiết (*)',
  'Tỉnh/Thành phố (*)',
  'Phường/Xã',
  'Mã Hub nhận',
  'Loại hàng hóa',
  'Khối lượng (kg) (*)',
  'Dài (cm)',
  'Rộng (cm)',
  'Cao (cm)',
  'Tiền thu hộ COD (VND)',
  'Gói dịch vụ',
  'Quy định kiểm hàng',
  'Ghi chú giao hàng',
];

function stripAccents(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeHeaderKey(rawKey: string): string {
  return stripAccents(rawKey).replace(/[^a-z0-9]/g, '');
}

function normalizePhone(rawValue: unknown): string {
  const str = String(rawValue ?? '').trim();
  if (!str) return '';
  const digitsOnly = str.replace(/[^\d+]/g, '');
  if (/^\d{9}$/.test(digitsOnly) && !digitsOnly.startsWith('0')) {
    return `0${digitsOnly}`;
  }
  return digitsOnly;
}

function parseNumberValue(rawValue: unknown, fallback = 0): number {
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    return rawValue;
  }
  const str = String(rawValue ?? '').trim();
  if (!str) return fallback;
  // Support Vietnamese formatted numbers like 150.000 or 150,000 or 1.5 / 1,5
  const cleaned = str.replace(/\s+/g, '').replace(/đ|vnd/gi, '');
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    return Number(cleaned.replace(/\./g, ''));
  }
  if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
    return Number(cleaned.replace(/,/g, ''));
  }
  const normalized = cleaned.replace(/,/g, '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseServiceType(rawValue: unknown): 'STANDARD' | 'EXPRESS' | 'SAME_DAY' {
  const norm = stripAccents(String(rawValue ?? ''));
  if (!norm) return 'STANDARD';
  if (
    norm.includes('same') ||
    norm.includes('hoa toc') ||
    norm.includes('trong ngay') ||
    norm === 'sameday'
  ) {
    return 'SAME_DAY';
  }
  if (norm.includes('express') || norm.includes('nhanh') || norm.includes('24h')) {
    return 'EXPRESS';
  }
  return 'STANDARD';
}

function parseInspectionPolicy(rawValue: unknown): 'NONE' | 'VIEW_ONLY' | 'TRY_ON' {
  const norm = stripAccents(String(rawValue ?? ''));
  if (!norm) return 'VIEW_ONLY';
  if (norm.includes('try') || norm.includes('thu') || norm.includes('dong kiem va thu')) {
    return 'TRY_ON';
  }
  if (norm.includes('none') || norm.includes('khong cho xem') || norm === 'khong') {
    return 'NONE';
  }
  return 'VIEW_ONLY';
}

function matchHubLocation(
  hubLocations: HubLocationOption[],
  hubCodeInput: string,
  provinceInput: string,
  wardInput: string,
): { hub: HubLocationOption | null; note: string | null } {
  if (hubLocations.length === 0) {
    return { hub: null, note: null };
  }

  const normalizedHubCode = hubCodeInput.trim().toUpperCase();
  if (normalizedHubCode) {
    const exactCode = hubLocations.find(
      (hub) => hub.hubCode.trim().toUpperCase() === normalizedHubCode,
    );
    if (exactCode) {
      return { hub: exactCode, note: null };
    }
  }

  const normProv = stripAccents(provinceInput)
    .replace(/^(tp\.?\s*|thanh pho\s+|tinh\s+)/, '')
    .trim();
  const normWard = stripAccents(wardInput)
    .replace(/^(phuong\s+|xa\s+|thi tran\s+|quan\s+|huyen\s+)/, '')
    .trim();

  if (normProv) {
    const provinceMatches = hubLocations.filter((hub) => {
      const hProv = stripAccents(hub.province)
        .replace(/^(tp\.?\s*|thanh pho\s+|tinh\s+)/, '')
        .trim();
      return (
        hProv === normProv ||
        hProv.includes(normProv) ||
        normProv.includes(hProv) ||
        (normProv === 'hcm' && hProv.includes('ho chi minh')) ||
        (normProv === 'hn' && hProv.includes('ha noi')) ||
        (normProv === 'dn' && hProv.includes('da nang'))
      );
    });

    if (provinceMatches.length > 0) {
      if (normWard) {
        const wardMatch = provinceMatches.find((hub) => {
          const hWard = stripAccents(hub.ward);
          const hName = stripAccents(hub.hubName);
          return (
            hWard.includes(normWard) ||
            normWard.includes(hWard) ||
            hName.includes(normWard)
          );
        });
        if (wardMatch) {
          return { hub: wardMatch, note: null };
        }
      }
      return {
        hub: provinceMatches[0],
        note: normWard
          ? `Tự động chọn bưu cục gần nhất tại ${provinceMatches[0].province}`
          : `Đã khớp theo tỉnh ${provinceMatches[0].province}`,
      };
    }
  }

  if (normWard) {
    const wardOnlyMatch = hubLocations.find((hub) => {
      const hWard = stripAccents(hub.ward);
      const hName = stripAccents(hub.hubName);
      return hWard.includes(normWard) || hName.includes(normWard);
    });
    if (wardOnlyMatch) {
      return { hub: wardOnlyMatch, note: `Khớp theo phường/bưu cục ${wardOnlyMatch.ward}` };
    }
  }

  return { hub: null, note: null };
}

function estimateRowFee(row: {
  serviceType: 'STANDARD' | 'EXPRESS' | 'SAME_DAY';
  weightKg: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}): { estimatedFee: number; volumetricWeightKg: number } {
  const volumetricWeightKg = Number(
    ((Math.max(row.lengthCm, 0) * Math.max(row.widthCm, 0) * Math.max(row.heightCm, 0)) / 6000).toFixed(2),
  );
  const mockForm = {
    serviceType: row.serviceType,
    weightKg: String(row.weightKg),
    lengthCm: String(row.lengthCm),
    widthCm: String(row.widthCm),
    heightCm: String(row.heightCm),
  } as CreateShipmentForm;
  return {
    estimatedFee: computeEstimatedFee(mockForm),
    volumetricWeightKg,
  };
}

export function validateBulkImportRow(row: BulkImportRow): BulkImportRow {
  const errors: string[] = [];

  if (!row.receiverName.trim()) {
    errors.push('Thiếu họ tên người nhận');
  }

  const digits = row.receiverPhone.replace(/\D/g, '');
  if (!digits) {
    errors.push('Thiếu SĐT người nhận');
  } else if (digits.length < 9 || digits.length > 12) {
    errors.push('SĐT người nhận không hợp lệ (9–12 chữ số)');
  }

  if (!row.receiverAddressDetail.trim()) {
    errors.push('Thiếu địa chỉ chi tiết người nhận');
  }

  if (!row.matchedHub) {
    errors.push('Chưa khớp Bưu cục nhận — vui lòng chọn trực tiếp trên bảng');
  }

  if (!Number.isFinite(row.weightKg) || row.weightKg <= 0) {
    errors.push('Khối lượng (kg) phải lớn hơn 0');
  } else if (row.weightKg > 500) {
    errors.push('Khối lượng vượt quá giới hạn 500 kg/kiện');
  }

  if (row.codAmount < 0) {
    errors.push('Tiền thu hộ COD không được âm');
  }

  const { estimatedFee, volumetricWeightKg } = estimateRowFee(row);

  return {
    ...row,
    estimatedFee,
    volumetricWeightKg,
    errors,
    selected: errors.length === 0 ? row.selected : false,
  };
}

export function updateBulkImportRowHub(
  row: BulkImportRow,
  hubCode: string,
  hubLocations: HubLocationOption[],
): BulkImportRow {
  const selectedHub =
    hubLocations.find((h) => h.hubCode === hubCode) ?? null;
  const updated: BulkImportRow = {
    ...row,
    matchedHub: selectedHub,
    receiverHubCodeInput: selectedHub?.hubCode ?? '',
    receiverProvinceInput: selectedHub?.province ?? row.receiverProvinceInput,
    receiverWardInput: selectedHub?.ward ?? row.receiverWardInput,
    hubMatchNote: selectedHub ? 'Đã chọn thủ công' : null,
    selected: selectedHub ? true : false,
  };
  return validateBulkImportRow(updated);
}

function pickField(record: Record<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    if (record[alias] !== undefined && record[alias] !== null && String(record[alias]).trim() !== '') {
      return record[alias];
    }
  }
  return '';
}

export async function parseExcelOrCsvFile(
  file: File,
  hubLocations: HubLocationOption[],
): Promise<BulkImportRow[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('File không có sheet dữ liệu nào.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawObjects = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: false,
  });

  if (rawObjects.length === 0) {
    throw new Error('File không có dòng dữ liệu nào. Vui lòng kiểm tra lại hoặc dùng file mẫu.');
  }

  const parsedRows: BulkImportRow[] = [];

  rawObjects.forEach((rawObj, index) => {
    const normalizedRecord: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rawObj)) {
      normalizedRecord[normalizeHeaderKey(key)] = value;
    }

    const receiverName = String(
      pickField(normalizedRecord, [
        'hotennguoinhan',
        'tennguoinhan',
        'nguoinhan',
        'receivername',
        'name',
        'khachhang',
      ]),
    ).trim();

    const receiverPhone = normalizePhone(
      pickField(normalizedRecord, [
        'sdtnguoinhan',
        'sodienthoainguoinhan',
        'sodienthoai',
        'sdt',
        'receiverphone',
        'phone',
      ]),
    );

    const receiverAddressDetail = String(
      pickField(normalizedRecord, [
        'diachichitiet',
        'diachinguoinhan',
        'diachi',
        'sonha',
        'receiveraddressdetail',
        'receiveraddress',
        'address',
      ]),
    ).trim();

    const receiverProvinceInput = String(
      pickField(normalizedRecord, [
        'tinhthanhpho',
        'tinhthanh',
        'tinh',
        'thanhpho',
        'receiverprovince',
        'province',
      ]),
    ).trim();

    const receiverWardInput = String(
      pickField(normalizedRecord, [
        'phuongxa',
        'phuong',
        'xa',
        'quanhuyen',
        'receiverward',
        'ward',
      ]),
    ).trim();

    const receiverHubCodeInput = String(
      pickField(normalizedRecord, [
        'mahubnhan',
        'mabuucucnhan',
        'mahub',
        'hubnhan',
        'receiverhubcode',
        'hubcode',
      ]),
    ).trim();

    // Skip completely empty rows
    if (
      !receiverName &&
      !receiverPhone &&
      !receiverAddressDetail &&
      !receiverProvinceInput &&
      !receiverHubCodeInput
    ) {
      return;
    }

    const itemType =
      String(
        pickField(normalizedRecord, [
          'loaihanghoa',
          'loaihang',
          'tenhang',
          'sanpham',
          'itemtype',
          'product',
        ]),
      ).trim() || 'Hàng tiêu dùng';

    const weightKg = parseNumberValue(
      pickField(normalizedRecord, [
        'khoiluongkg',
        'khoiluong',
        'cannangkg',
        'cannang',
        'weightkg',
        'weight',
      ]),
      0,
    );

    const lengthCm = parseNumberValue(
      pickField(normalizedRecord, ['daicm', 'chieudai', 'dai', 'lengthcm', 'length']),
      20,
    );
    const widthCm = parseNumberValue(
      pickField(normalizedRecord, ['rongcm', 'chieurong', 'rong', 'widthcm', 'width']),
      15,
    );
    const heightCm = parseNumberValue(
      pickField(normalizedRecord, ['caocm', 'chieucao', 'cao', 'heightcm', 'height']),
      10,
    );

    const codAmount = parseNumberValue(
      pickField(normalizedRecord, [
        'tienthuhocodvnd',
        'tienthuhocod',
        'tiencod',
        'thuho',
        'codamount',
        'cod',
      ]),
      0,
    );

    const serviceType = parseServiceType(
      pickField(normalizedRecord, ['goidichvu', 'dichvu', 'servicetype', 'service']),
    );

    const inspectionPolicy = parseInspectionPolicy(
      pickField(normalizedRecord, [
        'quydinhkiemhang',
        'kiemhang',
        'inspectionpolicy',
        'inspection',
      ]),
    );

    const deliveryNote = String(
      pickField(normalizedRecord, ['ghichugiaohang', 'ghichu', 'deliverynote', 'note']),
    ).trim();

    const { hub: matchedHub, note: hubMatchNote } = matchHubLocation(
      hubLocations,
      receiverHubCodeInput,
      receiverProvinceInput,
      receiverWardInput,
    );

    const baseRow: BulkImportRow = {
      id: `bulk-${Date.now()}-${index}`,
      rowNumber: index + 2,
      receiverName,
      receiverPhone,
      receiverAddressDetail,
      receiverProvinceInput: receiverProvinceInput || matchedHub?.province || '',
      receiverWardInput: receiverWardInput || matchedHub?.ward || '',
      receiverHubCodeInput: receiverHubCodeInput || matchedHub?.hubCode || '',
      matchedHub,
      hubMatchNote,
      itemType,
      weightKg,
      lengthCm,
      widthCm,
      heightCm,
      volumetricWeightKg: 0,
      codAmount,
      serviceType,
      inspectionPolicy,
      deliveryNote,
      estimatedFee: 0,
      errors: [],
      selected: true,
      submitStatus: 'IDLE',
    };

    parsedRows.push(validateBulkImportRow(baseRow));
  });

  if (parsedRows.length === 0) {
    throw new Error('Không tìm thấy dòng đơn hàng hợp lệ nào trong file.');
  }

  return parsedRows;
}

export function buildDemoSampleRows(hubLocations: HubLocationOption[]): BulkImportRow[] {
  const hub1 = hubLocations[0] ?? null;
  const hub2 = hubLocations[Math.min(1, Math.max(0, hubLocations.length - 1))] ?? hub1;
  const hub3 = hubLocations[Math.min(2, Math.max(0, hubLocations.length - 1))] ?? hub1;

  const samples = [
    {
      receiverName: 'Nguyễn Minh Anh',
      receiverPhone: '0909123456',
      receiverAddressDetail: '128 Nguyễn Văn Bảo',
      hub: hub1,
      itemType: 'Thời trang & Phụ kiện',
      weightKg: 0.8,
      lengthCm: 25,
      widthCm: 20,
      heightCm: 8,
      codAmount: 350000,
      serviceType: 'STANDARD' as const,
      inspectionPolicy: 'VIEW_ONLY' as const,
      deliveryNote: 'Giao giờ hành chính, gọi trước 15 phút',
    },
    {
      receiverName: 'Trần Hoàng Phúc',
      receiverPhone: '0918234567',
      receiverAddressDetail: '45 Lê Lợi, Chung cư Landmark',
      hub: hub2,
      itemType: 'Phụ kiện điện tử (hàng dễ vỡ)',
      weightKg: 1.5,
      lengthCm: 30,
      widthCm: 22,
      heightCm: 15,
      codAmount: 1250000,
      serviceType: 'EXPRESS' as const,
      inspectionPolicy: 'VIEW_ONLY' as const,
      deliveryNote: 'Hàng dễ vỡ, nhẹ tay',
    },
    {
      receiverName: 'Lê Thị Thu Hà',
      receiverPhone: '0987654321',
      receiverAddressDetail: '88 Phan Văn Trị',
      hub: hub3,
      itemType: 'Mỹ phẩm chính hãng',
      weightKg: 0.5,
      lengthCm: 18,
      widthCm: 14,
      heightCm: 10,
      codAmount: 0,
      serviceType: 'SAME_DAY' as const,
      inspectionPolicy: 'NONE' as const,
      deliveryNote: 'Khách đã thanh toán trước, gửi lễ tân nếu vắng',
    },
  ];

  return samples.map((sample, idx) =>
    validateBulkImportRow({
      id: `demo-${Date.now()}-${idx}`,
      rowNumber: idx + 2,
      receiverName: sample.receiverName,
      receiverPhone: sample.receiverPhone,
      receiverAddressDetail: sample.receiverAddressDetail,
      receiverProvinceInput: sample.hub?.province ?? 'TP. Hồ Chí Minh',
      receiverWardInput: sample.hub?.ward ?? '',
      receiverHubCodeInput: sample.hub?.hubCode ?? '',
      matchedHub: sample.hub,
      hubMatchNote: null,
      itemType: sample.itemType,
      weightKg: sample.weightKg,
      lengthCm: sample.lengthCm,
      widthCm: sample.widthCm,
      heightCm: sample.heightCm,
      volumetricWeightKg: 0,
      codAmount: sample.codAmount,
      serviceType: sample.serviceType,
      inspectionPolicy: sample.inspectionPolicy,
      deliveryNote: sample.deliveryNote,
      estimatedFee: 0,
      errors: [],
      selected: true,
      submitStatus: 'IDLE',
    }),
  );
}

export function downloadBulkImportTemplateXlsx(hubLocations: HubLocationOption[]): void {
  const sampleRows = buildDemoSampleRows(hubLocations);

  const orderSheetData = [
    TEMPLATE_HEADERS,
    ...sampleRows.map((row) => [
      row.receiverName,
      row.receiverPhone,
      row.receiverAddressDetail,
      row.matchedHub?.province ?? row.receiverProvinceInput,
      row.matchedHub?.ward ?? row.receiverWardInput,
      row.matchedHub?.hubCode ?? row.receiverHubCodeInput,
      row.itemType,
      row.weightKg,
      row.lengthCm,
      row.widthCm,
      row.heightCm,
      row.codAmount,
      row.serviceType,
      row.inspectionPolicy,
      row.deliveryNote,
    ]),
  ];

  const wb = XLSX.utils.book_new();
  const wsOrders = XLSX.utils.aoa_to_sheet(orderSheetData);
  wsOrders['!cols'] = [
    { wch: 24 },
    { wch: 16 },
    { wch: 32 },
    { wch: 20 },
    { wch: 22 },
    { wch: 16 },
    { wch: 24 },
    { wch: 16 },
    { wch: 10 },
    { wch: 10 },
    { wch: 10 },
    { wch: 18 },
    { wch: 14 },
    { wch: 16 },
    { wch: 32 },
  ];
  XLSX.utils.book_append_sheet(wb, wsOrders, 'DanhSachDonHang');

  const hubSheetData = [
    ['Mã Hub nhận', 'Tên Bưu cục', 'Phường/Xã', 'Tỉnh/Thành phố'],
    ...hubLocations.map((hub) => [hub.hubCode, hub.hubName, hub.ward, hub.province]),
    [],
    ['HƯỚNG DẪN GIÁ TRỊ HỢP LỆ'],
    ['Gói dịch vụ', 'STANDARD (Tiêu chuẩn) | EXPRESS (Nhanh) | SAME_DAY (Hỏa tốc)'],
    ['Quy định kiểm hàng', 'VIEW_ONLY (Cho xem không thử) | TRY_ON (Cho thử hàng) | NONE (Không cho xem)'],
  ];
  const wsHubs = XLSX.utils.aoa_to_sheet(hubSheetData);
  wsHubs['!cols'] = [{ wch: 18 }, { wch: 34 }, { wch: 24 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(wb, wsHubs, 'DanhMucBuuCuc');

  XLSX.writeFile(wb, `Nexus_Express_Mau_Nhap_Don_Hang_Loat.xlsx`);
}

export function downloadBulkImportTemplateCsv(hubLocations: HubLocationOption[]): void {
  const sampleRows = buildDemoSampleRows(hubLocations);
  const rows = [
    TEMPLATE_HEADERS,
    ...sampleRows.map((row) => [
      row.receiverName,
      row.receiverPhone,
      row.receiverAddressDetail,
      row.matchedHub?.province ?? row.receiverProvinceInput,
      row.matchedHub?.ward ?? row.receiverWardInput,
      row.matchedHub?.hubCode ?? row.receiverHubCodeInput,
      row.itemType,
      row.weightKg,
      row.lengthCm,
      row.widthCm,
      row.heightCm,
      row.codAmount,
      row.serviceType,
      row.inspectionPolicy,
      row.deliveryNote,
    ]),
  ];

  const csvContent =
    '\uFEFF' +
    rows
      .map((line) => line.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Nexus_Express_Mau_Nhap_Don_Hang_Loat.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportBulkImportResultsXlsx(rows: BulkImportRow[]): void {
  const data = [
    [
      'Dòng Excel',
      'Trạng thái',
      'Mã vận đơn (AWB)',
      'Người nhận',
      'SĐT người nhận',
      'Địa chỉ nhận',
      'Bưu cục nhận',
      'Khối lượng (kg)',
      'Tiền thu hộ COD (VND)',
      'Cước phí (VND)',
      'Ghi chú / Lý do lỗi',
    ],
    ...rows.map((row) => [
      row.rowNumber,
      row.submitStatus === 'SUCCESS'
        ? 'Thành công'
        : row.submitStatus === 'ERROR'
          ? 'Thất bại'
          : row.errors.length > 0
            ? 'Lỗi dữ liệu'
            : 'Chưa tạo',
      row.createdCode ?? '',
      row.receiverName,
      row.receiverPhone,
      row.receiverAddressDetail,
      row.matchedHub ? `${row.matchedHub.hubCode} - ${row.matchedHub.hubName}` : '',
      row.weightKg,
      row.codAmount,
      row.actualFee ?? row.estimatedFee,
      row.submitError ?? row.errors.join('; '),
    ]),
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = [
    { wch: 11 },
    { wch: 14 },
    { wch: 18 },
    { wch: 22 },
    { wch: 14 },
    { wch: 30 },
    { wch: 28 },
    { wch: 14 },
    { wch: 16 },
    { wch: 15 },
    { wch: 34 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'KetQuaNhapDon');
  XLSX.writeFile(wb, `Nexus_Express_KetQua_Import_${Date.now()}.xlsx`);
}
