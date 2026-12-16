import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { UserProfileResponse } from '../services/api/auth.api';

export interface AuthSession {
  accessToken: string;
  user: UserProfileResponse;
  loggedInDateKey?: string;
}

const STORAGE_KEY = 'NEXUS_CUSTOMER_AUTH_SESSION_V2';

function getVietnamDateKey(dateMs: number = Date.now()): string {
  const vnTime = new Date(dateMs + 7 * 60 * 60 * 1000);
  const year = vnTime.getUTCFullYear();
  const month = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnTime.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

let globalSession: AuthSession | null = null;
let globalSessionNotice: string | null = null;
let isInitialized = false;
const listeners = new Set<(session: AuthSession | null) => void>();
const noticeListeners = new Set<(notice: string | null) => void>();

function emitNotice(notice: string | null): void {
  globalSessionNotice = notice;
  noticeListeners.forEach((listener) => listener(globalSessionNotice));
}

async function initStorage(): Promise<void> {
  if (isInitialized) return;
  try {
    let raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw && typeof window !== 'undefined' && window.localStorage) {
      raw = window.localStorage.getItem(STORAGE_KEY);
    }
    if (raw) {
      const parsed = JSON.parse(raw) as AuthSession;
      if (parsed.loggedInDateKey && parsed.loggedInDateKey !== getVietnamDateKey()) {
        globalSession = null;
        AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
        try {
          if (typeof window !== 'undefined' && window.localStorage) {
            window.localStorage.removeItem(STORAGE_KEY);
          }
        } catch {}
        emitNotice(
          'Phiên làm việc trong ngày đã kết thúc (00:00). Vui lòng đăng nhập lại cho ngày làm việc mới.',
        );
      } else {
        globalSession = parsed;
      }
    }
  } catch {
    // Ignore storage init error
  } finally {
    isInitialized = true;
    listeners.forEach((listener) => listener(globalSession));
  }
}

// Trigger initial load
initStorage();

export const authStore = {
  getSession: (): AuthSession | null => globalSession,

  getAccessToken: (): string | null => globalSession?.accessToken ?? null,

  getUser: (): UserProfileResponse | null => globalSession?.user ?? null,

  getSessionNotice: (): string | null => globalSessionNotice,

  clearSessionNotice: (): void => {
    emitNotice(null);
  },

  setSession: (session: AuthSession | null): void => {
    const nextSession = session
      ? { ...session, loggedInDateKey: session.loggedInDateKey ?? getVietnamDateKey() }
      : null;
    globalSession = nextSession;
    if (nextSession) {
      emitNotice(null);
    }
    const rawValue = nextSession ? JSON.stringify(nextSession) : null;

    AsyncStorage.setItem(STORAGE_KEY, rawValue ?? '').catch(() => {});
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        if (rawValue) {
          window.localStorage.setItem(STORAGE_KEY, rawValue);
        } else {
          window.localStorage.removeItem(STORAGE_KEY);
        }
      }
    } catch {
      // Ignore web storage errors
    }

    listeners.forEach((listener) => listener(globalSession));
  },

  logout: (notice: string | null = null): void => {
    globalSession = null;
    AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Ignore web storage errors
    }
    emitNotice(notice);
    listeners.forEach((listener) => listener(null));
  },

  subscribe: (listener: (session: AuthSession | null) => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  subscribeNotice: (listener: (notice: string | null) => void): (() => void) => {
    noticeListeners.add(listener);
    return () => noticeListeners.delete(listener);
  },
};

export function useSessionNotice(): string | null {
  const [notice, setNotice] = useState<string | null>(authStore.getSessionNotice());

  useEffect(() => {
    const unsubscribe = authStore.subscribeNotice((nextNotice) => {
      setNotice(nextNotice);
    });
    return unsubscribe;
  }, []);

  return notice;
}

export function useAuthSession(): AuthSession | null {
  const [session, setSession] = useState<AuthSession | null>(authStore.getSession());

  useEffect(() => {
    const unsubscribe = authStore.subscribe((newSession) => {
      setSession(newSession);
    });
    return unsubscribe;
  }, []);

  return session;
}

export default authStore;
