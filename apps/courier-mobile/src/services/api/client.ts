import type { ApiProblem } from '../../types/api';
import { clearAuthSession } from '../../features/auth/auth.session';
import { useAppStore } from '../../store/appStore';
import { appEnv } from '../../utils/env';

export type HttpMethod = 'GET' | 'POST' | 'PATCH';

export interface RequestOptions {
  method?: HttpMethod;
  accessToken?: string | null;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export class ApiClientError extends Error implements ApiProblem {
  status: number | null;
  isNetworkError: boolean;
  details?: unknown;

  constructor(params: {
    message: string;
    status?: number | null;
    isNetworkError?: boolean;
    details?: unknown;
  }) {
    super(params.message);
    this.name = 'ApiClientError';
    this.status = params.status ?? null;
    this.isNetworkError = params.isNetworkError ?? false;
    this.details = params.details;
  }
}

export class CourierApiClient {
  private readonly gatewayCandidates: string[];
  private activeBaseUrl: string | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    fallbackBaseUrls: string[] = [],
  ) {
    this.gatewayCandidates = [baseUrl, ...fallbackBaseUrls].filter(
      (candidateBaseUrl, index, array) =>
        candidateBaseUrl.length > 0 && array.indexOf(candidateBaseUrl) === index,
    );
    if (this.gatewayCandidates.length > 0) {
      this.activeBaseUrl = this.gatewayCandidates[0];
    }
  }

  async request<T>(
    path: string,
    options: RequestOptions = {},
  ): Promise<T> {
    if (useAppStore.getState().isOffline) {
      throw new ApiClientError({
        message: 'Thiết bị đang ngoại tuyến (không có kết nối mạng).',
        status: null,
        isNetworkError: true,
      });
    }

    let lastNetworkError: unknown = null;
    let lastHttpError: ApiClientError | null = null;

    // Prioritize active working candidate first
    const candidates = this.activeBaseUrl
      ? [this.activeBaseUrl, ...this.gatewayCandidates.filter((c) => c !== this.activeBaseUrl)]
      : this.gatewayCandidates;

    for (let i = 0; i < candidates.length; i++) {
      const candidateBaseUrl = candidates[i];
      const isCandidateActive = candidateBaseUrl === this.activeBaseUrl;
      const probeTimeout = isCandidateActive
        ? Math.min(this.timeoutMs || 8000, 8000)
        : 2500;

      try {
        const result = await this.requestWithCandidateBaseUrl<T>(
          candidateBaseUrl,
          path,
          options,
          probeTimeout,
        );
        // Cache working candidate for instant subsequent requests (< 50ms)
        this.activeBaseUrl = candidateBaseUrl;
        return result;
      } catch (error) {
        if (error instanceof ApiClientError && !error.isNetworkError) {
          // A misrouted Vite host is an unavailable gateway, not an authorization denial.
          // Retry only this known proxy error; real API 403 responses remain terminal.
          const hostBlocked = error.status === 403 && typeof error.details === 'string' &&
            error.details.includes('Blocked request.') && error.details.includes('server.allowedHosts');
          if (!hostBlocked) throw error;
        }

        lastNetworkError = error;

        // If OS already reports offline mid-loop, stop probing other candidates immediately.
        if (useAppStore.getState().isOffline) {
          break;
        }
      }
    }

    if (lastHttpError) {
      throw lastHttpError;
    }

    const debugDetail =
      lastNetworkError instanceof Error
        ? lastNetworkError.message
        : 'Network request failed.';
    console.warn('[courierApiClient] All gateway candidates unreachable:', debugDetail);

    throw new ApiClientError({
      message: 'Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối mạng (Wi-Fi/4G).',
      status: null,
      isNetworkError: true,
      details: debugDetail,
    });
  }

  private async requestWithCandidateBaseUrl<T>(
    candidateBaseUrl: string,
    path: string,
    options: RequestOptions,
    customTimeout?: number,
  ): Promise<T> {
    const controller = new AbortController();
    const effectiveTimeout = customTimeout ?? (this.timeoutMs || 8000);
    const timeoutId = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
      const response = await fetch(`${candidateBaseUrl}${path}`, {
        method: options.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(options.accessToken
            ? { Authorization: `Bearer ${options.accessToken}` }
            : {}),
          ...(options.headers ?? {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal ?? controller.signal,
      });

      const text = await response.text();
      const payload = text ? safeParseJson(text) : null;

      if (!response.ok) {
        const errorMessage = extractErrorMessage(payload, response.status);
        if (
          response.status === 401 &&
          options.accessToken &&
          !path.includes('/auth/login')
        ) {
          const currentToken = useAppStore.getState().session?.tokens.accessToken;
          if (currentToken && currentToken === options.accessToken) {
            void clearAuthSession();
            useAppStore.getState().setGlobalError(errorMessage);
          }
        }
        throw new ApiClientError({
          message: errorMessage,
          status: response.status,
          details: payload,
        });
      }

      return payload as T;
    } catch (error) {
      if (error instanceof ApiClientError) {
        throw error;
      }

      throw new ApiClientError({
        message: extractNetworkErrorMessage(error, candidateBaseUrl),
        status: null,
        isNetworkError: true,
      });
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

function safeParseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function extractErrorMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;

    if (typeof record.message === 'string' && record.message.trim().length > 0) {
      return record.message;
    }

    if (
      Array.isArray(record.message) &&
      record.message.length > 0 &&
      typeof record.message[0] === 'string'
    ) {
      return record.message.join(', ');
    }

    if (typeof record.error === 'string' && record.error.trim().length > 0) {
      return record.error;
    }
  }

  return `Gateway request failed with status ${status}.`;
}

function extractNetworkErrorMessage(
  error: unknown,
  candidateBaseUrl: string,
): string {
  const baseMessage =
    error instanceof Error && error.message ? error.message : 'Network request failed.';

  return `${baseMessage} (gateway: ${candidateBaseUrl})`;
}

export function shouldQueueOffline(error: unknown): boolean {
  if (!(error instanceof ApiClientError)) {
    return false;
  }

  return error.isNetworkError || error.status === null;
}

export const courierApiClient = new CourierApiClient(
  appEnv.gatewayBaseUrl,
  appEnv.requestTimeoutMs,
  appEnv.gatewayFallbackBaseUrls,
);
