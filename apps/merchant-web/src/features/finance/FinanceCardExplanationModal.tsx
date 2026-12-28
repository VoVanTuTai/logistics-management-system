import React, { useEffect, useState } from 'react';

export type FinanceExplanationTab =
  | 'lifecycle'
  | 'netBalance'
  | 'deliveredCod'
  | 'deliveringCod'
  | 'incurredFee';

export interface FinanceCardExplanationModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: FinanceExplanationTab;
  onOpenBankModal?: () => void;
  onOpenTopupModal?: () => void;
}

const TABS: { id: FinanceExplanationTab; label: string }[] = [
  { id: 'lifecycle', label: 'Tổng quan đối soát' },
  { id: 'netBalance', label: 'Số dư ròng' },
  { id: 'deliveredCod', label: 'COD đã thu' },
  { id: 'deliveringCod', label: 'COD đang giao' },
  { id: 'incurredFee', label: 'Cước & Hạn mức nợ' },
];

export function FinanceCardExplanationModal({
  isOpen,
  onClose,
  initialTab = 'lifecycle',
  onOpenBankModal,
  onOpenTopupModal,
}: FinanceCardExplanationModalProps): React.JSX.Element | null {
  const [activeTab, setActiveTab] = useState<FinanceExplanationTab>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="ops-modal-backdrop" onClick={onClose}>
      <div
        className="ops-modal-card finance-explain-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Giải thích chỉ số tài chính"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="finance-explain-header">
          <div>
            <h3 className="finance-explain-title">Giải thích chỉ số tài chính</h3>
            <p className="finance-explain-subtitle">
              Định nghĩa ngắn gọn và công thức tính các chỉ số trên màn hình đối soát.
            </p>
          </div>
          <button
            type="button"
            className="ops-modal-close-btn"
            onClick={onClose}
            aria-label="Đóng"
          >
            ✕
          </button>
        </div>

        <div className="finance-explain-tabs" role="tablist">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`finance-explain-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="finance-explain-body">
          {activeTab === 'lifecycle' ? (
            <div className="fin-doc-section">
              <p className="fin-doc-lead">
                Hệ thống tự động cấn trừ cước vận chuyển vào tiền thu hộ (COD) của các đơn đã giao
                thành công, sau đó chuyển phần còn lại về tài khoản ngân hàng của shop theo lịch cố định.
              </p>

              <div className="fin-doc-formula">
                Số tiền thực nhận = COD đã thu − Cước phát sinh trong kỳ
              </div>

              <div className="fin-doc-block">
                <h4>Quy trình 4 bước</h4>
                <ol className="fin-doc-list">
                  <li>
                    <strong>Tạo đơn:</strong> Ghi nhận cước vận chuyển phát sinh theo khối lượng và tuyến giao.
                  </li>
                  <li>
                    <strong>Đang giao:</strong> Tiền thu hộ nằm ở mục <em>COD đang giao (Dự kiến)</em>, chưa cộng vào số dư khả dụng.
                  </li>
                  <li>
                    <strong>Giao thành công:</strong> Tiền thu hộ chuyển sang <em>COD đã thu</em> và cộng vào <em>Số dư ròng</em>.
                  </li>
                  <li>
                    <strong>Chuyển khoản (T2 – T4 – T6):</strong> Khi số dư ròng dương, hệ thống tự động chuyển về tài khoản thụ hưởng.
                  </li>
                </ol>
              </div>
            </div>
          ) : null}

          {activeTab === 'netBalance' ? (
            <div className="fin-doc-section">
              <p className="fin-doc-lead">
                <strong>Số dư ròng khả dụng</strong> là số tiền thực tế còn lại sau khi lấy tiền COD
                đã thu trừ đi toàn bộ cước vận chuyển phát sinh.
              </p>

              <div className="fin-doc-formula">
                Số dư ròng = COD đã thu − Cước phát sinh
              </div>

              <div className="fin-doc-block">
                <h4>Cách đọc giá trị</h4>
                <ul className="fin-doc-list">
                  <li>
                    <strong>Số dương (&gt; 0đ):</strong> Tiền shop sẽ được chuyển khoản vào kỳ đối soát kế tiếp.
                  </li>
                  <li>
                    <strong>Số âm (&lt; 0đ):</strong> Tổng cước đang lớn hơn COD đã thu (thường gặp với đơn không COD hoặc đơn hoàn).
                  </li>
                </ul>
              </div>

              <div className="fin-doc-block">
                <h4>Ví dụ minh họa</h4>
                <table className="fin-doc-table">
                  <tbody>
                    <tr>
                      <td>COD đã thu từ đơn giao thành công</td>
                      <td className="text-right"><strong>+1.000.000đ</strong></td>
                    </tr>
                    <tr>
                      <td>Tổng cước vận chuyển phát sinh</td>
                      <td className="text-right"><strong>−120.000đ</strong></td>
                    </tr>
                    <tr>
                      <td><strong>Số dư ròng thực nhận</strong></td>
                      <td className="text-right"><strong>880.000đ</strong></td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {onOpenBankModal ? (
                <div className="fin-doc-action">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      onClose();
                      onOpenBankModal();
                    }}
                  >
                    Cập nhật tài khoản nhận tiền
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {activeTab === 'deliveredCod' ? (
            <div className="fin-doc-section">
              <p className="fin-doc-lead">
                <strong>COD đã thu (Chờ chi)</strong> là tổng tiền hàng shipper đã thu từ người nhận
                của các đơn có trạng thái <em>Giao thành công</em> trong kỳ, chờ đến ngày đối soát để
                chuyển khoản.
              </p>

              <div className="fin-doc-formula">
                COD đã thu = Tổng tiền thu hộ của các đơn đã giao thành công
              </div>

              <div className="fin-doc-block">
                <h4>Lịch chi trả tiêu chuẩn</h4>
                <ul className="fin-doc-list">
                  <li>Giao thành công Thứ 7, Chủ nhật, Thứ 2 → Chi trả vào Thứ 4.</li>
                  <li>Giao thành công Thứ 3, Thứ 4 → Chi trả vào Thứ 6.</li>
                  <li>Giao thành công Thứ 5, Thứ 6 → Chi trả vào Thứ 2 tuần kế tiếp.</li>
                </ul>
              </div>
            </div>
          ) : null}

          {activeTab === 'deliveringCod' ? (
            <div className="fin-doc-section">
              <p className="fin-doc-lead">
                <strong>COD đang giao (Dự kiến)</strong> là tổng tiền thu hộ của các đơn đã tạo, đã lấy
                hàng hoặc đang trên đường phát cho khách.
              </p>

              <div className="fin-doc-block">
                <h4>Lưu ý vận hành</h4>
                <ul className="fin-doc-list">
                  <li>Khoản này chưa được cộng vào <em>Số dư ròng khả dụng</em>.</li>
                  <li>Nếu giao thành công: giá trị chuyển sang <em>COD đã thu</em>.</li>
                  <li>Nếu giao thất bại / hoàn hàng: giá trị COD bị loại bỏ, shop chỉ chịu cước vận chuyển và phí hoàn (nếu có).</li>
                </ul>
              </div>
            </div>
          ) : null}

          {activeTab === 'incurredFee' ? (
            <div className="fin-doc-section">
              <p className="fin-doc-lead">
                <strong>Cước phát sinh trong kỳ</strong> là tổng chi phí vận chuyển của các đơn hàng
                thuộc kỳ đang chọn, được trừ tự động vào tiền COD.
              </p>

              <div className="fin-doc-formula">
                Cước phát sinh = Cước chiều đi + Phí hoàn hàng (nếu có) + Phụ phí vượt cân/bảo hiểm
              </div>

              <div className="fin-doc-block">
                <h4>Quy định hạn mức nợ (-500.000đ)</h4>
                <ul className="fin-doc-list">
                  <li>Phí hoàn hàng tính bằng 50% cước chiều đi đối với đơn chuyển hoàn.</li>
                  <li>Nếu số dư ròng âm vượt quá -500.000đ, hệ thống tạm khóa tạo đơn mới.</li>
                  <li>Thanh toán bổ sung qua mã VietQR để mở khóa tạo đơn tự động.</li>
                </ul>
              </div>

              {onOpenTopupModal ? (
                <div className="fin-doc-action">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      onClose();
                      onOpenTopupModal();
                    }}
                  >
                    Thanh toán nợ cước qua VietQR
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="finance-explain-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
