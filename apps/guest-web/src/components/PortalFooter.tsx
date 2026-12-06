import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Phone,
  Mail,
  MapPin,
  ExternalLink,
  GraduationCap,
  Cpu,
} from 'lucide-react';
import { ZaloIcon } from './ZaloIcon';
import { NexusBrandLogo } from './NexusBrandLogo';
import { CustomerAppDownload } from './CustomerAppDownload';

export const PortalFooter: React.FC = () => {
  return (
    <footer
      id="layout-footer"
      className="w-full bg-gradient-to-b from-blue-600 to-blue-700 text-white border-t-2 border-blue-400/70 mt-10 font-sans select-none"
    >
      {/* Compact Main Grid */}
      <div className="w-full max-w-[1536px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-12 py-7 lg:py-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Column 1 (4 cols): Brand & Concise Academic Capstone Summary */}
          <div className="lg:col-span-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <NexusBrandLogo size="sm" variant="dark" showSlogan={false} />
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide bg-white/15 text-blue-50 border border-white/25 rounded-full">
                <GraduationCap className="h-3 w-3 text-amber-300" />
                Khóa Luận CNTT 2026
              </span>
            </div>

            <p className="text-xs text-blue-100/95 leading-relaxed">
              <strong className="text-white">Hệ thống Quản lý Bưu chính &amp; Logistics thông minh</strong> — mô phỏng điều phối mạng lưới 34 Hub toàn quốc, đối soát COD tự động và trợ lý AI RAG CSKH thời gian thực (dự án nghiên cứu học thuật phi thương mại).
            </p>

            <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-800/45 border border-blue-400/25 text-[11px] text-blue-100">
              <Cpu className="h-3.5 w-3.5 text-sky-300 shrink-0" />
              <span>ReactJS • Microservices • PostgreSQL • Redis • MinIO • AI RAG</span>
            </div>
          </div>

          {/* Column 2 (2 cols): System Modules */}
          <div className="lg:col-span-2 space-y-2.5">
            <h4 className="text-[11px] font-black uppercase tracking-wider text-white border-l-2 border-sky-300 pl-2">
              Hệ Thống
            </h4>
            <ul className="space-y-1.5 text-xs">
              <li>
                <RouterLink to="/" className="text-blue-100 hover:text-white hover:underline transition">
                  Tra cứu vận đơn (e-AWB)
                </RouterLink>
              </li>
              <li>
                <a href="#fee-calculator-section" className="text-blue-100 hover:text-white hover:underline transition">
                  Tính cước chuẩn IATA
                </a>
              </li>
              <li>
                <RouterLink to="/network" className="text-blue-100 hover:text-white hover:underline transition">
                  Mạng lưới 34 Bưu cục
                </RouterLink>
              </li>
              <li>
                <RouterLink to="/create" className="text-blue-100 hover:text-white hover:underline transition">
                  Tạo đơn gửi hàng
                </RouterLink>
              </li>
              <li>
                <RouterLink to="/orders" className="text-blue-100 hover:text-white hover:underline transition">
                  Quản lý đơn hàng
                </RouterLink>
              </li>
            </ul>
          </div>

          {/* Column 3 (2 cols): Postal Policies */}
          <div className="lg:col-span-2 space-y-2.5">
            <h4 className="text-[11px] font-black uppercase tracking-wider text-white border-l-2 border-sky-300 pl-2">
              Quy Chuẩn
            </h4>
            <ul className="space-y-1.5 text-xs">
              <li>
                <RouterLink to="/terms-of-service" className="text-blue-100 hover:text-white hover:underline transition">
                  Bảo hiểm bưu gửi 100%
                </RouterLink>
              </li>
              <li>
                <RouterLink to="/terms-of-service" className="text-blue-100 hover:text-white hover:underline transition">
                  Niêm phong Seal X8
                </RouterLink>
              </li>
              <li>
                <RouterLink to="/terms-of-service" className="text-blue-100 hover:text-white hover:underline transition">
                  Đối soát COD T+1
                </RouterLink>
              </li>
              <li>
                <RouterLink to="/terms-of-service" className="text-blue-100 hover:text-white hover:underline transition">
                  Điều khoản dịch vụ
                </RouterLink>
              </li>
              <li>
                <RouterLink to="/terms-of-service" className="text-blue-100 hover:text-white hover:underline transition">
                  Bảo mật dữ liệu
                </RouterLink>
              </li>
            </ul>
          </div>

          {/* Column 4 (4 cols): Contact & Customer App */}
          <div className="lg:col-span-4 space-y-2.5">
            <h4 className="text-[11px] font-black uppercase tracking-wider text-white border-l-2 border-sky-300 pl-2">
              Hỗ Trợ &amp; Ứng Dụng
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-2.5">
              <CustomerAppDownload variant="footer" />

              <a
                href="https://zalo.me/0869500573"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2.5 p-2.5 bg-blue-800/50 hover:bg-blue-800/75 border border-blue-400/35 rounded-xl transition group"
              >
                <div className="h-8 w-8 rounded-full overflow-hidden shrink-0 group-hover:scale-105 transition-transform">
                  <ZaloIcon className="h-8 w-8" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-extrabold text-white group-hover:text-sky-200 transition-colors truncate">
                    Zalo CSKH 24/7
                  </p>
                  <p className="text-[11px] text-blue-100 font-mono truncate">0869 500 573</p>
                </div>
                <ExternalLink className="h-3.5 w-3.5 text-blue-200 group-hover:text-white shrink-0" />
              </a>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-blue-100 pt-0.5">
              <span className="inline-flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                <strong className="text-white font-mono">1900 0000</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                <span>cskh@nexuslogistics.vn</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                <span>Nexus Tower, TP. Hồ Chí Minh</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Slim Copyright Strip */}
      <div className="w-full border-t border-blue-500/50 bg-blue-800/90 py-2.5 text-[11px] text-blue-100">
        <div className="w-full max-w-[1536px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-12 flex flex-col sm:flex-row items-center justify-between gap-1.5">
          <p>© 2026 Nexus Logistics Management System — Đồ án Khóa Luận Tốt Nghiệp Kỹ Sư CNTT.</p>
          <div className="flex items-center gap-3">
            <RouterLink to="/terms-of-service" className="hover:text-white transition">
              Quy Chuẩn
            </RouterLink>
            <span className="text-blue-400">•</span>
            <RouterLink to="/terms-of-service" className="hover:text-white transition">
              Bảo Mật
            </RouterLink>
            <span className="text-blue-400">•</span>
            <RouterLink to="/network" className="hover:text-white transition">
              34 Hubs
            </RouterLink>
          </div>
        </div>
      </div>
    </footer>
  );
};
