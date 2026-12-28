import React, { useMemo, useRef, useState } from 'react';
import type { HubLocationOption } from '../../types';
import { formatCurrency } from '../../api';
import {
  buildDemoSampleRows,
  downloadBulkImportTemplateCsv,
  downloadBulkImportTemplateXlsx,
  exportBulkImportResultsXlsx,
  parseExcelOrCsvFile,
  updateBulkImportRowHub,
  type BulkImportRow,
} from '../../utils/excelShipmentImporter';

export interface BulkCreateSingleResult {
  code: string;
  actualFee: number;
}

export interface BulkExcelImportPanelProps {
  hubLocations: HubLocationOption[];
  lockedSenderHub: HubLocationOption | null;
  isNegativeBalanceLocked: boolean;
  netBalance: number;
  onCreateSingleRow: (row: BulkImportRow) => Promise<BulkCreateSingleResult>;
  onCreateBulkPickup: (shipmentCodes: string[]) => Promise<string | null>;
  onPrintCreatedCodes: (shipmentCodes: string[]) => void;
  onNavigateShipments: () => void;
  onOpenTopupModal: () => void;
}

type FilterMode = 'ALL' | 'VALID' | 'INVALID' | 'CREATED';

const SERVICE_LABEL: Record<BulkImportRow['serviceType'], string> = {
  STANDARD: 'Tiêu chuẩn',
  EXPRESS: 'Giao nhanh',
  SAME_DAY: 'Hỏa tốc',
};

