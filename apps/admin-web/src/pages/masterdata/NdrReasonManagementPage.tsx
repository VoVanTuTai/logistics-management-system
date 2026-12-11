import React, { useMemo, useState } from 'react';

import {
  useCreateNdrReasonMutation,
  useNdrReasonsQuery,
  useUpdateNdrReasonMutation,
} from '../../features/masterdata/masterdata.api';
import type {
  NdrReasonDto,
  NdrReasonFilters,
  NdrReasonWriteInput,
} from '../../features/masterdata/masterdata.types';
import { getErrorMessage } from '../../services/api/errors';
import { useAuthStore } from '../../store/authStore';
import { formatDateTime } from '../../utils/format';
import { MasterdataEditorModal } from './components/MasterdataEditorModal';
import { MasterdataStatusPill } from './components/MasterdataStatusPill';

type NdrCategory = 'CUSTOMER' | 'ADDRESS' | 'COURIER' | 'SYSTEM' | 'OTHER';

interface NdrReasonPayload {
  name: string;
  category: NdrCategory;
  description: string;
  allowReschedule: boolean;
  allowReturn: boolean;
  sortOrder: number;
}

interface NdrReasonFormState extends NdrReasonPayload {
  code: string;
  isActive: boolean;
}

const EMPTY_NDR_FORM: NdrReasonFormState = {
  code: '',
  name: '',
  category: 'OTHER',
  description: '',
  allowReschedule: false,
  allowReturn: false,
  sortOrder: 0,
  isActive: true,
};

function normalizeText(value: string): string | undefined {
  const normalizedValue = value.trim();
  return normalizedValue.length > 0 ? normalizedValue : undefined;
}

function normalizeCode(value: string): string {
  return value.trim().toUpperCase();
}

function parseNdrReasonPayload(rawDescription: string): NdrReasonPayload {
  try {
    const parsed = JSON.parse(rawDescription) as Record<string, unknown>;
    const categoryRaw =
      typeof parsed.category === 'string' ? parsed.category.toUpperCase() : 'OTHER';
    const allowedCategories: NdrCategory[] = [
      'CUSTOMER',
      'ADDRESS',
      'COURIER',
      'SYSTEM',
      'OTHER',
    ];
    const normalizedCategory = allowedCategories.includes(categoryRaw as NdrCategory)
      ? (categoryRaw as NdrCategory)
      : 'OTHER';

    return {
      name: typeof parsed.name === 'string' ? parsed.name : rawDescription,
      category: normalizedCategory,
      description:
        typeof parsed.description === 'string' ? parsed.description : rawDescription,
      allowReschedule: Boolean(parsed.allowReschedule),
      allowReturn: Boolean(parsed.allowReturn),
      sortOrder:
        typeof parsed.sortOrder === 'number' && Number.isFinite(parsed.sortOrder)
          ? parsed.sortOrder
          : 0,
    };
  } catch {
    return {
      name: rawDescription,
      category: 'OTHER',
      description: rawDescription,
      allowReschedule: false,
      allowReturn: false,
      sortOrder: 0,
    };
  }
}

function buildNdrReasonDescription(payload: NdrReasonPayload): string {
  return JSON.stringify({
    name: payload.name.trim(),
    category: payload.category,
    description: payload.description.trim(),
    allowReschedule: payload.allowReschedule,
    allowReturn: payload.allowReturn,
    sortOrder: payload.sortOrder,
  });
}

