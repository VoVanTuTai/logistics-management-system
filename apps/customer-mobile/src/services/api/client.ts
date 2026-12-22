import AsyncStorage from '@react-native-async-storage/async-storage';
import { authStore } from '../../store/authStore';
import { appEnv } from '../../utils/env';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  method?: HttpMethod;
  accessToken?: string | null;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export class ApiClientError extends Error {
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

const STORAGE_ACTIVE_GATEWAY = 'CUSTOMER_ACTIVE_GATEWAY_URL';

export class CustomerApiClient {
  private readonly gatewayCandidates: string[];
  private activeBaseUrl: string | null = null;
  private storageLoaded = false;

  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    fallbackBaseUrls: string[] = [],
  ) {
    this.gatewayCandidates = [baseUrl, ...fallbackBaseUrls]
      .map((c) => (typeof c === 'string' ? c.trim() : ''))
      .filter((candidate, index, array) => {
        if (candidate.length === 0 && typeof window === 'undefined') {
          return false;
        }
        return array.indexOf(candidate) === index;
      });
    if (this.gatewayCandidates.length > 0) {
      this.activeBaseUrl = this.gatewayCandidates[0];
    }
    // Eagerly restore previously confirmed working gateway from persistent storage
    this.initSavedActiveGateway();
  }

  private async initSavedActiveGateway(): Promise<void> {
    try {
      const saved = await AsyncStorage.getItem(STORAGE_ACTIVE_GATEWAY);
      // Note: '' (empty string) is a valid same-origin candidate on web, so check !== null explicitly.
      if (saved !== null && this.gatewayCandidates.includes(saved)) {
        this.activeBaseUrl = saved;
      }
    } catch {
      // Ignore storage errors
    } finally {
      this.storageLoaded = true;
    }
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    if (!this.storageLoaded) {
      await this.initSavedActiveGateway();
    }

    let lastNetworkError: unknown = null;

    const candidates =
      this.activeBaseUrl !== null
        ? [this.activeBaseUrl, ...this.gatewayCandidates.filter((c) => c !== this.activeBaseUrl)]
        : this.gatewayCandidates;

    const requestedTimeout = options.timeoutMs ?? (this.timeoutMs || 8000);

    for (let i = 0; i < candidates.length; i++) {
      if (options.signal?.aborted) {
        break;
      }

      const candidateBaseUrl = candidates[i];
      const isCandidateActive = candidateBaseUrl === this.activeBaseUrl;
      const isLastCandidate = i === candidates.length - 1;

      // Use requestedTimeout for active/last candidate (or same-origin ''), and bounded probe timeout for untested fallbacks.
      const probeTimeout =
        isCandidateActive || isLastCandidate || candidateBaseUrl === ''
          ? requestedTimeout
          : options.timeoutMs
            ? Math.min(options.timeoutMs, 10000)
            : 2500;

      try {
        const result = await this.requestWithCandidateBaseUrl<T>(
          candidateBaseUrl,
          path,
          options,
          probeTimeout,
        );

        if (this.activeBaseUrl !== candidateBaseUrl) {
          this.activeBaseUrl = candidateBaseUrl;
          AsyncStorage.setItem(STORAGE_ACTIVE_GATEWAY, candidateBaseUrl).catch(() => {});
        }

        return result;
      } catch (error) {
        if (options.signal?.aborted) {
          throw error;
        }
        if (error instanceof ApiClientError && !error.isNetworkError) {
          // A misrouted Vite host or static SPA index.html is an unavailable gateway, not an authorization denial.
          // Retry only these known proxy errors; real API 4xx responses remain terminal.
          const hostBlocked =
            error.status === 403 &&
            typeof error.details === 'string' &&
            error.details.includes('Blocked request.') &&
            error.details.includes('server.allowedHosts');
          if (!hostBlocked) throw error;
        }
        lastNetworkError = error;
      }
    }

    const fallbackMessage =
      lastNetworkError instanceof Error ? lastNetworkError.message : 'Network request failed.';
    const candidateLabels = this.gatewayCandidates.map((c) => c || 'same-origin').join(', ');

    throw new ApiClientError({
      message: `${fallbackMessage} (gateway candidates: ${candidateLabels})`,
      isNetworkError: true,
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

    const trimmedBase = candidateBaseUrl.trim().replace(/\/+$/, '');
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = trimmedBase ? `${trimmedBase}${normalizedPath}` : normalizedPath;

    try {
      const response = await fetch(url, {
        method: options.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}),
          ...(options.headers ?? {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal ?? controller.signal,
      });

      const text = await response.text();
      const contentType = response.headers.get('content-type') || '';
      const payload = text ? safeParseJson(text) : null;

      // Guard against misrouted SPA static hosts returning index.html (HTTP 200 text/html) for API routes
      if (
        response.ok &&
        contentType.toLowerCase().includes('text/html') &&
        typeof payload === 'string' &&
        /^\s*<!doctype\s+html|^\s*<html/i.test(payload)
      ) {
        throw new ApiClientError({
          message: `Gateway returned HTML instead of JSON for ${normalizedPath}`,
          status: null,
          isNetworkError: true,
        });
      }

      if (!response.ok) {
        const errorMessage = extractErrorMessage(payload, response.status);
        if (
          response.status === 401 &&
          options.accessToken &&
          !normalizedPath.includes('/auth/login')
        ) {
          const activeToken = authStore.getAccessToken();
          if (activeToken && activeToken === options.accessToken) {
            authStore.logout(errorMessage);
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

  return `Yêu cầu máy chủ thất bại với mã ${status}.`;
}

function extractNetworkErrorMessage(error: unknown, candidateBaseUrl: string): string {
  const baseMessage = error instanceof Error && error.message ? error.message : 'Network request failed.';
  const gatewayLabel = candidateBaseUrl || 'same-origin';
  return `${baseMessage} (gateway: ${gatewayLabel})`;
}

export const customerApiClient = new CustomerApiClient(
  appEnv.gatewayBaseUrl,
  appEnv.requestTimeoutMs,
  appEnv.gatewayFallbackBaseUrls,
);
