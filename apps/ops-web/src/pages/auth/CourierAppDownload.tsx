import qrcode from 'qrcode-generator';
import { Download, Smartphone } from 'lucide-react';
import './CourierAppDownload.css';

const downloadUrl = 'https://ops.nexus-ex.site/downloads/courier';
const qr = qrcode(0, 'M');
qr.addData(downloadUrl); qr.make();
const qrImage = qr.createDataURL(4, 4);

export function CourierAppDownload() {
  return <section className="courier-download-card" aria-label="Tải ứng dụng NEXUS Courier">
    <a href={downloadUrl} title="Quét mã để tải app Courier" className="courier-download-qr"><img src={qrImage} alt="Mã QR tải ứng dụng NEXUS Courier cho Android" width={84} height={84} /></a>
    <div className="courier-download-copy">
      <h3><Smartphone size={16} aria-hidden="true" />NEXUS Courier</h3>
      <p>Ứng dụng Android dành cho bưu tá. Quét mã hoặc bấm nút để tải.</p>
      <a className="courier-download-button" href={downloadUrl}><Download size={15} aria-hidden="true" />Tải app Courier</a>
    </div>
  </section>;
}