export function NdrReasonManagementPage(): React.JSX.Element {
  const accessToken = useAuthStore((state) => state.session?.tokens.accessToken ?? null);

  const [appliedFilters, setAppliedFilters] = useState<NdrReasonFilters>({});
  const [draftFilters, setDraftFilters] = useState<NdrReasonFilters>({});
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingReason, setEditingReason] = useState<NdrReasonDto | null>(null);
  const [form, setForm] = useState<NdrReasonFormState>(EMPTY_NDR_FORM);
  const [selectedReasonId, setSelectedReasonId] = useState<string>('');
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const reasonsQuery = useNdrReasonsQuery(accessToken, appliedFilters);
  const createMutation = useCreateNdrReasonMutation(accessToken);
  const updateMutation = useUpdateNdrReasonMutation(accessToken);

  const sortedReasons = useMemo(
    () =>
      [...(reasonsQuery.data ?? [])].sort((a, b) => {
        const orderDiff =
          parseNdrReasonPayload(a.description).sortOrder -
          parseNdrReasonPayload(b.description).sortOrder;
        return orderDiff !== 0 ? orderDiff : a.code.localeCompare(b.code);
      }),
    [reasonsQuery.data],
  );

  const selectedReason = useMemo(
    () =>
      sortedReasons.find((reason) => reason.id === selectedReasonId) ?? null,
    [sortedReasons, selectedReasonId],
  );

  const onApplyFilters = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    setAppliedFilters({
      code: normalizeText(draftFilters.code ?? ''),
      isActive: normalizeText(draftFilters.isActive ?? ''),
      q: normalizeText(draftFilters.q ?? ''),
    });
  };

  const onResetFilters = () => {
    setDraftFilters({});
    setAppliedFilters({});
  };

  const openCreateModal = () => {
    setEditingReason(null);
    setForm(EMPTY_NDR_FORM);
    setActionError(null);
    setActionMessage(null);
    setEditorOpen(true);
  };

  const openEditModal = (reason: NdrReasonDto) => {
    const payload = parseNdrReasonPayload(reason.description);

    setEditingReason(reason);
    setForm({
      code: reason.code,
      name: payload.name,
      category: payload.category,
      description: payload.description,
      allowReschedule: payload.allowReschedule,
      allowReturn: payload.allowReturn,
      sortOrder: payload.sortOrder,
      isActive: reason.isActive,
    });
    setActionError(null);
    setActionMessage(null);
    setEditorOpen(true);
  };

  const onSubmitForm = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError(null);
    setActionMessage(null);

    const code = normalizeCode(form.code);
    const name = form.name.trim();
    const duplicateReason = (reasonsQuery.data ?? []).find(
      (reason) =>
        reason.code.toUpperCase() === code && reason.id !== editingReason?.id,
    );

    if (!code) {
      setActionError('Mã lý do NDR là bắt buộc.');
      return;
    }

    if (duplicateReason) {
      setActionError(`Mã lý do NDR "${code}" đã tồn tại trong danh sách đang tải.`);
      return;
    }

    if (!name) {
      setActionError('Tên lý do NDR là bắt buộc.');
      return;
    }

    const payload: NdrReasonWriteInput = {
      code,
      description: buildNdrReasonDescription({
        name,
        category: form.category,
        description: form.description,
        allowReschedule: form.allowReschedule,
        allowReturn: form.allowReturn,
        sortOrder: form.sortOrder,
      }),
      isActive: form.isActive,
    };

    try {
      if (editingReason) {
        await updateMutation.mutateAsync({
          ndrReasonId: editingReason.id,
          payload,
        });
        setActionMessage(`Đã cập nhật lý do NDR "${payload.code}".`);
      } else {
        await createMutation.mutateAsync(payload);
        setActionMessage(`Đã tạo lý do NDR "${payload.code}".`);
      }

      setEditorOpen(false);
    } catch (error) {
      setActionError(getErrorMessage(error));
    }
  };

  const onToggleStatus = async (reason: NdrReasonDto) => {
    setActionError(null);
    setActionMessage(null);

    try {
      await updateMutation.mutateAsync({
        ndrReasonId: reason.id,
        payload: {
          isActive: !reason.isActive,
        },
      });

      setActionMessage(
        `Lý do NDR "${reason.code}" đã chuyển sang ${reason.isActive ? 'INACTIVE' : 'ACTIVE'}.`,
      );
    } catch (error) {
      setActionError(getErrorMessage(error));
    }
  };

  const isSaving = createMutation.isPending || updateMutation.isPending;

  return (
    <div>
      <h2>Dữ liệu danh mục - Quản lý lý do NDR</h2>
      <p style={styles.helperText}>
        Quản lý bộ lý do thất bại chuẩn hóa dùng cho giao hàng và vận hành.
      </p>

      <form onSubmit={onApplyFilters} style={styles.filterForm}>
        <input
          placeholder="Mã lý do"
          value={draftFilters.code ?? ''}
          onChange={(event) =>
            setDraftFilters((previous) => ({
              ...previous,
              code: event.target.value,
            }))
          }
          style={styles.input}
        />
        <input
          placeholder="Tìm theo mã/tên/mô tả"
          value={draftFilters.q ?? ''}
          onChange={(event) =>
            setDraftFilters((previous) => ({
              ...previous,
              q: event.target.value,
            }))
          }
          style={styles.input}
        />
        <select
          value={draftFilters.isActive ?? ''}
          onChange={(event) =>
            setDraftFilters((previous) => ({
              ...previous,
              isActive: event.target.value,
            }))
          }
          style={styles.input}
        >
          <option value="">Tất cả trạng thái</option>
          <option value="true">ACTIVE</option>
          <option value="false">INACTIVE</option>
        </select>
        <button type="submit">Áp dụng</button>
        <button type="button" onClick={onResetFilters}>
          Dat lai
        </button>
        <button type="button" onClick={openCreateModal}>
          Tạo lý do
        </button>
      </form>

      {actionMessage ? (
        <p style={styles.successText} role="status">
          {actionMessage}
        </p>
      ) : null}
      {actionError ? (
        <p style={styles.errorText} role="alert">
          {actionError}
        </p>
      ) : null}

      {reasonsQuery.isLoading ? <p>Đang tải lý do NDR...</p> : null}
      {reasonsQuery.isError ? (
        <p style={styles.errorText}>{getErrorMessage(reasonsQuery.error)}</p>
      ) : null}
      {reasonsQuery.isSuccess && (reasonsQuery.data?.length ?? 0) === 0 ? (
        <p>Không tìm thấy lý do NDR.</p>
      ) : null}

      {reasonsQuery.isSuccess && (reasonsQuery.data?.length ?? 0) > 0 ? (
        <div style={styles.tableWrapper}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.headerCell}>Mã</th>
                <th style={styles.headerCell}>Tên</th>
                <th style={styles.headerCell}>Nhóm</th>
                <th style={styles.headerCell}>Hen lai</th>
                <th style={styles.headerCell}>Hoàn</th>
                <th style={styles.headerCell}>Trạng thái</th>
                <th style={styles.headerCell}>Cập nhật</th>
                <th style={styles.headerCell}>Hành động</th>
              </tr>
            </thead>
            <tbody>
              {sortedReasons.map((reason) => {
                const parsedReason = parseNdrReasonPayload(reason.description);

                return (
                  <tr key={reason.id} className="admin-table-row">
                    <td style={styles.codeCell}>{reason.code}</td>
                    <td style={styles.cell}>{parsedReason.name}</td>
                    <td style={styles.cell}>{parsedReason.category}</td>
                    <td style={styles.cell}>
                      {parsedReason.allowReschedule ? 'CÓ' : 'KHÔNG'}
                    </td>
                    <td style={styles.cell}>{parsedReason.allowReturn ? 'CÓ' : 'KHÔNG'}</td>
                    <td style={styles.cell}>
                      <MasterdataStatusPill isActive={reason.isActive} />
                    </td>
                    <td style={styles.cell}>{formatDateTime(reason.updatedAt)}</td>
                    <td style={styles.cell}>
                      <div style={styles.actionsCell}>
                        <button type="button" onClick={() => setSelectedReasonId(reason.id)}>
                          Chi tiết
                        </button>
                        <button type="button" onClick={() => openEditModal(reason)}>
                          Sửa
                        </button>
                        <button type="button" onClick={() => void onToggleStatus(reason)}>
                          {reason.isActive ? 'Tắt' : 'Bật'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {selectedReason ? (
        <section style={styles.detailCard}>
          {(() => {
            const payload = parseNdrReasonPayload(selectedReason.description);

            return (
              <>
                <h3 style={styles.detailTitle}>Chi tiết NDR: {selectedReason.code}</h3>
                <p>
                  <strong>Tên:</strong> {payload.name}
                </p>
                <p>
                  <strong>Nhóm:</strong> {payload.category}
                </p>
                <p>
                  <strong>Mô tả:</strong> {payload.description}
                </p>
                <p>
                  <strong>Cho phép hẹn lại:</strong>{' '}
                  {payload.allowReschedule ? 'CÓ' : 'KHÔNG'}
                </p>
                <p>
                  <strong>Cho phép hoàn:</strong> {payload.allowReturn ? 'CÓ' : 'KHÔNG'}
                </p>
                <p>
                  <strong>Thứ tự:</strong> {payload.sortOrder}
                </p>
                <p>
                  <strong>Trạng thái:</strong>{' '}
                  {selectedReason.isActive ? 'ACTIVE' : 'INACTIVE'}
                </p>
                <p>
                  <strong>Cập nhật:</strong> {formatDateTime(selectedReason.updatedAt)}
                </p>
              </>
            );
          })()}
        </section>
      ) : null}

      <MasterdataEditorModal
        open={editorOpen}
        title={
          editingReason
            ? `Sửa lý do NDR ${editingReason.code}`
            : 'Tạo lý do NDR'
        }
        submitLabel={editingReason ? 'Lưu thay đổi' : 'Tạo lý do'}
        isSubmitting={isSaving}
        onClose={() => setEditorOpen(false)}
        onSubmit={onSubmitForm}
      >
        <div style={styles.formGrid}>
          <label style={styles.fieldLabel}>
            Mã lý do
            <input
              value={form.code}
              onChange={(event) =>
                setForm((previous) => ({
                  ...previous,
                  code: normalizeCode(event.target.value),
                }))
              }
              placeholder="CANNOT_CONTACT"
              disabled={Boolean(editingReason)}
              required
              style={styles.input}
            />
          </label>
          <label style={styles.fieldLabel}>
            Tên lý do
            <input
              value={form.name}
              onChange={(event) =>
                setForm((previous) => ({
                  ...previous,
                  name: event.target.value,
                }))
              }
              required
              style={styles.input}
            />
          </label>
          <label style={styles.fieldLabel}>
            Nhóm
            <select
              value={form.category}
              onChange={(event) =>
                setForm((previous) => ({
                  ...previous,
                  category: event.target.value as NdrCategory,
                }))
              }
              style={styles.input}
            >
              <option value="CUSTOMER">CUSTOMER</option>
              <option value="ADDRESS">ADDRESS</option>
              <option value="COURIER">COURIER</option>
              <option value="SYSTEM">SYSTEM</option>
              <option value="OTHER">OTHER</option>
            </select>
          </label>
          <label style={styles.fieldLabel}>
            Thứ tự
            <input
              type="number"
              value={form.sortOrder}
              onChange={(event) =>
                setForm((previous) => ({
                  ...previous,
                  sortOrder: Number(event.target.value) || 0,
                }))
              }
              style={styles.input}
            />
          </label>
          <label style={{ ...styles.fieldLabel, gridColumn: '1 / -1' }}>
            Mô tả
            <textarea
              value={form.description}
              onChange={(event) =>
                setForm((previous) => ({
                  ...previous,
                  description: event.target.value,
                }))
              }
              rows={3}
              style={styles.textarea}
            />
          </label>
          <label style={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={form.allowReschedule}
              onChange={(event) =>
                setForm((previous) => ({
                  ...previous,
                  allowReschedule: event.target.checked,
                }))
              }
            />
            Cho phép hẹn lại
          </label>
          <label style={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={form.allowReturn}
              onChange={(event) =>
                setForm((previous) => ({
                  ...previous,
                  allowReturn: event.target.checked,
                }))
              }
            />
            Cho phép hoàn
          </label>
          <label style={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(event) =>
                setForm((previous) => ({
                  ...previous,
                  isActive: event.target.checked,
                }))
              }
            />
            ACTIVE
          </label>
        </div>
      </MasterdataEditorModal>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  helperText: {
    color: 'var(--admin-primary)',
  },
  filterForm: {
    display: 'flex',
    gap: 8,
    flexWrap: 'wrap',
    alignItems: 'center',
    marginTop: 12,
    marginBottom: 12,
  },
  input: {
    border: '1px solid var(--admin-border)',
    borderRadius: 10,
    padding: '8px 10px',
    minWidth: 150,
  },
  textarea: {
    border: '1px solid var(--admin-border)',
    borderRadius: 10,
    padding: '8px 10px',
    width: '100%',
    resize: 'vertical',
  },
  tableWrapper: {
    width: '100%',
    maxWidth: '100%',
    overflowX: 'auto',
    WebkitOverflowScrolling: 'touch',
    background: 'var(--admin-surface, #ffffff)',
    borderRadius: 8,
    border: '1px solid var(--admin-border, #dbe2f0)',
    boxShadow: '0 1px 3px rgba(16, 37, 72, 0.04)',
    marginTop: 12,
    boxSizing: 'border-box',
  },
  table: {
    width: '100%',
    borderCollapse: 'separate',
    borderSpacing: 0,
    margin: 0,
    background: 'transparent',
    border: 'none',
  },
  headerCell: {
    textAlign: 'left',
    padding: '10px 12px',
    backgroundColor: 'var(--admin-surface-soft, #f8faff)',
    color: 'var(--admin-navy, #1f2b6f)',
    fontSize: 12,
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    borderBottom: '1px solid #cbd5e1',
    whiteSpace: 'nowrap',
    position: 'sticky',
    top: 0,
    zIndex: 1,
  },
  cell: {
    padding: '8px 12px',
    borderBottom: '1px solid var(--admin-border, #dbe2f0)',
    verticalAlign: 'middle',
    fontSize: 13,
    color: 'var(--admin-text, #102548)',
    whiteSpace: 'nowrap',
  },
  codeCell: {
    padding: '8px 12px',
    borderBottom: '1px solid var(--admin-border, #dbe2f0)',
    verticalAlign: 'middle',
    fontSize: 12,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    fontWeight: 700,
    color: 'var(--admin-primary, #0052cc)',
    userSelect: 'text',
    WebkitUserSelect: 'text',
    cursor: 'text',
    whiteSpace: 'nowrap',
  },
  actionsCell: {
    display: 'flex',
    gap: 6,
    flexWrap: 'wrap',
  },
  detailCard: {
    marginTop: 14,
    border: '1px solid var(--admin-border)',
    borderRadius: 12,
    padding: 12,
    backgroundColor: 'var(--admin-surface-soft)',
  },
  detailTitle: {
    marginTop: 0,
  },
  formGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: 10,
  },
  fieldLabel: {
    display: 'grid',
    gap: 6,
    fontSize: 13,
    fontWeight: 600,
  },
  checkboxLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontWeight: 600,
    marginTop: 24,
  },
  successText: {
    color: '#166534',
    marginTop: 8,
    marginBottom: 8,
    fontWeight: 600,
  },
  errorText: {
    color: '#b91c1c',
    marginTop: 8,
    marginBottom: 8,
    fontWeight: 600,
  },
};
