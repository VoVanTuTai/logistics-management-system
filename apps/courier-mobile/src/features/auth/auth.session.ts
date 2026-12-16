import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { useAppStore } from '../../store/appStore';
import { appEnv } from '../../utils/env';
import type { LoginResultDto } from './auth.types';

const AUTH_SESSION_STORAGE_KEY = 'courier-mobile.auth-session';
declare const require: (moduleName: string) => unknown;

type SecureStoreAdapter = {
  isAvailableAsync?: () => Promise<boolean>;
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
};

function getSecureStoreAdapter(): SecureStoreAdapter | null {
  if (Platform.OS === 'web') {
    return null;
  }
  try {
    return require('expo-secure-store') as SecureStoreAdapter;
  } catch {
    return null;
  }
}

const secureStore = getSecureStoreAdapter();

async function readSessionRaw(): Promise<string | null> {
  if (secureStore) {
    try {
      if (typeof secureStore.isAvailableAsync === 'function') {
        const available = await secureStore.isAvailableAsync().catch(() => false);
        if (available) {
          const val = await secureStore.getItemAsync(AUTH_SESSION_STORAGE_KEY);
          if (val) return val;
        }
      } else {
        const val = await secureStore.getItemAsync(AUTH_SESSION_STORAGE_KEY);
        if (val) return val;
      }
    } catch {
      // SecureStore not available or failed on this platform (e.g. Expo Go / Web), fallback to AsyncStorage
    }
  }

  try {
    return await AsyncStorage.getItem(AUTH_SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

async function writeSessionRaw(rawValue: string): Promise<void> {
  if (secureStore) {
    try {
      if (typeof secureStore.isAvailableAsync === 'function') {
        const available = await secureStore.isAvailableAsync().catch(() => false);
        if (available) {
          await secureStore.setItemAsync(AUTH_SESSION_STORAGE_KEY, rawValue);
          return;
        }
      } else {
        await secureStore.setItemAsync(AUTH_SESSION_STORAGE_KEY, rawValue);
        return;
      }
    } catch {
      // SecureStore not available or failed, fallback to AsyncStorage
    }
  }

  try {
    await AsyncStorage.setItem(AUTH_SESSION_STORAGE_KEY, rawValue);
  } catch {
    // ignore
  }
}

async function deleteSessionRaw(): Promise<void> {
  if (secureStore) {
    try {
      if (typeof secureStore.isAvailableAsync === 'function') {
        const available = await secureStore.isAvailableAsync().catch(() => false);
        if (available) {
          await secureStore.deleteItemAsync(AUTH_SESSION_STORAGE_KEY);
          return;
        }
      } else {
        await secureStore.deleteItemAsync(AUTH_SESSION_STORAGE_KEY);
        return;
      }
    } catch {
      // SecureStore not available or failed, fallback to AsyncStorage
    }
  }

  try {
    await AsyncStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function loadStoredAuthSession(): Promise<LoginResultDto | null> {
  const rawValue = await readSessionRaw();

  if (!rawValue) {
    return null;
  }

  try {
    return JSON.parse(rawValue) as LoginResultDto;
  } catch {
    await deleteSessionRaw();
    return null;
  }
}

export async function hydrateAuthSession(): Promise<void> {
  const session = await loadStoredAuthSession();

  if (!session) {
    useAppStore.getState().setGuest();
    return;
  }

  const todayVn = getTodayDateString();
  if (session.sessionDate && session.sessionDate !== todayVn) {
    await deleteSessionRaw();
    useAppStore.getState().setGuest();
    useAppStore
      .getState()
      .setGlobalError(
        'Phiên làm việc trong ngày đã kết thúc (00:00). Vui lòng đăng nhập lại cho ngày làm việc mới.',
      );
    return;
  }

  useAppStore.getState().setSession(session);
}

export function getTodayDateString(date: Date = new Date()): string {
  const vnTime = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const year = vnTime.getUTCFullYear();
  const month = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnTime.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export async function persistAuthSession(
  session: LoginResultDto,
): Promise<void> {
  const sessionWithMeta: LoginResultDto = {
    ...session,
    sessionDate: session.sessionDate ?? getTodayDateString(),
    loggedInAt: session.loggedInAt ?? new Date().toISOString(),
    buildId: session.buildId ?? appEnv.buildId,
  };
  await writeSessionRaw(JSON.stringify(sessionWithMeta));
  useAppStore.getState().setSession(sessionWithMeta);
}

export async function clearAuthSession(): Promise<void> {
  await deleteSessionRaw();
  useAppStore.getState().clearSession();
}

const REMEMBERED_CREDENTIALS_STORAGE_KEY = 'courier-mobile.remembered-credentials';

export interface RememberedCredentials {
  username: string;
  password?: string;
  rememberMe: boolean;
}

export async function loadRememberedCredentials(): Promise<RememberedCredentials | null> {
  try {
    const raw = await AsyncStorage.getItem(REMEMBERED_CREDENTIALS_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as RememberedCredentials;
  } catch {
    return null;
  }
}

export async function saveRememberedCredentials(creds: RememberedCredentials): Promise<void> {
  try {
    await AsyncStorage.setItem(REMEMBERED_CREDENTIALS_STORAGE_KEY, JSON.stringify(creds));
  } catch {
    // ignore
  }
}

export async function clearRememberedCredentials(): Promise<void> {
  try {
    await AsyncStorage.removeItem(REMEMBERED_CREDENTIALS_STORAGE_KEY);
  } catch {
    // ignore
  }
}

