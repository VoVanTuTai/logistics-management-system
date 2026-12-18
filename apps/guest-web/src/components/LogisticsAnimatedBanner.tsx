import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Truck,
  ShieldCheck,
  Zap,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Percent,
  Clock,
  CheckCircle2,
  Package,
  Layers,
  PhoneCall,
  Search,
  Calculator,
  MapPin,
  Sparkles,
  User,
  Lock,
  RefreshCw,
  X,
  Phone,
} from 'lucide-react';
import { NexusBrandLogo, NexusBrandMark } from './NexusBrandLogo';
import { CustomerAppDownload } from './CustomerAppDownload';
import './LogisticsAnimatedBanner.css';

interface PromoSlide {
  id: number;
  bgImage: string;
  campaignBadge: string;
  badgeAccent: string;
  headlineMain: string;
  headlineHighlight: string;
  subDescription: string;
  keyFeatures: {
    icon: React.ElementType;
    label: string;
    detail: string;
  }[];
  primaryAction: {
    label: string;
    type: 'create' | 'search' | 'calculator' | 'zalo';
  };
  secondaryAction?: {
    label: string;
    type: 'create' | 'search' | 'calculator' | 'zalo' | 'terms';
  };
}

const PROMO_SLIDES: PromoSlide[] = [
  {
    id: 0,
    bgImage:
      'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=2000&q=80',
    campaignBadge: '⚡ NEXUS EXPRESS • HỎA TỐC LIÊN TỈNH 24H',
    badgeAccent: 'bg-white/20 text-white border-white/30',
    headlineMain: 'HẠ TẦNG VẬN TẢI BƯU CHÍNH NEXUS',
    headlineHighlight: 'GIAO HỎA TỐC 24H • KẾT NỐI 34 HUBS TOÀN QUỐC',
    subDescription:
      'Mô hình điều phối trung tâm khai thác bưu phẩm thông minh kết hợp tuyến bay trục Hà Nội ⇄ TP. Hồ Chí Minh. Cam kết chuẩn SLA 99.4%, hiển thị lộ trình thời gian thực.',
    keyFeatures: [
      {
        icon: Zap,
        label: 'Lấy Hàng 30 Phút',
        detail: 'Bưu tá tiếp nhận tận nơi sau khi tạo đơn',
      },
      {
        icon: Clock,
        label: 'Chuẩn SLA 99.4%',
        detail: 'Cam kết giao đúng giờ trên toàn quốc',
      },
      {
        icon: Truck,
        label: 'Tuyến Bay Trục 24H',
        detail: 'Kết nối hỏa tốc các trung tâm bưu phẩm',
      },
    ],
    primaryAction: { label: 'Tạo Đơn Gửi Ngay', type: 'create' },
    secondaryAction: { label: 'Tra Cứu Lộ Trình', type: 'search' },
  },
  {
    id: 1,
    bgImage:
      'https://images.unsplash.com/photo-1553413077-190dd305871c?auto=format&fit=crop&w=2000&q=80',
    campaignBadge: '🛡️ QUY CHUẨN AN TOÀN • BẢO HIỂM BƯU GỬI 100%',
    badgeAccent: 'bg-white/20 text-white border-white/30',
    headlineMain: 'QUY TRÌNH KIỂM SOÁT BƯU PHẨM',
    headlineHighlight: 'BẢO TOÀN KIỆN HÀNG • NIÊM PHONG SEAL X8',
    subDescription:
      'Quy chuẩn đóng gói chống va đập 3 lớp, kẹp chì an toàn bảo mật bưu phẩm và cam kết bồi thường 100% giá trị khai báo khi có rủi ro phát sinh trong vận chuyển.',
    keyFeatures: [
      {
        icon: ShieldCheck,
        label: 'Bảo Hiểm 100% Khai Giá',
        detail: 'Thẩm định bồi thường bưu kiện trong 24h',
      },
      {
        icon: Package,
        label: 'Chống Móp Vỡ Bưu Phẩm',
        detail: 'Quy chuẩn đóng gói bọc lót chống sốc',
      },
      {
        icon: CheckCircle2,
        label: 'Niêm Phong Seal X8',
        detail: 'Kẹp chì điện tử chống cạy mở bưu phẩm',
      },
    ],
    primaryAction: { label: 'Dự Toán Cước Bưu Chính', type: 'calculator' },
    secondaryAction: { label: 'Quy Chuẩn Bồi Thường', type: 'terms' },
  },
  {
    id: 2,
    bgImage:
      'https://images.unsplash.com/photo-1526367790999-0150786686a2?auto=format&fit=crop&w=2000&q=80',
    campaignBadge: '📦 ĐỒNG HÀNH SHOP ONLINE • ĐỐI SOÁT COD T+1',
    badgeAccent: 'bg-white/20 text-white border-white/30',
    headlineMain: 'GIẢI PHÁP THƯƠNG MẠI ĐIỆN TỬ',
    headlineHighlight: 'MIỄN PHÍ THU HỘ COD • TỰ ĐỘNG VỀ TÀI KHOẢN',
    subDescription:
      'Dòng tiền thu hộ COD tự động đối soát định kỳ mỗi ngày, chuyển khoản không giữ vốn shop. Ký nhận điện tử POD bằng hình ảnh thực tế thời gian thực.',
    keyFeatures: [
      {
        icon: Percent,
        label: 'Phí Thu Hộ 0 Đồng',
        detail: 'Miễn phí toàn bộ cước thu tiền mặt COD',
      },
      {
        icon: Layers,
        label: 'Đối Soát T+1 Mỗi Sáng',
        detail: 'Chuyển khoản tự động không giam vốn shop',
      },
      {
        icon: ShieldCheck,
        label: 'Ảnh Ký Nhận POD MinIO',
        detail: 'Xác thực chữ ký người nhận trong 3 giây',
      },
    ],
    primaryAction: { label: 'Tạo Vận Đơn Thử Nghiệm', type: 'create' },
    secondaryAction: { label: 'Chat Zalo Bưu Chính', type: 'zalo' },
  },
];

