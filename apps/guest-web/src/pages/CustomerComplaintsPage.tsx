import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ticketsApi, newTicketRequestId, type CustomerTicket, type TicketRoutingPreview } from '../services/api/tickets.api';
import { useAuthStore } from '../store/useAuthStore';

const labels: Record<string, string> = { NEW: 'Mới tiếp nhận', IN_PROGRESS: 'Đang xử lý', WAITING_CUSTOMER: 'Chờ bổ sung', ESCALATED_CLAIMS: 'Đã chuyển bồi thường', RESOLVED: 'Đã giải quyết', CLOSED: 'Đã đóng' };

export function CustomerComplaintsPage(): React.JSX.Element {
  const { token, user } = useAuthStore();
  const sessionKey = `${user?.id || ''}:${token || ''}`;
  const activeSession = useRef(sessionKey);
  activeSession.current = sessionKey;
  const [params] = useSearchParams();
  const [tickets, setTickets] = useState<CustomerTicket[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [code, setCode] = useState(params.get('shipmentCode') || '');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('GENERAL_INQUIRY');
  const [routingPreview, setRoutingPreview] = useState<TicketRoutingPreview | null>(null);
  const [images, setImages] = useState<Array<{ fileName: string; url: string; fileSizeBytes?: number; type?: string }>>([]);
  const requestId = useRef(newTicketRequestId());
  const loadId = useRef(0);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState('ALL');
  const [confirmWithdrawId, setConfirmWithdrawId] = useState<string | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);

  const refresh = async () => {
    const id = ++loadId.current;
    if (!token) { setTickets([]); return; }
    setLoading(true); setError('');
    try { const items = await ticketsApi.list(token); if (activeSession.current === sessionKey && loadId.current === id) setTickets(items); }
    catch (e) { if (activeSession.current === sessionKey && loadId.current === id) setError(e instanceof Error ? e.message : 'Không tải được phiếu khiếu nại.'); }
    finally { if (activeSession.current === sessionKey && loadId.current === id) setLoading(false); }
  };
  useEffect(() => {
    setTickets([]); setError(''); setFormError(''); setSuccess(''); setImages([]); setDescription(''); setBusy(false); setUploading(false); setRoutingPreview(null); setConfirmWithdrawId(null); setWithdrawReason(''); setWithdrawingId(null);
    requestId.current = newTicketRequestId();
    void refresh();
    return () => { ++loadId.current; };
  }, [token, user?.id]);

  const handleWithdraw = async (ticket: CustomerTicket) => {
    if (!token || withdrawingId) return;
    setWithdrawingId(ticket.id); setError(''); setSuccess('');
    try {
      const updated = await ticketsApi.withdraw(token, ticket.id, withdrawReason.trim() || undefined);
      if (activeSession.current !== sessionKey) return;
      setConfirmWithdrawId(null);
      setWithdrawReason('');
      setTickets((current) => current.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
      setSuccess(`Đã rút phiếu khiếu nại ${updated.ticketCode} thành công.`);
    } catch (e) {
      if (activeSession.current === sessionKey) {
        setError(e instanceof Error ? e.message : 'Chưa rút được phiếu khiếu nại. Vui lòng thử lại.');
      }
    } finally {
      if (activeSession.current === sessionKey) setWithdrawingId(null);
    }
  };

  useEffect(() => {
    const cleanCode = code.trim().toUpperCase();
    if (!token || cleanCode.length < 4) {
      setRoutingPreview(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const preview = await ticketsApi.routingPreview(token, cleanCode, category);
        if (!cancelled) setRoutingPreview(preview);
      } catch {
        if (!cancelled) setRoutingPreview(null);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [token, code, category]);

  if (!token) return <main className="max-w-4xl mx-auto px-4 py-12"><h1 className="text-2xl font-bold">Khiếu nại của tôi</h1><p className="mt-3">Đăng nhập để tạo và xem lại phiếu trên mọi thiết bị.</p><Link className="text-blue-700 underline" to="/login?redirect=/complaints">Đăng nhập</Link></main>;
  const visible = tickets.filter((ticket) => (status === 'ALL' || ticket.status === status) && (!keyword.trim() || [ticket.ticketCode, ticket.shipmentCode, ticket.title].join(' ').toLowerCase().includes(keyword.trim().toLowerCase())));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy || uploading) return;
    setBusy(true); setFormError(''); setSuccess('');
    try {
      const saved = await ticketsApi.create(token, { shipmentCode: code.trim().toUpperCase(), category,
        title: 'Khiếu nại bưu kiện ' + code.trim().toUpperCase(), description: description.trim(), images, idempotencyKey: requestId.current });
      if (activeSession.current !== sessionKey) return;
      setSuccess(
        'Đã lưu phiếu ' +
          saved.ticketCode +
          ' và chuyển về ' +
          (saved.assignedHubName || 'đơn vị phụ trách') +
          (saved.assignedHubCode ? ` (${saved.assignedHubCode})` : '') +
          '. Bạn có thể xem lại khi đăng nhập từ thiết bị khác.',
      );
      setDescription(''); setImages([]); requestId.current = newTicketRequestId();
      await refresh();
    } catch (e) { if (activeSession.current === sessionKey) setFormError(e instanceof Error ? e.message : 'Chưa gửi được phiếu. Vui lòng thử lại.'); }
    finally { if (activeSession.current === sessionKey) setBusy(false); }
  };
  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; if (!file || uploading) return;
    if (images.length >= 8) { setFormError('Tối đa 8 ảnh bằng chứng.'); return; }
    setUploading(true); setFormError('');
    try { const image = await ticketsApi.uploadEvidence(token, file); if (activeSession.current !== sessionKey) return; setImages((current) => [...current, image]); requestId.current = newTicketRequestId(); }
    catch (e) { if (activeSession.current === sessionKey) setFormError(e instanceof Error ? e.message : 'Không tải được ảnh.'); }
    finally { if (activeSession.current === sessionKey) setUploading(false); event.target.value = ''; }
  };
  const inputClass = 'w-full rounded-lg border border-slate-300 p-2.5 bg-white text-slate-900';
  return <main className="max-w-6xl mx-auto px-4 py-8 space-y-6">
    <div className="flex justify-between items-center gap-3"><div><h1 className="text-2xl font-bold text-slate-900">Khiếu nại của tôi</h1><p className="text-sm text-slate-600 mt-1">Các phiếu của tài khoản được lưu trên hệ thống và đồng bộ giữa các thiết bị.</p></div><button type="button" className="px-4 py-2 rounded-lg border" onClick={refresh} disabled={loading}>Làm mới</button></div>
    {success && <p role="status" className="p-3 rounded-lg bg-emerald-50 text-emerald-800">{success}</p>}
    <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start">
      <section aria-label="Danh sách phiếu khiếu nại" className="space-y-3">
        <div className="flex gap-2"><input aria-label="Tìm phiếu" className={inputClass} placeholder="Tìm mã phiếu, vận đơn, tiêu đề" value={keyword} onChange={(e) => setKeyword(e.target.value)} /><select aria-label="Trạng thái phiếu" className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}><option value="ALL">Tất cả trạng thái</option>{Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
        {error && <p role="alert" className="p-3 bg-rose-50 text-rose-800 rounded-lg">{error} <button className="underline" onClick={refresh}>Thử lại</button></p>}
        {loading ? <p role="status">Đang tải phiếu khiếu nại...</p> : !error && visible.length === 0 ? <p className="p-6 bg-slate-50 rounded-lg">Chưa có phiếu phù hợp.</p> : visible.map((ticket) => <article key={ticket.id} className="border border-slate-200 rounded-xl p-4 bg-white space-y-2">
          <div className="flex justify-between gap-3"><strong className="font-mono text-blue-700">{ticket.ticketCode}</strong><span className="text-sm">{ticket.status === 'CLOSED' && ticket.resolutionSummary?.includes('rút khiếu nại') ? 'Đã rút khiếu nại' : (labels[ticket.status] || ticket.status)}</span></div>
          <h2 className="font-semibold">{ticket.title}</h2><p className="text-sm text-slate-600">Vận đơn: {ticket.shipmentCode} · {new Date(ticket.createdAt).toLocaleString('vi-VN')}</p><p className="text-sm whitespace-pre-wrap">{ticket.description}</p><p className="text-xs font-medium text-slate-700">{ticket.assignedHubName || 'Đang xác định bưu cục tiếp nhận'}{ticket.assignedHubCode ? ` (${ticket.assignedHubCode})` : ''}</p>
          {ticket.routingReason && <p className="text-xs text-blue-800 bg-blue-50 border border-blue-100 rounded-lg px-2.5 py-1.5">{ticket.routingReason}</p>}
          {ticket.resolutionSummary && <p className="p-3 rounded-lg bg-emerald-50 text-sm">Phản hồi: {ticket.resolutionSummary}</p>}
          {ticket.attachments?.map((image, index) => <a key={image.id || index} href={image.url} target="_blank" rel="noreferrer" className="inline-block mr-2 text-sm text-blue-700 underline">{image.fileName || 'Ảnh bằng chứng ' + (index + 1)}</a>)}
          {['NEW', 'IN_PROGRESS', 'WAITING_CUSTOMER'].includes(ticket.status) && (
            <div className="pt-2 border-t border-slate-100">
              {confirmWithdrawId === ticket.id ? (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 space-y-2">
                  <p className="text-xs font-semibold text-rose-900">Xác nhận rút khiếu nại {ticket.ticketCode}?</p>
                  <input type="text" maxLength={500} className="w-full rounded-md border border-rose-200 bg-white px-2.5 py-1.5 text-xs text-slate-800" placeholder="Lý do rút (không bắt buộc)" value={withdrawReason} onChange={(e) => setWithdrawReason(e.target.value)} />
                  <div className="flex justify-end gap-2">
                    <button type="button" className="px-3 py-1 rounded-md border bg-white text-xs" disabled={withdrawingId === ticket.id} onClick={() => { setConfirmWithdrawId(null); setWithdrawReason(''); }}>Hủy</button>
                    <button type="button" className="px-3 py-1 rounded-md bg-rose-600 text-white text-xs font-semibold disabled:opacity-50" disabled={withdrawingId === ticket.id} onClick={() => handleWithdraw(ticket)}>{withdrawingId === ticket.id ? 'Đang rút...' : 'Xác nhận rút'}</button>
                  </div>
                </div>
              ) : (
                <button type="button" className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100" onClick={() => { setConfirmWithdrawId(ticket.id); setWithdrawReason(''); }}>Rút khiếu nại</button>
              )}
            </div>
          )}
        </article>)}
      </section>
      <form onSubmit={submit} className="p-5 border border-slate-200 rounded-xl bg-white space-y-4"><h2 className="text-lg font-bold">Tạo phiếu khiếu nại</h2>
        <label className="block text-sm">Mã vận đơn<input required maxLength={100} className={inputClass} value={code} onChange={(e) => { setCode(e.target.value); requestId.current = newTicketRequestId(); }} /></label>
        <label className="block text-sm">Loại khiếu nại<select className={inputClass} value={category} onChange={(e) => { setCategory(e.target.value); requestId.current = newTicketRequestId(); }}><option value="GENERAL_INQUIRY">Hỗ trợ chung</option><option value="DAMAGE_COMPLAINT">Hàng bể vỡ / hư hỏng</option><option value="LOST_IN_TRANSIT">Thất lạc / mất hàng</option><option value="DELIVERY_EXPEDITE">Chậm giao / yêu cầu giao</option><option value="ADDRESS_CHANGE">Đổi địa chỉ / SĐT người nhận</option><option value="COURIER_ATTITUDE">Thái độ bưu tá</option><option value="COD_DISCREPANCY">Sai lệch COD</option></select></label>
        {routingPreview && (
          <div className="rounded-lg border border-blue-200 bg-blue-50/80 p-3 text-xs text-blue-900 space-y-1">
            <div className="font-semibold">
              Đơn vị tiếp nhận: {routingPreview.assignedHubName} ({routingPreview.assignedHubCode})
            </div>
            {routingPreview.routingReason && <p className="text-blue-800 leading-relaxed">{routingPreview.routingReason}</p>}
          </div>
        )}
        <label className="block text-sm">Mô tả<textarea required maxLength={10000} rows={5} className={inputClass} value={description} onChange={(e) => { setDescription(e.target.value); requestId.current = newTicketRequestId(); }} /></label>
        <label className="block text-sm">Ảnh bằng chứng (tối đa 8 ảnh)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={upload} disabled={uploading || busy || images.length >= 8} /></label>
        {images.map((image, index) => <div className="flex justify-between gap-2 text-xs" key={image.url}><span>{image.fileName}</span><button type="button" disabled={busy} onClick={() => { setImages((current) => current.filter((_, i) => i !== index)); requestId.current = newTicketRequestId(); }}>Bỏ ảnh</button></div>)}
        {formError && <p role="alert" className="text-sm text-rose-700">{formError}</p>}
        <button type="submit" disabled={busy || uploading} className="w-full p-3 rounded-lg bg-blue-700 text-white font-semibold disabled:opacity-50">{uploading ? 'Đang tải ảnh...' : busy ? 'Đang gửi phiếu...' : 'Gửi phiếu khiếu nại'}</button>
      </form>
    </div>
  </main>;
}