export function BulkExcelImportPanel({
  hubLocations,
  lockedSenderHub,
  isNegativeBalanceLocked,
  netBalance,
  onCreateSingleRow,
  onCreateBulkPickup,
  onPrintCreatedCodes,
  onNavigateShipments,
  onOpenTopupModal,
}: BulkExcelImportPanelProps): React.JSX.Element {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<BulkImportRow[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [filterMode, setFilterMode] = useState<FilterMode>('ALL');
  const [autoRequestPickup, setAutoRequestPickup] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [batchSummary, setBatchSummary] = useState<{
    succeededCodes: string[];
    failedCount: number;
    pickupCode: string | null;
    pickupWarning: string | null;
  } | null>(null);

  const stats = useMemo(() => {
    const total = rows.length;
    const valid = rows.filter((r) => r.errors.length === 0).length;
    const invalid = total - valid;
    const created = rows.filter((r) => r.submitStatus === 'SUCCESS').length;
    const selectedReady = rows.filter(
      (r) => r.selected && r.errors.length === 0 && r.submitStatus !== 'SUCCESS',
    );
    const totalEstimatedFee = selectedReady.reduce((sum, r) => sum + (r.actualFee ?? r.estimatedFee), 0);
    const totalCod = selectedReady.reduce((sum, r) => sum + r.codAmount, 0);
    return {
      total,
      valid,
      invalid,
      created,
      selectedReadyCount: selectedReady.length,
      totalEstimatedFee,
      totalCod,
    };
  }, [rows]);

  const filteredRows = useMemo(() => {
    switch (filterMode) {
      case 'VALID':
        return rows.filter((r) => r.errors.length === 0 && r.submitStatus !== 'SUCCESS');
      case 'INVALID':
        return rows.filter((r) => r.errors.length > 0 || r.submitStatus === 'ERROR');
      case 'CREATED':
        return rows.filter((r) => r.submitStatus === 'SUCCESS');
      default:
        return rows;
    }
  }, [rows, filterMode]);

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    setParseError(null);
    setBatchSummary(null);

    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      setParseError('Định dạng file không được hỗ trợ. Vui lòng chọn file .xlsx, .xls hoặc .csv.');
      return;
    }

    try {
      const parsed = await parseExcelOrCsvFile(file, hubLocations);
      setRows(parsed);
      setFileName(file.name);
      setFilterMode('ALL');
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Không đọc được file Excel/CSV.');
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleLoadDemoSample = () => {
    setParseError(null);
    setBatchSummary(null);
    const demoRows = buildDemoSampleRows(hubLocations);
    setRows(demoRows);
    setFileName('Mau_Demo_3_Don_Hang.xlsx');
    setFilterMode('ALL');
  };

  const handleClearAll = () => {
    if (isSubmitting) return;
    setRows([]);
    setFileName(null);
    setParseError(null);
    setBatchSummary(null);
    setProgress({ done: 0, total: 0 });
    setFilterMode('ALL');
  };

  const toggleSelectAllValid = (checked: boolean) => {
    setRows((prev) =>
      prev.map((row) =>
        row.errors.length === 0 && row.submitStatus !== 'SUCCESS'
          ? { ...row, selected: checked }
          : row,
      ),
    );
  };

  const toggleSelectRow = (rowId: string) => {
    setRows((prev) =>
      prev.map((row) =>
        row.id === rowId && row.errors.length === 0 && row.submitStatus !== 'SUCCESS'
          ? { ...row, selected: !row.selected }
          : row,
      ),
    );
  };

  const handleHubChange = (rowId: string, hubCode: string) => {
    setRows((prev) =>
      prev.map((row) =>
        row.id === rowId ? updateBulkImportRowHub(row, hubCode, hubLocations) : row,
      ),
    );
  };

  const handleRemoveRow = (rowId: string) => {
    setRows((prev) => prev.filter((row) => row.id !== rowId));
  };

  const handleSubmitBatch = async () => {
    if (isNegativeBalanceLocked) {
      onOpenTopupModal();
      return;
    }

    const targets = rows.filter(
      (r) => r.selected && r.errors.length === 0 && r.submitStatus !== 'SUCCESS',
    );
    if (targets.length === 0) return;

    setIsSubmitting(true);
    setBatchSummary(null);
    setProgress({ done: 0, total: targets.length });

    const succeededCodes: string[] = [];
    let failedCount = 0;

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      setRows((prev) =>
        prev.map((r) =>
          r.id === target.id ? { ...r, submitStatus: 'CREATING', submitError: undefined } : r,
        ),
      );

      try {
        const created = await onCreateSingleRow(target);
        succeededCodes.push(created.code);
        setRows((prev) =>
          prev.map((r) =>
            r.id === target.id
              ? {
                  ...r,
                  submitStatus: 'SUCCESS',
                  createdCode: created.code,
                  actualFee: created.actualFee,
                  selected: false,
                }
              : r,
          ),
        );
      } catch (err) {
        failedCount += 1;
        const message = err instanceof Error ? err.message : 'Tạo đơn thất bại';
        setRows((prev) =>
          prev.map((r) =>
            r.id === target.id ? { ...r, submitStatus: 'ERROR', submitError: message } : r,
          ),
        );
      } finally {
        setProgress({ done: i + 1, total: targets.length });
      }
    }

    let pickupCode: string | null = null;
    let pickupWarning: string | null = null;
    if (autoRequestPickup && succeededCodes.length > 0) {
      try {
        pickupCode = await onCreateBulkPickup(succeededCodes);
      } catch (err) {
        pickupWarning =
          err instanceof Error ? err.message : 'Đã tạo đơn nhưng chưa tạo được yêu cầu lấy hàng.';
      }
    }

    setBatchSummary({
      succeededCodes,
      failedCount,
      pickupCode,
      pickupWarning,
    });
    setIsSubmitting(false);
  };

  const allValidSelected =
    stats.valid - stats.created > 0 &&
    stats.selectedReadyCount === stats.valid - stats.created;

  return (
    <div className="bulk-import-container">
      {/* HEADER & TEMPLATE BAR */}
      <section className="form-section-card bulk-import-hero">
        <div className="bulk-import-hero__top">
          <div className="form-section-title-group">
            <div className="form-section-icon bulk-import-icon">
              <span className="material-symbols-outlined">upload_file</span>
            </div>
            <div>
              <h3>Nhập đơn hàng loạt từ Excel / CSV</h3>
              <p className="form-section-subtitle">
                Tự động đối chiếu Bưu cục nhận, tính trọng lượng quy đổi IATA (D×R×C)/6000 và kiểm tra hợp lệ từng dòng trước khi phát hành.
              </p>
            </div>
          </div>

          <div className="bulk-import-template-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => downloadBulkImportTemplateXlsx(hubLocations)}
              disabled={hubLocations.length === 0}
              title="Tải file Excel mẫu kèm danh mục Bưu cục nhận đang hoạt động"
            >
              <span className="material-symbols-outlined" style={{ fontSize: '16px', color: '#059669' }}>
                table_view
              </span>
              <span>Tải mẫu Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => downloadBulkImportTemplateCsv(hubLocations)}
              disabled={hubLocations.length === 0}
            >
              <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
                description
              </span>
              <span>Mẫu CSV</span>
            </button>
          </div>
        </div>

        {/* 3-STEP MICRO GUIDE */}
        <div className="bulk-import-steps">
          <div className="bulk-import-step">
            <span className="bulk-import-step__num">1</span>
            <span>Tải file mẫu Excel đã điền sẵn danh mục Hub</span>
          </div>
          <span className="material-symbols-outlined bulk-import-step__arrow">chevron_right</span>
          <div className="bulk-import-step">
            <span className="bulk-import-step__num">2</span>
            <span>Tải lên để kiểm tra lỗi &amp; chỉnh bưu cục trực tiếp</span>
          </div>
          <span className="material-symbols-outlined bulk-import-step__arrow">chevron_right</span>
          <div className="bulk-import-step">
            <span className="bulk-import-step__num">3</span>
            <span>Phát hành hàng loạt &amp; in tem A5 / K80 / 100×150</span>
          </div>
        </div>

        {/* DROPZONE */}
        <div
          className={`bulk-dropzone ${isDragging ? 'bulk-dropzone--dragging' : ''} ${rows.length > 0 ? 'bulk-dropzone--compact' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const droppedFile = e.dataTransfer.files?.[0];
            void handleFile(droppedFile);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            style={{ display: 'none' }}
            onChange={(e) => void handleFile(e.target.files?.[0])}
          />
          <div className="bulk-dropzone__icon">
            <span className="material-symbols-outlined">cloud_upload</span>
          </div>
          <div className="bulk-dropzone__text">
            <strong>
              {fileName
                ? `Đang mở: ${fileName} — Bấm hoặc kéo thả file khác để thay thế`
                : 'Kéo thả file Excel / CSV vào đây hoặc bấm để chọn file từ máy tính'}
            </strong>
            <span>Hỗ trợ .xlsx, .xls, .csv (tối đa 500 đơn/lần)</span>
          </div>
          <div
            className="bulk-dropzone__actions"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
                folder_open
              </span>
              <span>Chọn file</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleLoadDemoSample}
              disabled={hubLocations.length === 0 || isSubmitting}
              title="Nạp nhanh 3 đơn hàng mẫu hợp lệ để kiểm thử"
            >
              <span className="material-symbols-outlined" style={{ fontSize: '16px', color: '#0052cc' }}>
                auto_awesome
              </span>
              <span>Nạp 3 đơn mẫu nhanh</span>
            </button>
          </div>
        </div>

        {parseError ? (
          <div className="bulk-alert bulk-alert--error">
            <span className="material-symbols-outlined">error</span>
            <span>{parseError}</span>
          </div>
        ) : null}

        {!lockedSenderHub ? (
          <div className="bulk-alert bulk-alert--error">
            <span className="material-symbols-outlined">warning</span>
            <span>Tài khoản merchant chưa được gán kho/bưu cục gửi cố định. Không thể phát hành đơn hàng loạt.</span>
          </div>
        ) : null}

        {isNegativeBalanceLocked ? (
          <div className="bulk-alert bulk-alert--error">
            <span className="material-symbols-outlined">lock</span>
            <span>
              Tài khoản đang tạm khóa tạo đơn do dư nợ cước vượt hạn mức ({formatCurrency(netBalance)}).
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ marginLeft: 'auto' }}
              onClick={onOpenTopupModal}
            >
              Nạp cước VietQR
            </button>
          </div>
        ) : null}
      </section>

      {/* PREVIEW & VALIDATION TABLE */}
      {rows.length > 0 ? (
        <section className="form-section-card bulk-preview-card">
          {/* KPI SUMMARY */}
          <div className="bulk-kpi-grid">
            <div className="bulk-kpi-item">
              <span className="bulk-kpi-label">Tổng dòng đọc được</span>
              <strong className="bulk-kpi-value">{stats.total}</strong>
            </div>
            <div className="bulk-kpi-item bulk-kpi-item--success">
              <span className="bulk-kpi-label">Hợp lệ sẵn sàng</span>
              <strong className="bulk-kpi-value">{stats.valid}</strong>
            </div>
            <div className={`bulk-kpi-item ${stats.invalid > 0 ? 'bulk-kpi-item--danger' : ''}`}>
              <span className="bulk-kpi-label">Cần kiểm tra / Lỗi</span>
              <strong className="bulk-kpi-value">{stats.invalid}</strong>
            </div>
            <div className="bulk-kpi-item bulk-kpi-item--primary">
              <span className="bulk-kpi-label">Cước dự kiến / Tổng COD ({stats.selectedReadyCount} đơn)</span>
              <strong className="bulk-kpi-value bulk-kpi-value--sm">
                {formatCurrency(stats.totalEstimatedFee)}
                <span className="bulk-kpi-sub"> · COD {formatCurrency(stats.totalCod)}</span>
              </strong>
            </div>
          </div>

          {/* POST-IMPORT SUCCESS BANNER */}
          {batchSummary ? (
            <div
              className={`bulk-alert ${
                batchSummary.succeededCodes.length > 0 ? 'bulk-alert--success' : 'bulk-alert--error'
              }`}
            >
              <span className="material-symbols-outlined">
                {batchSummary.succeededCodes.length > 0 ? 'check_circle' : 'error'}
              </span>
              <div style={{ flex: 1 }}>
                <strong>
                  Đã phát hành thành công {batchSummary.succeededCodes.length} vận đơn
                  {batchSummary.failedCount > 0 ? ` (${batchSummary.failedCount} đơn thất bại)` : ''}!
                </strong>
                {batchSummary.pickupCode ? (
                  <div style={{ fontSize: '12.5px', marginTop: '2px' }}>
                    Đã tự động gom yêu cầu lấy hàng: <strong>{batchSummary.pickupCode}</strong>
                  </div>
                ) : null}
                {batchSummary.pickupWarning ? (
                  <div style={{ fontSize: '12.5px', marginTop: '2px', color: '#b45309' }}>
                    Lưu ý lấy hàng: {batchSummary.pickupWarning}
                  </div>
                ) : null}
              </div>
              <div className="bulk-alert__actions">
                {batchSummary.succeededCodes.length > 0 ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onPrintCreatedCodes(batchSummary.succeededCodes)}
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
                        print
                      </span>
                      <span>In hàng loạt ({batchSummary.succeededCodes.length})</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => exportBulkImportResultsXlsx(rows)}
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
                        download
                      </span>
                      <span>Tải kết quả (.xlsx)</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={onNavigateShipments}
                    >
                      Xem danh sách
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* TOOLBAR */}
          <div className="bulk-toolbar">
            <div className="bulk-filter-pills">
              <button
                type="button"
                className={`bulk-pill ${filterMode === 'ALL' ? 'bulk-pill--active' : ''}`}
                onClick={() => setFilterMode('ALL')}
              >
                Tất cả ({stats.total})
              </button>
              <button
                type="button"
                className={`bulk-pill ${filterMode === 'VALID' ? 'bulk-pill--active' : ''}`}
                onClick={() => setFilterMode('VALID')}
              >
                Hợp lệ ({stats.valid - stats.created})
              </button>
              <button
                type="button"
                className={`bulk-pill ${filterMode === 'INVALID' ? 'bulk-pill--active' : ''}`}
                onClick={() => setFilterMode('INVALID')}
              >
                Lỗi ({stats.invalid})
              </button>
              {stats.created > 0 ? (
                <button
                  type="button"
                  className={`bulk-pill ${filterMode === 'CREATED' ? 'bulk-pill--active' : ''}`}
                  onClick={() => setFilterMode('CREATED')}
                >
                  Đã tạo ({stats.created})
                </button>
              ) : null}
            </div>

            <div className="bulk-toolbar__right">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleClearAll}
                disabled={isSubmitting}
              >
                <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
                  delete_sweep
                </span>
                <span>Xóa bảng</span>
              </button>
            </div>
          </div>

          {/* DATA TABLE */}
          <div className="bulk-table-wrap">
            <table className="bulk-table">
              <thead>
                <tr>
                  <th style={{ width: '40px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={allValidSelected}
                      disabled={isSubmitting || stats.valid - stats.created === 0}
                      onChange={(e) => toggleSelectAllValid(e.target.checked)}
                      aria-label="Chọn tất cả dòng hợp lệ"
                    />
                  </th>
                  <th style={{ width: '58px' }}>Dòng</th>
                  <th style={{ minWidth: '175px' }}>Trạng thái</th>
                  <th style={{ minWidth: '180px' }}>Người nhận</th>
                  <th style={{ minWidth: '250px' }}>Địa chỉ &amp; Bưu cục nhận</th>
                  <th style={{ minWidth: '150px' }}>Kiện hàng &amp; IATA</th>
                  <th style={{ minWidth: '120px' }}>Dịch vụ / COD</th>
                  <th style={{ minWidth: '115px', textAlign: 'right' }}>Cước phí</th>
                  <th style={{ width: '48px' }} />
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => {
                  const isValid = row.errors.length === 0;
                  const isCreated = row.submitStatus === 'SUCCESS';
                  const isCreating = row.submitStatus === 'CREATING';
                  const hasSubmitError = row.submitStatus === 'ERROR';

                  return (
                    <tr
                      key={row.id}
                      className={
                        isCreated
                          ? 'bulk-row--success'
                          : !isValid || hasSubmitError
                            ? 'bulk-row--error'
                            : ''
                      }
                    >
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={row.selected}
                          disabled={!isValid || isCreated || isSubmitting}
                          onChange={() => toggleSelectRow(row.id)}
                          aria-label={`Chọn dòng ${row.rowNumber}`}
                        />
                      </td>
                      <td className="bulk-cell-mono">#{row.rowNumber}</td>
                      <td>
                        {isCreated ? (
                          <div className="bulk-status-stack">
                            <span className="bulk-badge bulk-badge--success">
                              <span className="material-symbols-outlined">check_circle</span>
                              Đã tạo
                            </span>
                            <strong className="bulk-awb-code">{row.createdCode}</strong>
                          </div>
                        ) : isCreating ? (
                          <span className="bulk-badge bulk-badge--info">
                            <span className="material-symbols-outlined">progress_activity</span>
                            Đang tạo...
                          </span>
                        ) : hasSubmitError ? (
                          <div className="bulk-status-stack">
                            <span className="bulk-badge bulk-badge--danger">
                              <span className="material-symbols-outlined">error</span>
                              Thất bại
                            </span>
                            <span className="bulk-error-hint">{row.submitError}</span>
                          </div>
                        ) : isValid ? (
                          <span className="bulk-badge bulk-badge--valid">
                            <span className="material-symbols-outlined">verified</span>
                            Hợp lệ
                          </span>
                        ) : (
                          <div className="bulk-status-stack">
                            <span className="bulk-badge bulk-badge--danger">
                              <span className="material-symbols-outlined">warning</span>
                              {row.errors.length} lỗi
                            </span>
                            <span className="bulk-error-hint">{row.errors.join(' • ')}</span>
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="bulk-cell-primary">{row.receiverName || '—'}</div>
                        <div className="bulk-cell-sub">{row.receiverPhone || 'Chưa có SĐT'}</div>
                      </td>
                      <td>
                        <div className="bulk-cell-primary" title={row.receiverAddressDetail}>
                          {row.receiverAddressDetail || '—'}
                        </div>
                        <select
                          className={`bulk-hub-select ${!row.matchedHub ? 'bulk-hub-select--error' : ''}`}
                          value={row.matchedHub?.hubCode ?? ''}
                          disabled={isCreated || isSubmitting}
                          onChange={(e) => handleHubChange(row.id, e.target.value)}
                        >
                          <option value="">-- Chọn bưu cục nhận --</option>
                          {hubLocations.map((hub) => (
                            <option key={hub.hubCode} value={hub.hubCode}>
                              {hub.hubCode} · {hub.ward}, {hub.province}
                            </option>
                          ))}
                        </select>
                        {row.hubMatchNote && row.matchedHub ? (
                          <div className="bulk-hub-note">{row.hubMatchNote}</div>
                        ) : null}
                      </td>
                      <td>
                        <div className="bulk-cell-primary">{row.itemType}</div>
                        <div className="bulk-cell-sub">
                          {row.weightKg} kg · {row.lengthCm}×{row.widthCm}×{row.heightCm} cm
                          {row.volumetricWeightKg > row.weightKg
                            ? ` (QĐ ${row.volumetricWeightKg} kg)`
                            : ''}
                        </div>
                      </td>
                      <td>
                        <span className="bulk-service-tag">{SERVICE_LABEL[row.serviceType]}</span>
                        <div className="bulk-cell-sub" style={{ marginTop: '4px' }}>
                          COD: <strong>{formatCurrency(row.codAmount)}</strong>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <strong className="bulk-fee-val">
                          {formatCurrency(row.actualFee ?? row.estimatedFee)}
                        </strong>
                        <div className="bulk-cell-sub">
                          {row.actualFee !== undefined ? 'Cước thực tế' : 'Dự kiến'}
                        </div>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {!isCreated ? (
                          <button
                            type="button"
                            className="bulk-remove-btn"
                            onClick={() => handleRemoveRow(row.id)}
                            disabled={isSubmitting}
                            title="Xóa dòng này khỏi lô import"
                          >
                            <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>
                              close
                            </span>
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* LIVE PROGRESS BAR */}
          {isSubmitting && progress.total > 0 ? (
            <div className="bulk-progress-wrap">
              <div className="bulk-progress-meta">
                <span>
                  Đang phát hành vận đơn lên hệ thống... ({progress.done}/{progress.total})
                </span>
                <strong>{Math.round((progress.done / progress.total) * 100)}%</strong>
              </div>
              <div className="bulk-progress-track">
                <div
                  className="bulk-progress-fill"
                  style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                />
              </div>
            </div>
          ) : null}

          {/* STICKY ACTION FOOTER */}
          <div className="bulk-footer-bar">
            <label className="bulk-pickup-checkbox">
              <input
                type="checkbox"
                checked={autoRequestPickup}
                disabled={isSubmitting}
                onChange={(e) => setAutoRequestPickup(e.target.checked)}
              />
              <span>
                Tự động gom tạo <strong>1 Yêu cầu lấy hàng (Pickup)</strong> cho toàn bộ đơn phát hành thành công
              </span>
            </label>

            <div className="bulk-footer-bar__actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  isSubmitting ||
                  !lockedSenderHub ||
                  isNegativeBalanceLocked ||
                  stats.selectedReadyCount === 0
                }
                onClick={() => void handleSubmitBatch()}
              >
                <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>
                  rocket_launch
                </span>
                <span>
                  {isSubmitting
                    ? `Đang tạo (${progress.done}/${progress.total})...`
                    : `Phát hành ${stats.selectedReadyCount} vận đơn hợp lệ`}
                </span>
              </button>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