interface LogisticsAnimatedBannerProps {
  onQuickTrack?: (code: string) => void;
  trackingCode?: string;
  setTrackingCode?: (code: string) => void;
  receiverPhone?: string;
  setReceiverPhone?: (phone: string) => void;
  isLoggedIn?: boolean;
  userDisplayName?: string;
  userPhone?: string;
  isSearching?: boolean;
  onTrackingSubmit?: (e: React.FormEvent) => void;
  onSampleCodeClick?: (code: string) => void;
  onClearTracking?: () => void;
}

export const LogisticsAnimatedBanner: React.FC<LogisticsAnimatedBannerProps> = ({
  onQuickTrack,
  trackingCode,
  setTrackingCode,
  receiverPhone = '',
  setReceiverPhone,
  isLoggedIn = false,
  userDisplayName,
  userPhone,
  isSearching = false,
  onTrackingSubmit,
  onClearTracking,
}) => {
  const [currentSlide, setCurrentSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [localAwb, setLocalAwb] = useState('');
  const [activeTab, setActiveTab] = useState<'track' | 'calc' | 'network' | 'zalo'>('track');
  const navigate = useNavigate();

  const currentCode = trackingCode !== undefined ? trackingCode : localAwb;

  const handleCodeChange = (val: string) => {
    if (setTrackingCode) {
      setTrackingCode(val);
    } else {
      setLocalAwb(val);
    }
  };

  const handleClear = () => {
    if (onClearTracking) {
      onClearTracking();
    } else {
      handleCodeChange('');
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (onTrackingSubmit) {
      onTrackingSubmit(e);
      return;
    }
    const clean = currentCode.trim().toUpperCase();
    if (!clean) return;
    if (onQuickTrack) {
      onQuickTrack(clean);
    }
  };

  const SLIDE_DURATION = 6000; // 6s per slide, smooth J&T pacing

  useEffect(() => {
    if (isPaused) return;

    const timer = window.setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % PROMO_SLIDES.length);
    }, SLIDE_DURATION);

    return () => window.clearInterval(timer);
  }, [isPaused]);

  const handlePrev = () => {
    setCurrentSlide((prev) => (prev - 1 + PROMO_SLIDES.length) % PROMO_SLIDES.length);
  };

  const handleNext = () => {
    setCurrentSlide((prev) => (prev + 1) % PROMO_SLIDES.length);
  };

  const handleAction = (type: 'create' | 'search' | 'calculator' | 'zalo' | 'terms') => {
    if (type === 'create') {
      navigate('/create');
      return;
    }
    if (type === 'terms') {
      navigate('/terms-of-service');
      return;
    }
    if (type === 'zalo') {
      window.open('https://zalo.me/0869500573', '_blank');
      return;
    }
    if (type === 'search') {
      const searchEl = document.querySelector('input[placeholder*="Nhập mã vận đơn"]') as HTMLInputElement;
      if (searchEl) {
        searchEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        searchEl.focus();
      }
      return;
    }
    if (type === 'calculator') {
      const calcEl = document.getElementById('fee-calculator-section') || document.querySelector('input[type="number"]');
      if (calcEl) {
        calcEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const [selectedFeature, setSelectedFeature] = useState(0);

  useEffect(() => {
    setSelectedFeature(0);
  }, [currentSlide]);

  useEffect(() => {
    if (isPaused) return;
    const featureTimer = window.setInterval(() => {
      setSelectedFeature((prev) => (prev + 1) % 3);
    }, 2000);
    return () => window.clearInterval(featureTimer);
  }, [isPaused, currentSlide]);

  const slide = PROMO_SLIDES[currentSlide];

  return (
    <div
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      className="space-y-0 overflow-hidden border border-slate-200/90 shadow-xs select-none bg-white"
    >
      {/* 1. J&T-STYLE FULL-IMPACT HERO SLIDER STAGE */}
      <div className="relative min-h-[380px] sm:min-h-[420px] lg:min-h-[460px] flex items-center overflow-hidden bg-slate-950">
        {/* Real Logistics Photographic Backgrounds with Cross-fade and subtle zoom */}
        {PROMO_SLIDES.map((s, idx) => (
          <div
            key={s.id}
            className={`absolute inset-0 transition-opacity duration-1000 ease-in-out ${idx === currentSlide ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
          >
            <img
              src={s.bgImage}
              alt={s.headlineMain}
              className={`w-full h-full object-cover transition-transform duration-7000 ease-out ${idx === currentSlide ? 'scale-105' : 'scale-100'
                }`}
            />
          </div>
        ))}

        {/* Professional Enterprise Directional Gradient Scrim: Rich Royal Blue with high text contrast */}
        <div className="absolute inset-0 bg-gradient-to-r from-blue-950/95 via-blue-900/80 to-blue-950/30 pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-t from-blue-950/80 via-transparent to-blue-950/20 pointer-events-none" />

        {/* Content Container (Full-Width Responsive 1536px Grid) */}
        <div className="relative z-10 w-full max-w-[1536px] mx-auto px-6 sm:px-10 lg:px-12 xl:px-16 py-10 sm:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          {/* Left Column (8 cols): Typography & Real Enterprise Badges */}
          <div className="lg:col-span-8 space-y-4">
            {/* Top Campaign Badge with Official Nexus Logo */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="py-1 px-3 bg-white/95 border border-white/60 shadow-xs rounded-full">
                <NexusBrandLogo size="sm" variant="light" asLink={false} />
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-black tracking-wide border shadow-xs rounded-full ${slide.badgeAccent}`}
              >
                <span className="h-1.5 w-1.5 bg-emerald-400 animate-pulse rounded-full" />
                <span>{slide.campaignBadge}</span>
              </span>
            </div>

            {/* Main Punchy Headlines in Clean White & Nexus Sky Blue */}
            <div className="space-y-1.5">
              <h2 className="text-3xl sm:text-4xl lg:text-[42px] font-black tracking-tight leading-tight text-white drop-shadow-xs">
                {slide.headlineMain}
                <span className="block text-sky-300 font-extrabold sm:mt-1">
                  {slide.headlineHighlight}
                </span>
              </h2>
              <p className="text-sm sm:text-base text-blue-100 font-medium leading-relaxed max-w-2xl drop-shadow-xs">
                {slide.subDescription}
              </p>
            </div>

            {/* Translucent frosted-glass benefit cards with dynamic sheen & wave choreography */}
            <div key={`benefits-${slide.id}`} className="nexus-hero-benefits">
              {slide.keyFeatures.map((feat, fIdx) => {
                const isSelected = selectedFeature === fIdx;
                const FeatureIcon = feat.icon;
                return (
                  <button
                    type="button"
                    key={fIdx}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedFeature(fIdx)}
                    onMouseEnter={() => setSelectedFeature(fIdx)}
                    className={`nexus-hero-benefit ${isSelected ? 'nexus-hero-benefit--selected' : ''}`}
                    style={
                      {
                        '--benefit-delay': `${fIdx * 100}ms`,
                        '--benefit-float-delay': `${fIdx * 450}ms`,
                      } as React.CSSProperties
                    }
                  >
                    <span className="nexus-hero-benefit__top">
                      <span className="nexus-hero-benefit__icon">
                        <FeatureIcon size={19} strokeWidth={1.8} aria-hidden="true" />
                      </span>
                      <span className="nexus-hero-benefit__number" aria-hidden="true">
                        0{fIdx + 1}
                      </span>
                    </span>
                    <span className="nexus-hero-benefit__title">{feat.label}</span>
                    <span className="nexus-hero-benefit__detail">{feat.detail}</span>
                    {isSelected && (
                      <CheckCircle2
                        className="nexus-hero-benefit__check"
                        size={14}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* CTA Action Buttons */}
            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={() => handleAction(slide.primaryAction.type)}
                className="nexus-hero-primary"
              >
                <span className="nexus-hero-primary__sheen" aria-hidden="true" />
                <span className="relative z-10">{slide.primaryAction.label}</span>
                <ArrowRight className="relative z-10 h-4 w-4" />
                <span className="nexus-cta-hand" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    className="h-5 w-5"
                  >
                    <path
                      d="M9.5 11.2V5.3a1.45 1.45 0 0 1 2.9 0v4.3m0-1.2a1.4 1.4 0 0 1 2.8 0v1.6m0-1a1.35 1.35 0 0 1 2.7 0v2.1m0-.5a1.3 1.3 0 0 1 2.6 0v3.3c0 3.4-2.4 5.9-5.8 5.9h-1.8c-2.2 0-4.1-1.1-5.2-3l-2.3-3.7a1.4 1.4 0 0 1 2.1-1.8l2 1.6V11.2Z"
                      fill="#FFFFFF"
                      stroke="#1D4ED8"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              </button>

              {slide.secondaryAction && (
                <button
                  type="button"
                  onClick={() => handleAction(slide.secondaryAction!.type)}
                  className="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 backdrop-blur-md text-white font-bold text-xs sm:text-sm border border-sky-200/30 hover:border-sky-200/60 transition active:scale-95 cursor-pointer"
                >
                  {slide.secondaryAction.type === 'zalo' && (
                    <PhoneCall className="h-4 w-4 text-sky-300" />
                  )}
                  <span>{slide.secondaryAction.label}</span>
                </button>
              )}
            </div>
          </div>

          {/* Customer app spotlight */}
          <div className="lg:col-span-4 min-w-0 flex flex-col items-start lg:items-end gap-5 pb-4">
            <CustomerAppDownload variant="banner" />
          </div>
        </div>

        {/* J&T-Style Floating Navigation Chevron Controls */}
        <button
          type="button"
          onClick={handlePrev}
          className="absolute left-3 top-1/2 -translate-y-1/2 z-20 h-10 w-10 rounded-full bg-white/80 hover:bg-white text-slate-800 hover:text-blue-600 shadow-md flex items-center justify-center transition active:scale-95 cursor-pointer"
          aria-label="Slide trước"
          title="Banner trước"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={handleNext}
          className="absolute right-3 top-1/2 -translate-y-1/2 z-20 h-10 w-10 rounded-full bg-white/80 hover:bg-white text-slate-800 hover:text-blue-600 shadow-md flex items-center justify-center transition active:scale-95 cursor-pointer"
          aria-label="Slide tiếp theo"
          title="Banner tiếp theo"
        >
          <ChevronRight className="h-5 w-5" />
        </button>

        {/* J&T-Style Expanding Pagination Bars (Bottom Right) */}
        <div className="absolute bottom-4 right-6 sm:right-10 z-20 flex items-center gap-1.5">
          {PROMO_SLIDES.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setCurrentSlide(idx)}
              className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${idx === currentSlide
                ? 'w-8 bg-blue-500 shadow-xs'
                : 'w-3 bg-white/50 hover:bg-white/80'
                }`}
              aria-label={`Đi tới banner ${idx + 1}`}
            />
          ))}
        </div>
      </div>

      {/* 2. J&T-STYLE INTEGRATED QUICK UTILITY BAR (Full-Width Responsive 1536px Layout) */}
      <div className="bg-white border-t border-slate-200 shadow-xs">
        {/* Official Station Branding Bar */}
        <div className="bg-gradient-to-r from-blue-700 via-blue-600 to-blue-700 text-white border-b border-blue-500/50 shadow-xs">
          <div className="w-full max-w-[1536px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-12 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <NexusBrandMark size="sm" variant="dark" className="shadow-xs" />
              <div>
                <h3 className="font-black text-xs sm:text-sm tracking-tight text-white flex items-center gap-2">
                  TRẠM DỊCH VỤ BƯU CHÍNH ĐIỆN TỬ NEXUS EXPRESS
                  <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 text-[9px] font-bold bg-white/20 text-white border border-white/30">
                    <span className="h-1.5 w-1.5 bg-emerald-300 animate-pulse" />
                    Đồ Án Kỹ Sư CNTT 2026
                  </span>
                </h3>
                <p className="text-[10px] text-blue-100 font-medium">Mô hình điều phối trung tâm khai thác bưu phẩm • Tra cứu hành trình thời gian thực • Mạng lưới 34 Hubs</p>
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs font-semibold">
              <div className="hidden sm:flex items-center gap-2 text-[11px] text-blue-100">
                <span>Tổng Đài Demo: <strong className="text-white font-mono">1900 0000</strong></span>
                <span className="text-blue-300">•</span>
                <span>Zalo Trực Tuyến: <strong className="text-white font-mono">0869 500 573</strong></span>
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Tabs Header (Full-Width 1536px) */}
        <div className="w-full max-w-[1536px] mx-auto border-b border-slate-100">
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-slate-100 bg-slate-50/70">
            <button
              type="button"
              onClick={() => setActiveTab('track')}
              className={`py-3.5 px-4 flex items-center justify-center gap-2 text-xs font-black transition cursor-pointer ${activeTab === 'track'
                ? 'bg-white text-blue-600 border-t-2 border-blue-600 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/60'
                }`}
            >
              <Search className="h-4 w-4 text-blue-600" />
              <span>Tra Cứu Vận Đơn</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('calc');
                handleAction('calculator');
              }}
              className={`py-3.5 px-4 flex items-center justify-center gap-2 text-xs font-bold transition cursor-pointer ${activeTab === 'calc'
                ? 'bg-white text-blue-600 border-t-2 border-blue-600 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/60'
                }`}
            >
              <Calculator className="h-4 w-4 text-emerald-600" />
              <span>Ước Tính Cước Phí</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('network');
                navigate('/network');
              }}
              className={`py-3.5 px-4 flex items-center justify-center gap-2 text-xs font-bold transition cursor-pointer ${activeTab === 'network'
                ? 'bg-white text-blue-600 border-t-2 border-blue-600 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/60'
                }`}
            >
              <MapPin className="h-4 w-4 text-amber-500" />
              <span>34 Bưu Cục Toàn Quốc</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('zalo');
                handleAction('zalo');
              }}
              className={`py-3.5 px-4 flex items-center justify-center gap-2 text-xs font-bold transition cursor-pointer ${activeTab === 'zalo'
                ? 'bg-white text-blue-600 border-t-2 border-blue-600 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/60'
                }`}
            >
              <PhoneCall className="h-4 w-4 text-blue-500" />
              <span>Hotline / Zalo 24/7</span>
            </button>
          </div>
        </div>

        {/* Tab 1: Tra Cứu Vận Đơn (Full-Width Responsive 1536px Console) */}
        {activeTab === 'track' && (
          <div className="w-full max-w-[1536px] mx-auto p-5 sm:p-7 bg-white rounded-b-2xl border-x border-b border-slate-200 shadow-xs space-y-4">
            {/* Account Status / Security Badge */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              {isLoggedIn ? (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-50 border border-blue-200 text-blue-800 font-bold text-[11px] rounded-full">
                  <User className="h-3.5 w-3.5 text-blue-600" />
                  Tài khoản: {userDisplayName || userPhone} (Đã xác thực bảo mật)
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-blue-50 border border-blue-200 text-blue-800 font-bold text-[11px] rounded-full">
                  <Lock className="h-3 w-3 text-blue-600" />
                  Tra cứu an toàn: Khách chưa đăng nhập vui lòng nhập Mã vận đơn & SĐT người nhận
                </div>
              )}

              {!isLoggedIn && (
                <button
                  type="button"
                  onClick={() => navigate('/login')}
                  className="text-[11px] font-bold text-blue-600 hover:text-blue-800 underline flex items-center gap-1 ml-auto cursor-pointer"
                >
                  Đăng nhập xem nhanh <ChevronRight className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* Tracking Input Form */}
            <form onSubmit={handleFormSubmit} className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-xs font-black text-blue-700 bg-blue-100/70 px-2 py-0.5 border border-blue-200 rounded">
                  AWB#
                </span>
                <input
                  type="text"
                  value={currentCode}
                  onChange={(e) => handleCodeChange(e.target.value)}
                  placeholder="Nhập mã vận đơn bưu chính (VD: 111089343576)..."
                  className="w-full rounded-lg bg-slate-50 pl-20 pr-10 py-3 text-sm font-mono font-bold uppercase tracking-wider text-slate-900 placeholder-slate-400 outline-none focus:bg-white focus:border-blue-600 border border-slate-300 transition shadow-2xs"
                />
                {currentCode && (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                    title="Xóa mã"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              {!isLoggedIn && (
                <div className="relative sm:w-64">
                  <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="tel"
                    value={receiverPhone}
                    onChange={(e) => setReceiverPhone && setReceiverPhone(e.target.value)}
                    placeholder="SĐT người nhận..."
                    className="w-full rounded-lg bg-slate-50 pl-10 pr-3 py-3 text-sm font-bold text-slate-900 placeholder-slate-400 outline-none focus:bg-white focus:border-blue-600 border border-slate-300 transition shadow-2xs"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={isSearching}
                className="bg-blue-600 hover:bg-blue-700 text-white px-8 py-3 rounded-lg font-black text-xs uppercase tracking-wider transition flex items-center justify-center gap-2 shrink-0 disabled:opacity-50 shadow-xs active:scale-95 cursor-pointer"
              >
                {isSearching ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Search className="h-4 w-4" strokeWidth={2.4} />
                )}
                <span>Tra Cứu Vận Đơn</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
