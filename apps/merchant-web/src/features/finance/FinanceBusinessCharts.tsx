import React, { useMemo, useState } from 'react';
import type { SettlementBatch, ShipmentRow } from '../../types';
import { formatCurrency } from '../../api';

export interface FinanceBusinessChartsProps {
  shipmentRows: ShipmentRow[];
  settlementBatches: SettlementBatch[];
  selectedMonth: string;
  deliveredCod: number;
  incurredFee: number;
  deliveringCod: number;
  netBalance: number;
}

interface BarPoint {
  id: string;
  label: string;
  subLabel: string;
  cod: number;
  fee: number;
  net: number;
  orders: number;
}

interface PieSlice {
  id: string;
  label: string;
  note: string;
  value: number;
  secondaryText?: string;
  color: string;
}

function formatCompactVnd(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1)} tỷ`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)} tr`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k`;
  return `${sign}${abs}đ`;
}

function formatShortDateKey(iso: string): { sortKey: string; label: string } {
  const raw = String(iso || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [, m, d] = raw.split('-');
    return { sortKey: raw, label: `${d}/${m}` };
  }
  return { sortKey: '0000-00-00', label: 'Khác' };
}

function buildPieArcs(slices: PieSlice[], total: number, radius: number) {
  if (total <= 0) return [];
  const cx = 80;
  const cy = 80;
  const nonZero = slices.filter((s) => s.value > 0);
  if (nonZero.length === 1) {
    return [
      {
        slice: nonZero[0],
        isFullCircle: true,
        path: '',
        pct: 100,
      },
    ];
  }

  let currentAngle = -Math.PI / 2;
  return nonZero.map((slice) => {
    const fraction = slice.value / total;
    const sweep = fraction * Math.PI * 2;
    const endAngle = currentAngle + sweep;

    const x1 = cx + radius * Math.cos(currentAngle);
    const y1 = cy + radius * Math.sin(currentAngle);
    const x2 = cx + radius * Math.cos(endAngle);
    const y2 = cy + radius * Math.sin(endAngle);
    const largeArcFlag = sweep > Math.PI ? 1 : 0;

    const path = [
      `M ${cx} ${cy}`,
      `L ${x1.toFixed(2)} ${y1.toFixed(2)}`,
      `A ${radius} ${radius} 0 ${largeArcFlag} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      'Z',
    ].join(' ');

    currentAngle = endAngle;
    return {
      slice,
      isFullCircle: false,
      path,
      pct: Math.round(fraction * 1000) / 10,
    };
  });
}

function SimplePieChart({
  slices,
  centerTitle,
  centerValue,
}: {
  slices: PieSlice[];
  centerTitle: string;
  centerValue: string;
}): React.JSX.Element {
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const arcs = buildPieArcs(slices, total, 72);

  return (
    <div className="fin-pie-svg-wrap">
      <svg viewBox="0 0 160 160" width="160" height="160" role="img" aria-label={centerTitle}>
        {total <= 0 ? (
          <circle cx="80" cy="80" r="72" fill="#e2e8f0" />
        ) : (
          arcs.map((arc) =>
            arc.isFullCircle ? (
              <circle key={arc.slice.id} cx="80" cy="80" r="72" fill={arc.slice.color} />
            ) : (
              <path
                key={arc.slice.id}
                d={arc.path}
                fill={arc.slice.color}
                stroke="#ffffff"
                strokeWidth="1.5"
              >
                <title>
                  {arc.slice.label}: {arc.pct}%
                </title>
              </path>
            ),
          )
        )}
        <circle cx="80" cy="80" r="44" fill="#ffffff" />
      </svg>
      <div className="fin-pie-center">
        <span className="fin-pie-center__label">{centerTitle}</span>
        <strong className="fin-pie-center__value">{centerValue}</strong>
      </div>
    </div>
  );
}

