import { create } from 'zustand';

export interface CustomerUser {
  id: string;
  username: string;
  displayName: string | null;
  phone: string | null;
  roles: string[];
}

interface AuthState {
  phone: string | null;
  token: string | null;
  user: CustomerUser | null;
  sessionNotice: string | null;
  login: (phone: string, token: string, user?: CustomerUser | null) => void;
  logout: (notice?: string | null) => void;
  clearSessionNotice: () => void;
}

const STORAGE_KEY = 'nexus_guest_auth';

function getVietnamDateKey(dateMs: number = Date.now()): string {
  const vnTime = new Date(dateMs + 7 * 60 * 60 * 1000);
  const year = vnTime.getUTCFullYear();
  const month = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnTime.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function loadInitialState(): {
  phone: string | null;
  token: string | null;
  user: CustomerUser | null;
  sessionNotice: string | null;
} {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const todayKey = getVietnamDateKey();
      if (parsed.loggedInDateKey && parsed.loggedInDateKey !== todayKey) {
        localStorage.removeItem(STORAGE_KEY);
        return {
          phone: null,
          token: null,
          user: null,
          sessionNotice:
            'Phiên làm việc trong ngày đã kết thúc (00:00). Vui lòng đăng nhập lại cho ngày làm việc mới.',
        };
      }
      return {
        phone: parsed.phone || null,
        token: parsed.token || null,
        user: parsed.user || null,
        sessionNotice: null,
      };
    }
  } catch {}
  return { phone: null, token: null, user: null, sessionNotice: null };
}

const initialState = loadInitialState();

export const useAuthStore = create<AuthState>((set) => ({
  phone: initialState.phone,
  token: initialState.token,
  user: initialState.user,
  sessionNotice: initialState.sessionNotice,
  login: (phone, token, user) => {
    const resolvedUser: CustomerUser = user || {
      id: phone,
      username: phone,
      displayName: phone,
      phone,
      roles: ['CUSTOMER'],
    };
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          phone,
          token,
          user: resolvedUser,
          loggedInDateKey: getVietnamDateKey(),
        }),
      );
    } catch {}
    set({ phone, token, user: resolvedUser, sessionNotice: null });
  },
  logout: (notice = null) => {
    try {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem('nexus_tracking_active_route');
    } catch {}
    set({ phone: null, token: null, user: null, sessionNotice: notice });
  },
  clearSessionNotice: () => set({ sessionNotice: null }),
}));
