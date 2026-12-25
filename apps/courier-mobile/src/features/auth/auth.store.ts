import { create } from 'zustand';

import { useAppStore } from '../../store/appStore';
import { queryClient } from '../../store/queryClient';
import { ApiClientError, shouldQueueOffline } from '../../services/api/client';
import { appEnv } from '../../utils/env';
import { authApi } from './auth.api';
import {
  clearAuthSession,
  getTodayDateString,
  loadStoredAuthSession,
  persistAuthSession,
} from './auth.session';
import type { LoginFormValues, LoginResultDto } from './auth.types';

type AuthStoreStatus = 'booting' | 'authenticated' | 'guest';

interface AuthStoreState {
  status: AuthStoreStatus;
  session: LoginResultDto | null;
  isLoading: boolean;
  errorMessage: string | null;
  restoreSession: () => Promise<void>;
  refreshMobilePermissions: (force?: boolean) => Promise<void>;
  getValidAccessToken: () => Promise<string>;
  login: (credentials: LoginFormValues) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
  checkDayExpiry: () => Promise<boolean>;
}

const ACCESS_TOKEN_REFRESH_SKEW_MS = 60_000;
const MOBILE_PERMISSIONS_TTL_MS = 60_000;
const COURIER_APP_ALLOWED_ROLES = new Set([
  'SYSTEM_ADMIN',
  'ADMIN',
  'HQ_OPS',
  'REGIONAL_OPS',
  'PROVINCIAL_OPS',
  'HUB_MANAGER',
  'HUB_STAFF',
  'OPS_ADMIN',
  'OPS_VIEWER',
  'OPS',
  'COURIER',
  'DRIVER',
  'SHIPPER',
]);

let refreshSessionPromise: Promise<LoginResultDto> | null = null;
const inFlightPermissionRequests = new Map<string, Promise<LoginResultDto>>();
let lastRateLimitWarningTime = 0;

function logRateLimitWarningOnce(userId: string, errorMsg: string): void {
  const now = Date.now();
  if (now - lastRateLimitWarningTime > 30_000) {
    lastRateLimitWarningTime = now;
    console.warn(
      '[permissions] Rate limited while loading permissions for user',
      userId,
      '- using cached permissions. error=',
      errorMsg,
    );
  }
}

function toErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }

  return fallback;
}

function isExpiringAt(value: string | null | undefined, skewMs = 0): boolean {
  if (!value) {
    return true;
  }

  const expiresAt = new Date(value).getTime();
  if (!Number.isFinite(expiresAt)) {
    return true;
  }

  return expiresAt <= Date.now() + skewMs;
}

