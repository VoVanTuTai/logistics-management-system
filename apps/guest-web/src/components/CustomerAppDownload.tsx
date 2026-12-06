import qrcode from 'qrcode-generator';
import { Download, Smartphone, Package, ArrowUpRight } from 'lucide-react';
import './CustomerAppDownload.css';

const downloadUrl = 'https://tracking.nexus-ex.site/downloads/customer';
const qr = qrcode(0, 'M');
qr.addData(downloadUrl); qr.make();
const qrImage = qr.createDataURL(4, 4);

export function CustomerAppDownload({ variant = 'footer' }: { variant?: 'banner' | 'footer' }) {
  if (variant === 'banner') return <section aria-label="Tải ứng dụng NEXUS Customer" className="customer-app-spotlight">
    <div className="customer-app-spotlight__brand"><span className="customer-app-spotlight__mark">N</span><span>NEXUS <b>Customer</b></span><span className="customer-app-spotlight__tag">ỨNG DỤNG ANDROID</span></div>
    <div className="customer-app-spotlight__intro">
      <div className="customer-app-spotlight__message"><span className="customer-app-spotlight__eyebrow">GỬI HÀNG. THẬT NHẸ NHÀNG.</span><h2>Mọi hành trình.<br /><em>Trong tay bạn.</em></h2><p>Tạo đơn, theo dõi và nhận hỗ trợ.<br />Gọn trong một ứng dụng.</p></div>
      <div className="customer-app-spotlight__phone" aria-hidden="true"><span className="customer-app-spotlight__island" /><span className="customer-app-spotlight__phone-brand">NEXUS</span><Package size={24} strokeWidth={1.5} /><svg viewBox="0 0 70 45" fill="none"><path d="M9 36C9 12 58 43 58 9" stroke="#38bdf8" strokeWidth="2" strokeDasharray="3 3" /><circle cx="9" cy="36" r="4" fill="#38bdf8" /><circle cx="58" cy="9" r="5" fill="#bef264" /></svg><span className="customer-app-spotlight__phone-line" /><span className="customer-app-spotlight__phone-line customer-app-spotlight__phone-line--short" /></div>
    </div>
    <div className="customer-app-spotlight__features"><span>Tạo đơn nhanh</span><i /> <span>Bám sát hành trình</span></div>
    <div className="customer-app-spotlight__action">
      <a href={downloadUrl} title="Quét mã để tải app Customer" className="customer-app-spotlight__qr"><img src={qrImage} alt="Mã QR tải ứng dụng NEXUS Customer cho Android" width={80} height={80} /></a>
      <div className="customer-app-spotlight__cta"><span>Quét QR để tải app</span><a href={downloadUrl}><Download size={16} aria-hidden="true" /><span>Tải app Customer</span><ArrowUpRight size={15} aria-hidden="true" /></a><small>Dành cho điện thoại Android</small></div>
    </div>
  </section>;
  return (
    <section aria-label="Tải ứng dụng NEXUS Customer" className={`customer-app-card customer-app-card--${variant}`}>
      <a href={downloadUrl} title="Quét mã để tải app Customer" className="customer-app-card__qr">
        <img src={qrImage} alt="Mã QR tải ứng dụng NEXUS Customer cho Android" width={58} height={58} />
      </a>
      <div className="customer-app-card__info">
        <div className="customer-app-card__heading">
          <Smartphone size={13} aria-hidden="true" className="customer-app-card__mini-icon" />
          <h2>NEXUS Customer</h2>
          <span className="customer-app-card__platform">Android</span>
        </div>
        <p className="customer-app-card__tagline">Tạo đơn nhanh &amp; theo dõi hành trình</p>
        <a href={downloadUrl} className="customer-app-card__download">
          <Download size={13} aria-hidden="true" />
          <span>Tải app</span>
          <ArrowUpRight size={13} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
}