export function FinanceBusinessCharts({
  shipmentRows,
  settlementBatches,
  selectedMonth,
  deliveredCod,
  incurredFee,
  deliveringCod,
  netBalance,
}: FinanceBusinessChartsProps): React.JSX.Element {
  const [selectedBarIndex, setSelectedBarIndex] = useState<number | null>(null);

  const periodLabel = useMemo(() => {
    if (selectedMonth === 'all') return 'Toàn bộ thời gian';
    const [year, month] = selectedMonth.split('-');
    return `Tháng ${month}/${year}`;
  }, [selectedMonth]);

  // 1. Exact order status breakdown matching MerchantFinanceView.tsx rules
  const orderStats = useMemo(() => {
    let deliveredCount = 0;
    let inTransitCount = 0;
    let issueCount = 0;
    let deliveredFee = 0;
    let inTransitFee = 0;
    let issueFee = 0;

    for (const row of shipmentRows) {
      const status = String(row.shipment.currentStatus ?? '').toUpperCase();
      const fee = row.feeEstimate || 0;
      const isDelivered = status === 'DELIVERED';
      const isCancelled = status === 'CANCELLED';
      const isReturned = status.includes('RETURN');
      const isFailed = status.includes('FAIL');

      if (isDelivered) {
        deliveredCount += 1;
        deliveredFee += fee;
      } else if (!isCancelled && !isReturned && !isFailed) {
        inTransitCount += 1;
        inTransitFee += fee;
      } else {
        issueCount += 1;
        if (isReturned) {
          issueFee += Math.round(fee * 0.5);
        }
      }
    }

    const total = shipmentRows.length;
    const deliveryRate = total > 0 ? Math.round((deliveredCount / total) * 1000) / 10 : 0;

    return {
      total,
      deliveredCount,
      inTransitCount,
      issueCount,
      deliveredFee,
      inTransitFee,
      issueFee,
      deliveryRate,
    };
  }, [shipmentRows]);

  const feeToCodRatio = useMemo(() => {
    if (deliveredCod <= 0) return null;
    return Math.round((incurredFee / deliveredCod) * 1000) / 10;
  }, [deliveredCod, incurredFee]);

  // 2. Bar chart series: strictly from real settlementBatches, or real daily shipmentRows
  const barSeries = useMemo((): { sourceLabel: string; points: BarPoint[] } => {
    if (settlementBatches && settlementBatches.length > 0) {
      const points = settlementBatches
        .slice(0, 8)
        .reverse()
        .map((batch) => ({
          id: batch.id,
          label: batch.code,
          subLabel: batch.cycleName,
          cod: Math.max(0, batch.codTotal || 0),
          fee: Math.max(0, batch.feeTotal || 0),
          net: batch.netPayout ?? (batch.codTotal || 0) - (batch.feeTotal || 0),
          orders: batch.orderCount || 0,
        }));
      return {
        sourceLabel: 'Theo kỳ đối soát thực tế',
        points,
      };
    }

    if (shipmentRows && shipmentRows.length > 0) {
      const byDay = new Map<
        string,
        { sortKey: string; label: string; cod: number; fee: number; orders: number }
      >();

      for (const row of shipmentRows) {
        const { sortKey, label } = formatShortDateKey(
          row.shipment.createdAt || row.shipment.updatedAt || '',
        );
        const entry = byDay.get(sortKey) || { sortKey, label, cod: 0, fee: 0, orders: 0 };
        const status = String(row.shipment.currentStatus ?? '').toUpperCase();
        const isDelivered = status === 'DELIVERED';
        const isReturned = status.includes('RETURN');

        entry.orders += 1;
        if (isDelivered) {
          entry.cod += row.codAmount || 0;
          entry.fee += row.feeEstimate || 0;
        } else if (isReturned) {
          entry.fee += Math.round((row.feeEstimate || 0) * 0.5);
        }
        byDay.set(sortKey, entry);
      }

      const sorted = Array.from(byDay.values())
        .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
        .slice(-10)
        .map((d) => ({
          id: d.sortKey,
          label: d.label,
          subLabel: `Ngày ${d.label}`,
          cod: d.cod,
          fee: d.fee,
          net: d.cod - d.fee,
          orders: d.orders,
        }));

      return {
        sourceLabel: 'Theo ngày phát sinh đơn hàng',
        points: sorted,
      };
    }

    return { sourceLabel: 'Theo kỳ đối soát', points: [] };
  }, [settlementBatches, shipmentRows]);

  const maxBarValue = useMemo(() => {
    const rawMax = Math.max(
      ...barSeries.points.map((p) => Math.max(p.cod, p.fee)),
      0,
    );
    if (rawMax <= 0) return 100_000;
    return Math.ceil((rawMax * 1.15) / 10_000) * 10_000;
  }, [barSeries.points]);

  const activeBar =
    selectedBarIndex !== null && barSeries.points[selectedBarIndex]
      ? barSeries.points[selectedBarIndex]
      : barSeries.points.length > 0
        ? barSeries.points[barSeries.points.length - 1]
        : null;

  // 3. Pie Chart A: Cashflow composition (Real numbers only)
  const cashflowSlices = useMemo((): PieSlice[] => {
    const positiveNet = Math.max(0, deliveredCod - incurredFee);
    return [
      {
        id: 'net',
        label: 'COD thực nhận (ròng)',
        note: 'COD đã thu sau khi cấn trừ cước',
        value: positiveNet,
        color: '#127a56',
      },
      {
        id: 'fee',
        label: 'Cước vận chuyển cấn trừ',
        note: 'Cước chiều đi & phí hoàn phát sinh',
        value: Math.max(0, incurredFee),
        color: '#dc2626',
      },
      {
        id: 'delivering',
        label: 'COD đang giao (chờ thu)',
        note: 'Chưa hoàn tất giao, chưa cộng số dư',
        value: Math.max(0, deliveringCod),
        color: '#2563eb',
      },
    ];
  }, [deliveredCod, incurredFee, deliveringCod]);

  const totalCashflowPool = useMemo(
    () => cashflowSlices.reduce((sum, s) => sum + s.value, 0),
    [cashflowSlices],
  );

  // 4. Pie Chart B: Order status & shipping fee impact
  const statusSlices = useMemo((): PieSlice[] => {
    return [
      {
        id: 'delivered',
        label: 'Giao thành công',
        note: 'Đã thu COD và ghi nhận cước',
        value: orderStats.deliveredCount,
        secondaryText: `Cước: ${formatCurrency(orderStats.deliveredFee)}`,
        color: '#127a56',
      },
      {
        id: 'in-transit',
        label: 'Đang giao / luân chuyển',
        note: 'Đơn đang xử lý, chưa chốt COD',
        value: orderStats.inTransitCount,
        secondaryText: `Cước dự kiến: ${formatCurrency(orderStats.inTransitFee)}`,
        color: '#2563eb',
      },
      {
        id: 'issue',
        label: 'Thất bại / Hoàn / Huỷ',
        note: 'Không thu COD; đơn hoàn tính 50% cước',
        value: orderStats.issueCount,
        secondaryText: `Phí hoàn: ${formatCurrency(orderStats.issueFee)}`,
        color: '#d97706',
      },
    ];
  }, [orderStats]);

  return (
    <div className="fin-charts-stack">
      {/* 1. Single-line Inline Summary Strip (no redundant 4 big cards) */}
      <div className="fin-inline-summary">
        <span>
          <strong>{periodLabel}:</strong> {orderStats.total} đơn ({orderStats.deliveredCount} thành công ·{' '}
          {orderStats.inTransitCount} đang giao · {orderStats.issueCount} hoàn/huỷ)
        </span>
        <span className="fin-inline-sep">|</span>
        <span>
          Tỷ lệ giao thành công: <strong>{orderStats.deliveryRate}%</strong>
        </span>
        <span className="fin-inline-sep">|</span>
        <span>
          Cước / COD đã thu: <strong>{feeToCodRatio === null ? '—' : `${feeToCodRatio}%`}</strong>
        </span>
      </div>

      {/* 2. Simple Grouped Bar Chart: COD vs Shipping Fee */}
      <section className="fin-chart-card">
        <div className="fin-chart-card__head">
          <div>
            <h3 className="fin-chart-card__title">
              Biểu đồ cột: COD thu hộ và Cước phát sinh
            </h3>
            <p className="fin-chart-card__desc">
              So sánh tiền thu hộ COD và cước vận chuyển ({barSeries.sourceLabel.toLowerCase()}). Chọn cột để xem số liệu chính xác.
            </p>
          </div>
          <div className="fin-chart-legend">
            <span className="fin-legend-item">
              <i className="fin-legend-swatch" style={{ background: '#0052cc' }} />
              COD thu hộ
            </span>
            <span className="fin-legend-item">
              <i className="fin-legend-swatch" style={{ background: '#dc2626' }} />
              Cước phát sinh
            </span>
          </div>
        </div>

        {barSeries.points.length === 0 ? (
          <div className="fin-chart-empty">
            Chưa có dữ liệu kỳ đối soát hoặc đơn hàng phát sinh trong {periodLabel.toLowerCase()}.
          </div>
        ) : (
          <>
            <div className="fin-bar-chart">
              <div className="fin-bar-yaxis" aria-hidden="true">
                <span>{formatCompactVnd(maxBarValue)}</span>
                <span>{formatCompactVnd(Math.round(maxBarValue * 0.66))}</span>
                <span>{formatCompactVnd(Math.round(maxBarValue * 0.33))}</span>
                <span>0đ</span>
              </div>

              <div className="fin-bar-plot">
                <div className="fin-bar-gridlines" aria-hidden="true">
                  <div className="fin-bar-gridline" />
                  <div className="fin-bar-gridline" />
                  <div className="fin-bar-gridline" />
                  <div className="fin-bar-gridline" />
                </div>

                <div className="fin-bar-groups">
                  {barSeries.points.map((pt, idx) => {
                    const codHeight = pt.cod > 0 ? Math.max(3, (pt.cod / maxBarValue) * 100) : 0;
                    const feeHeight = pt.fee > 0 ? Math.max(3, (pt.fee / maxBarValue) * 100) : 0;
                    const isSelected = activeBar?.id === pt.id;

                    return (
                      <button
                        key={pt.id}
                        type="button"
                        className={`fin-bar-group ${isSelected ? 'fin-bar-group--active' : ''}`}
                        onMouseEnter={() => setSelectedBarIndex(idx)}
                        onClick={() => setSelectedBarIndex(idx)}
                        title={`${pt.subLabel}: COD ${formatCurrency(pt.cod)} | Cước ${formatCurrency(pt.fee)} | ${pt.orders} đơn`}
                      >
                        <div className="fin-bar-pair">
                          <div className="fin-bar-col">
                            {pt.cod > 0 ? (
                              <span className="fin-bar-val">{formatCompactVnd(pt.cod)}</span>
                            ) : null}
                            <div
                              className="fin-bar-rect fin-bar-rect--cod"
                              style={{ height: `${codHeight}%` }}
                            />
                          </div>
                          <div className="fin-bar-col">
                            {pt.fee > 0 ? (
                              <span className="fin-bar-val">{formatCompactVnd(pt.fee)}</span>
                            ) : null}
                            <div
                              className="fin-bar-rect fin-bar-rect--fee"
                              style={{ height: `${feeHeight}%` }}
                            />
                          </div>
                        </div>
                        <span className="fin-bar-xlabel">{pt.label}</span>
                        <span className="fin-bar-xsub">{pt.orders} đơn</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {activeBar ? (
              <div className="fin-bar-detail-strip">
                <div className="fin-bar-detail-title">
                  <strong>{activeBar.subLabel}</strong> ({activeBar.orders} đơn)
                </div>
                <div className="fin-bar-detail-metrics">
                  <span>
                    COD thu hộ: <strong style={{ color: '#0052cc' }}>{formatCurrency(activeBar.cod)}</strong>
                  </span>
                  <span>
                    Cước phát sinh: <strong style={{ color: '#dc2626' }}>{formatCurrency(activeBar.fee)}</strong>
                  </span>
                  <span>
                    Thực nhận (COD − Cước):{' '}
                    <strong style={{ color: activeBar.net >= 0 ? '#127a56' : '#ba1a1a' }}>
                      {formatCurrency(activeBar.net)}
                    </strong>
                  </span>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>

      {/* 3. Two Simple Pie Charts Side-by-Side */}
      <div className="fin-pie-grid">
        {/* Pie A: Cashflow Structure */}
        <section className="fin-chart-card">
          <div className="fin-chart-card__head">
            <div>
              <h3 className="fin-chart-card__title">Biểu đồ tròn: Cơ cấu tiền COD & Cước</h3>
              <p className="fin-chart-card__desc">
                Tỷ trọng giữa tiền thực nhận, cước cấn trừ và COD đang chờ giao trong kỳ.
              </p>
            </div>
          </div>

          <div className="fin-pie-body">
            <SimplePieChart
              slices={cashflowSlices}
              centerTitle="Tổng dòng tiền"
              centerValue={formatCompactVnd(totalCashflowPool)}
            />

            <div className="fin-pie-table">
              {cashflowSlices.map((slice) => {
                const pct =
                  totalCashflowPool > 0
                    ? Math.round((slice.value / totalCashflowPool) * 1000) / 10
                    : 0;
                return (
                  <div className="fin-pie-row" key={slice.id}>
                    <div className="fin-pie-row__main">
                      <span className="fin-pie-row__name">
                        <i className="fin-legend-swatch" style={{ background: slice.color }} />
                        <span>{slice.label}</span>
                      </span>
                      <span className="fin-pie-row__nums">
                        <strong>{formatCurrency(slice.value)}</strong>
                        <span className="fin-pie-row__pct">{pct}%</span>
                      </span>
                    </div>
                    <div className="fin-pie-row__note">{slice.note}</div>
                  </div>
                );
              })}

              {netBalance < 0 ? (
                <div className="fin-pie-warning">
                  Cước phát sinh vượt COD đã thu: <strong>{formatCurrency(Math.abs(netBalance))}</strong> (dư nợ cước).
                </div>
              ) : null}
            </div>
          </div>
        </section>

        {/* Pie B: Order Status & Fee Distribution */}
        <section className="fin-chart-card">
          <div className="fin-chart-card__head">
            <div>
              <h3 className="fin-chart-card__title">Biểu đồ tròn: Trạng thái đơn hàng</h3>
              <p className="fin-chart-card__desc">
                Tỷ lệ đơn theo kết quả xử lý kèm tổng cước tương ứng của từng nhóm đơn.
              </p>
            </div>
          </div>

          <div className="fin-pie-body">
            <SimplePieChart
              slices={statusSlices}
              centerTitle="Tổng đơn kỳ"
              centerValue={`${orderStats.total} đơn`}
            />

            <div className="fin-pie-table">
              {statusSlices.map((slice) => {
                const pct =
                  orderStats.total > 0
                    ? Math.round((slice.value / orderStats.total) * 1000) / 10
                    : 0;
                return (
                  <div className="fin-pie-row" key={slice.id}>
                    <div className="fin-pie-row__main">
                      <span className="fin-pie-row__name">
                        <i className="fin-legend-swatch" style={{ background: slice.color }} />
                        <span>{slice.label}</span>
                      </span>
                      <span className="fin-pie-row__nums">
                        <strong>{slice.value} đơn</strong>
                        <span className="fin-pie-row__pct">{pct}%</span>
                      </span>
                    </div>
                    <div className="fin-pie-row__note">
                      {slice.note} · {slice.secondaryText}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