async function withEffectiveMobilePermissions(
  session: LoginResultDto,
  force = false,
): Promise<LoginResultDto> {
  const userId = session.user.id;

  // 1. Check TTL cache if not forced
  if (!force && session.user.mobilePermissionsLoadedAt && session.user.mobilePermissions) {
    const loadedAt = new Date(session.user.mobilePermissionsLoadedAt).getTime();
    if (!Number.isNaN(loadedAt) && Date.now() - loadedAt < MOBILE_PERMISSIONS_TTL_MS) {
      return session;
    }
  }

  // 2. Deduplicate concurrent in-flight requests for the same user
  const inFlight = inFlightPermissionRequests.get(userId);
  if (inFlight) {
    return inFlight;
  }

  const requestPromise = (async () => {
    try {
      const effectivePermissions = await authApi.getMobilePermissionEffective(
        session.tokens.accessToken,
        session.user.id,
      );

      console.info(
        '[permissions] Loaded effective permissions for user',
        session.user.id,
        'actor=',
        effectivePermissions.actor,
        'hasOverride=',
        effectivePermissions.hasOverride,
        'permissions=',
        JSON.stringify(effectivePermissions.permissions),
      );

      return {
        ...session,
        user: {
          ...session.user,
          mobilePermissionActor: effectivePermissions.actor,
          mobilePermissions: effectivePermissions.permissions,
          mobilePermissionsLoadedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      const isTokenExpired =
        (error instanceof ApiClientError && error.status === 401) ||
        /invalid or expired/i.test(errorMsg) ||
        /unauthorized/i.test(errorMsg) ||
        /jwt/i.test(errorMsg);

      // If token expired but refresh token is valid, attempt silent refresh
      if (
        isTokenExpired &&
        session.tokens?.refreshToken &&
        !isExpiringAt(session.tokens.refreshTokenExpiresAt)
      ) {
        try {
          const refreshed = await authApi.refresh({
            refreshToken: session.tokens.refreshToken,
          });
          assertCourierSession(refreshed);
          const retryPermissions = await authApi.getMobilePermissionEffective(
            refreshed.tokens.accessToken,
            refreshed.user.id,
          );
          console.info(
            '[permissions] Silently refreshed token and loaded permissions for user',
            session.user.id,
          );
          return {
            ...refreshed,
            user: {
              ...refreshed.user,
              mobilePermissionActor: retryPermissions.actor,
              mobilePermissions: retryPermissions.permissions,
              mobilePermissionsLoadedAt: new Date().toISOString(),
            },
          };
        } catch {
          // Fall through to throw below
        }
      }

      if (isTokenExpired) {
        console.info(
          '[permissions] Token expired or invalid for user',
          session.user.id,
          '- requiring fresh login',
        );
        throw error;
      }

      const isRateLimited =
        (error instanceof ApiClientError && error.status === 429) ||
        /too many requests/i.test(errorMsg) ||
        /rate limit/i.test(errorMsg);

      if (isRateLimited) {
        logRateLimitWarningOnce(session.user.id, errorMsg);
      } else {
        console.warn(
          '[permissions] Non-critical error loading permissions for user',
          session.user.id,
          'error=',
          errorMsg,
        );
      }

      return session;
    }
  })().finally(() => {
    inFlightPermissionRequests.delete(userId);
  });

  inFlightPermissionRequests.set(userId, requestPromise);
  return requestPromise;
}

function assertCourierSession(session: LoginResultDto): void {
  const canUseCourierApp = session.user.roles.some((role) => {
    const r = role.trim().toUpperCase();
    return (
      COURIER_APP_ALLOWED_ROLES.has(r) ||
      r.includes('OPS') ||
      r.includes('COURIER') ||
      r.includes('HUB') ||
      r.includes('ADMIN') ||
      r.includes('SHIPPER')
    );
  });

  if (!canUseCourierApp) {
    throw new Error(
      'Tài khoản không thuộc nhóm quyền COURIER hoặc OPS. Vui lòng đăng nhập đúng ứng dụng.',
    );
  }
}

export const useAuthStore = create<AuthStoreState>((set, get) => ({
  status: 'booting',
  session: null,
  isLoading: false,
  errorMessage: null,
  clearError: () => {
    set({ errorMessage: null });
  },
  restoreSession: async () => {
    set({ status: 'booting', errorMessage: null });

    try {
      const storedSession = await loadStoredAuthSession();
      if (!storedSession) {
        useAppStore.getState().setGuest();
        set({ status: 'guest', session: null });
        return;
      }

      // 1. Build check: If app was rebuilt or build ID mismatch, require fresh login
      if (
        !storedSession.buildId ||
        (appEnv.buildId && storedSession.buildId !== appEnv.buildId)
      ) {
        console.warn('[auth] App build updated or re-bundled. Requiring fresh login.');
        await clearAuthSession();
        useAppStore.getState().setGuest();
        set({
          status: 'guest',
          session: null,
          errorMessage: 'Ứng dụng đã được cập nhật phiên bản mới. Vui lòng đăng nhập lại.',
        });
        return;
      }

      // 2. Day check: Shift session expires when the day ends (same-day retention)
      const today = getTodayDateString();
      if (!storedSession.sessionDate || storedSession.sessionDate !== today) {
        console.warn('[auth] Session has expired for the day. Requiring fresh login.');
        await clearAuthSession();
        useAppStore.getState().setGuest();
        set({
          status: 'guest',
          session: null,
          errorMessage: 'Phiên làm việc trong ngày đã kết thúc. Vui lòng đăng nhập lại ca mới.',
        });
        return;
      }

      assertCourierSession(storedSession);

      // 3. Token check: If access token is expiring, refresh it
      let activeSession = storedSession;
      if (isExpiringAt(storedSession.tokens.accessTokenExpiresAt, ACCESS_TOKEN_REFRESH_SKEW_MS)) {
        if (isExpiringAt(storedSession.tokens.refreshTokenExpiresAt)) {
          console.warn('[auth] Refresh token expired. Requiring login.');
          await clearAuthSession();
          useAppStore.getState().setGuest();
          set({
            status: 'guest',
            session: null,
            errorMessage: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
          });
          return;
        }

        try {
          const refreshed = await authApi.refresh({
            refreshToken: storedSession.tokens.refreshToken,
          });
          assertCourierSession(refreshed);
          activeSession = {
            ...refreshed,
            sessionDate: today,
            loggedInAt: storedSession.loggedInAt ?? new Date().toISOString(),
            buildId: appEnv.buildId,
          };
        } catch (refreshErr) {
          if (shouldQueueOffline(refreshErr)) {
            console.warn('[auth] Offline during restoreSession refresh; keeping stored session for offline queue.');
            activeSession = storedSession;
          } else {
            console.warn('[auth] Token refresh failed on restore:', refreshErr);
            await clearAuthSession();
            useAppStore.getState().setGuest();
            set({
              status: 'guest',
              session: null,
              errorMessage: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.',
            });
            return;
          }
        }
      }

      const sessionWithPermissions =
        await withEffectiveMobilePermissions(activeSession);
      await persistAuthSession(sessionWithPermissions);
      useAppStore.getState().setSession(sessionWithPermissions);
      set({
        status: 'authenticated',
        session: sessionWithPermissions,
      });
    } catch (error) {
      console.warn('[auth] Session restoration error:', error);
      await clearAuthSession();
      useAppStore.getState().setGuest();
      set({
        status: 'guest',
        session: null,
        errorMessage: toErrorMessage(error, 'Khôi phục phiên đăng nhập thất bại. Vui lòng đăng nhập lại.'),
      });
    }
  },
  refreshMobilePermissions: async (force = false) => {
    const currentSession = get().session;

    if (!currentSession) {
      return;
    }

    const sessionWithPermissions =
      await withEffectiveMobilePermissions(currentSession, force);

    if (sessionWithPermissions !== currentSession) {
      await persistAuthSession(sessionWithPermissions);
      useAppStore.getState().setSession(sessionWithPermissions);
      set({
        status: 'authenticated',
        session: sessionWithPermissions,
      });
    }
  },
  getValidAccessToken: async () => {
    const currentSession = get().session;

    if (!currentSession) {
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }

    if (
      !isExpiringAt(
        currentSession.tokens.accessTokenExpiresAt,
        ACCESS_TOKEN_REFRESH_SKEW_MS,
      )
    ) {
      return currentSession.tokens.accessToken;
    }

    if (isExpiringAt(currentSession.tokens.refreshTokenExpiresAt)) {
      await clearAuthSession();
      queryClient.clear();
      useAppStore.getState().clearSession();
      set({
        status: 'guest',
        session: null,
      });
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }

    try {
      refreshSessionPromise ??= authApi
        .refresh({ refreshToken: currentSession.tokens.refreshToken })
        .then((refreshedSession) => {
          assertCourierSession(refreshedSession);
          return refreshedSession;
        })
        .then(withEffectiveMobilePermissions)
        .finally(() => {
          refreshSessionPromise = null;
        });

      const refreshedSession = await refreshSessionPromise;
      await persistAuthSession(refreshedSession);
      useAppStore.getState().setSession(refreshedSession);
      set({
        status: 'authenticated',
        session: refreshedSession,
      });

      return refreshedSession.tokens.accessToken;
    } catch (error) {
      if (shouldQueueOffline(error)) {
        // Keep session intact while offline so queued actions can be recorded and synced later.
        return currentSession.tokens.accessToken;
      }

      await clearAuthSession();
      queryClient.clear();
      useAppStore.getState().clearSession();
      set({
        status: 'guest',
        session: null,
        errorMessage: toErrorMessage(
          error,
          'Làm mới phiên đăng nhập thất bại. Vui lòng đăng nhập lại.',
        ),
      });
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
    }
  },
  login: async (credentials) => {
    set({
      isLoading: true,
      errorMessage: null,
    });

    try {
      const loginResult = await withEffectiveMobilePermissions(
        await authApi.login(credentials),
      );
      const sessionForToday: LoginResultDto = {
        ...loginResult,
        sessionDate: getTodayDateString(),
        loggedInAt: new Date().toISOString(),
        buildId: appEnv.buildId,
      };
      await persistAuthSession(sessionForToday);
      useAppStore.getState().setSession(sessionForToday);
      set({
        status: 'authenticated',
        session: sessionForToday,
      });
    } catch (error) {
      set({
        errorMessage: toErrorMessage(error, 'Đăng nhập thất bại.'),
      });
      throw error;
    } finally {
      set({ isLoading: false });
    }
  },
  logout: async () => {
    const currentSession = get().session;
    set({
      isLoading: true,
      errorMessage: null,
    });

    try {
      if (currentSession) {
        await authApi.logout(currentSession.tokens.accessToken, {
          accessToken: currentSession.tokens.accessToken,
          refreshToken: currentSession.tokens.refreshToken,
        });
      }
    } catch (error) {
      set({
        errorMessage: toErrorMessage(error, 'Gửi yêu cầu đăng xuất thất bại.'),
      });
    } finally {
      await clearAuthSession();
      queryClient.clear();
      useAppStore.getState().clearSession();
      // TODO(auth): add refresh token rotation + silent refresh flow when contract is finalized.
      set({
        status: 'guest',
        session: null,
        isLoading: false,
      });
    }
  },
  checkDayExpiry: async () => {
    const currentSession = get().session;
    if (!currentSession) {
      return false;
    }

    const today = getTodayDateString();
    if (currentSession.sessionDate && currentSession.sessionDate !== today) {
      console.warn('[auth] Session expired for the day. Auto logging out.');
      await get().logout();
      useAppStore.getState().setGlobalError(
        'Phiên làm việc trong ngày đã kết thúc. Vui lòng đăng nhập lại ca mới.',
      );
      return true;
    }
    return false;
  },
}));
