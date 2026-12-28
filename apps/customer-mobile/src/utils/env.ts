import { NativeModules, Platform } from 'react-native';
import Constants from 'expo-constants';

const DEFAULT_VPS_GATEWAY_PORT = 13000;
const DEFAULT_LOCAL_GATEWAY_PORT = 3000;
const DEFAULT_PUBLIC_GATEWAY_BASE_URL = 'https://customer.nexus-ex.site';
const DEFAULT_TIMEOUT_MS = 15000;
const LOCALHOST_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0']);
const HOST_HINT_KEYS = new Set([
  'scriptURL',
  'bundleUrl',
  'hostUri',
  'debuggerHost',
  'linkingUri',
  'experienceUrl',
]);
const MAX_HOST_HINT_SCAN_DEPTH = 4;

function appendUnique(target: string[], value: string): void {
  if (!target.includes(value)) {
    target.push(value);
  }
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function isValidHost(host: string): boolean {
  if (!host || host.length > 255) return false;
  const lower = host.toLowerCase();
  if (LOCALHOST_HOSTS.has(lower)) return true;

  // Reject Android package IDs, permission strings, and file/bundle identifiers
  if (
    lower.startsWith('com.') ||
    lower.startsWith('org.') ||
    lower.startsWith('net.') ||
    lower.startsWith('io.') ||
    lower.startsWith('android.') ||
    lower.startsWith('expo.') ||
    lower.includes('.permission.')
  ) {
    return false;
  }

  // IPv4 validation: each octet 0-255, reject version-like 0.x.x.x or 1.0.0.x
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return false;
    if (octets[0] === 0 || (octets[0] === 1 && octets[1] === 0 && octets[2] === 0)) {
      return false;
    }
    return true;
  }

  // Domain validation: require a plausible TLD (2-10 letters)
  if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,10}$/i.test(host)) {
    return true;
  }
  return false;
}

function resolveHostFromRuntimeValue(rawValue: string): string | null {
  const trimmedValue = rawValue.trim();
  if (!trimmedValue) return null;

  const normalizedInput = /^[a-z][a-z0-9+\-.]*:\/\//i.test(trimmedValue)
    ? trimmedValue
    : `http://${trimmedValue}`;

  try {
    const parsedUrl = new URL(normalizedInput);
    const host = parsedUrl.hostname || null;
    return host && isValidHost(host) ? host : null;
  } catch {
    const hostMatch = trimmedValue.match(/^([^/:?#]+)(?::\d+)?(?:[/?#]|$)/);
    const host = hostMatch?.[1] ?? null;
    return host && isValidHost(host) ? host : null;
  }
}

function appendHostHint(target: string[], rawValue: string): void {
  const host = resolveHostFromRuntimeValue(rawValue);
  if (host) {
    appendUnique(target, host);
  }
}

function scanHostHintsFromUnknown(
  value: unknown,
  target: string[],
  visited: Set<unknown>,
  depth: number,
): void {
  if (depth > MAX_HOST_HINT_SCAN_DEPTH || value === null || value === undefined) {
    return;
  }

  if (typeof value === 'string') {
    const trimmedValue = value.trim();
    if (trimmedValue.startsWith('{') && trimmedValue.endsWith('}')) {
      try {
        const parsedJson = JSON.parse(trimmedValue) as unknown;
        scanHostHintsFromUnknown(parsedJson, target, visited, depth + 1);
      } catch {
        // Ignore malformed JSON
      }
    }
    return;
  }

  if (typeof value !== 'object') return;
  if (visited.has(value)) return;
  visited.add(value);

  if (Array.isArray(value)) {
    for (const child of value) {
      scanHostHintsFromUnknown(child, target, visited, depth + 1);
    }
    return;
  }

  const record = value as Record<string, unknown>;
  for (const [key, child] of Object.entries(record)) {
    if (HOST_HINT_KEYS.has(key) && typeof child === 'string') {
      appendHostHint(target, child);
    }
    scanHostHintsFromUnknown(child, target, visited, depth + 1);
  }
}

function collectRuntimeHosts(): string[] {
  const runtimeHosts: string[] = [];

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.location?.hostname) {
      if (isValidHost(window.location.hostname)) {
        appendUnique(runtimeHosts, window.location.hostname);
      }
    }
    appendUnique(runtimeHosts, 'localhost');
    appendUnique(runtimeHosts, '127.0.0.1');
    return runtimeHosts;
  }

  // Extract from Expo Constants (Expo Go host IP)
  const hostUri = Constants.expoConfig?.hostUri || (Constants.manifest as any)?.debuggerHost || (Constants.manifest2 as any)?.extra?.expoGo?.developer?.tool;
  if (hostUri) {
    appendHostHint(runtimeHosts, hostUri);
  }

  const sourceCodeModule = NativeModules.SourceCode as { scriptURL?: string } | undefined;
  if (sourceCodeModule?.scriptURL) {
    appendHostHint(runtimeHosts, sourceCodeModule.scriptURL);
  }

  const nativeModulesRecord = NativeModules as Record<string, unknown>;
  const expoConstantsModule = nativeModulesRecord.ExpoConstants ?? nativeModulesRecord.ExponentConstants;
  if (expoConstantsModule) {
    scanHostHintsFromUnknown(expoConstantsModule, runtimeHosts, new Set<unknown>(), 0);
  }

  return runtimeHosts;
}

function appendBrowserRuntimeCandidates(target: string[]): void {
  if (typeof window === 'undefined' || !window.location) {
    return;
  }

  const hostname = window.location.hostname;
  const port = window.location.port;

  // On deployed domains (customer.nexus-ex.site, ops.nexus-ex.site) or static web proxy (port 5176),
  // prefer same-origin ('') first — identical to guest-web — so API calls avoid cross-origin CORS issues.
  if (hostname === 'customer.nexus-ex.site' || hostname === 'ops.nexus-ex.site') {
    appendUnique(target, '');
    appendUnique(target, window.location.origin);
    appendUnique(target, 'https://customer.nexus-ex.site');
    appendUnique(target, 'https://ops.nexus-ex.site');
    return;
  }

  const isExpoMetroDevPort = port === '8081' || port === '8082' || port === '19006';

  if (!LOCALHOST_HOSTS.has(hostname)) {
    if (!isExpoMetroDevPort) {
      appendUnique(target, '');
      appendUnique(target, window.location.origin);
    }
    appendUnique(target, `http://${hostname}:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(target, `http://${hostname}:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    if (port === '5176') {
      appendUnique(target, `http://${hostname}:13000`);
    }
  } else {
    if (!isExpoMetroDevPort) {
      appendUnique(target, '');
      appendUnique(target, window.location.origin);
    }
    appendUnique(target, `http://localhost:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    appendUnique(target, `http://127.0.0.1:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    appendUnique(target, `http://127.0.0.1:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(target, `http://localhost:${DEFAULT_VPS_GATEWAY_PORT}`);
  }
}

function appendGatewayCandidatesFromHost(target: string[], host: string): void {
  if (!LOCALHOST_HOSTS.has(host)) {
    appendUnique(target, `http://${host}:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(target, `http://${host}:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    return;
  }

  if (Platform.OS === 'android') {
    appendUnique(target, `http://10.0.2.2:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(target, `http://10.0.2.2:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    appendUnique(target, `http://10.0.3.2:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(target, `http://10.0.3.2:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    appendUnique(target, `http://127.0.0.1:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(target, `http://127.0.0.1:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    appendUnique(target, `http://localhost:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(target, `http://localhost:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    return;
  }

  appendUnique(target, `http://127.0.0.1:${DEFAULT_VPS_GATEWAY_PORT}`);
  appendUnique(target, `http://127.0.0.1:${DEFAULT_LOCAL_GATEWAY_PORT}`);
  appendUnique(target, `http://localhost:${DEFAULT_VPS_GATEWAY_PORT}`);
  appendUnique(target, `http://localhost:${DEFAULT_LOCAL_GATEWAY_PORT}`);
}

function appendConfiguredFallbackBaseUrls(target: string[]): void {
  const rawFallbackBaseUrls =
    process.env.EXPO_PUBLIC_GATEWAY_FALLBACK_BASE_URLS ??
    process.env.GATEWAY_FALLBACK_BASE_URLS;

  if (!rawFallbackBaseUrls) {
    return;
  }

  const configuredFallbackBaseUrls = rawFallbackBaseUrls.split(',');
  for (const configuredFallbackBaseUrl of configuredFallbackBaseUrls) {
    const normalizedBaseUrl = normalizeBaseUrl(configuredFallbackBaseUrl);
    if (normalizedBaseUrl.length > 0) {
      appendUnique(target, normalizedBaseUrl);
    }
  }
}

function isLocalOrLoopbackUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return LOCALHOST_HOSTS.has(host) || host === '10.0.2.2' || host === '10.0.3.2';
  } catch {
    return false;
  }
}

function resolveGatewayBaseUrls(): string[] {
  const gatewayBaseUrls: string[] = [];
  const configuredBaseUrl = process.env.EXPO_PUBLIC_GATEWAY_BASE_URL ?? process.env.GATEWAY_BASE_URL;
  const isDevRuntime = typeof __DEV__ !== 'undefined' && __DEV__;
  const hasPublicConfiguredBase = Boolean(
    configuredBaseUrl &&
      configuredBaseUrl.trim().length > 0 &&
      !isLocalOrLoopbackUrl(normalizeBaseUrl(configuredBaseUrl)),
  );

  // On web, prioritize browser runtime same-origin candidates BEFORE configured remote URLs
  // so https://customer.nexus-ex.site and http://localhost:5176 always call same-origin first (matching guest-web).
  if (Platform.OS === 'web') {
    appendBrowserRuntimeCandidates(gatewayBaseUrls);
    if (configuredBaseUrl && configuredBaseUrl.trim().length > 0) {
      appendUnique(gatewayBaseUrls, normalizeBaseUrl(configuredBaseUrl));
    }
  } else {
    if (configuredBaseUrl && configuredBaseUrl.trim().length > 0) {
      appendUnique(gatewayBaseUrls, normalizeBaseUrl(configuredBaseUrl));
    }
    appendConfiguredFallbackBaseUrls(gatewayBaseUrls);
    appendBrowserRuntimeCandidates(gatewayBaseUrls);
  }

  // Prefer primary HTTPS production domains deployed from this server via Cloudflare Tunnel
  appendUnique(gatewayBaseUrls, DEFAULT_PUBLIC_GATEWAY_BASE_URL);
  appendUnique(gatewayBaseUrls, 'https://ops.nexus-ex.site');
  appendUnique(gatewayBaseUrls, 'https://tracking.nexus-ex.site');

  // In native preview/production APK builds configured with a public gateway URL, never append
  // emulator/localhost, legacy dead VPS IPs, or Expo constant hints so failover stays crisp (matching courier-mobile).
  if (Platform.OS !== 'web' && !isDevRuntime && hasPublicConfiguredBase) {
    const filteredPublicUrls = gatewayBaseUrls.filter((u) => !isLocalOrLoopbackUrl(u));
    return filteredPublicUrls.length > 0 ? filteredPublicUrls : gatewayBaseUrls;
  }

  const runtimeHosts = collectRuntimeHosts();
  const nonLoopbackRuntimeHosts = runtimeHosts.filter((host) => !LOCALHOST_HOSTS.has(host));
  const loopbackRuntimeHosts = runtimeHosts.filter((host) => LOCALHOST_HOSTS.has(host));

  for (const host of nonLoopbackRuntimeHosts) {
    appendGatewayCandidatesFromHost(gatewayBaseUrls, host);
  }

  for (const host of loopbackRuntimeHosts) {
    appendGatewayCandidatesFromHost(gatewayBaseUrls, host);
  }

  appendConfiguredFallbackBaseUrls(gatewayBaseUrls);

  if (Platform.OS === 'android') {
    appendUnique(gatewayBaseUrls, `http://10.0.2.2:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://10.0.2.2:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://10.0.3.2:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://10.0.3.2:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://127.0.0.1:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://127.0.0.1:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://localhost:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://localhost:${DEFAULT_LOCAL_GATEWAY_PORT}`);
  } else {
    appendUnique(gatewayBaseUrls, `http://127.0.0.1:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://127.0.0.1:${DEFAULT_LOCAL_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://localhost:${DEFAULT_VPS_GATEWAY_PORT}`);
    appendUnique(gatewayBaseUrls, `http://localhost:${DEFAULT_LOCAL_GATEWAY_PORT}`);
  }

  return gatewayBaseUrls;
}

const resolvedGatewayBaseUrls = resolveGatewayBaseUrls();

export const appEnv = {
  gatewayBaseUrl: resolvedGatewayBaseUrls[0] ?? DEFAULT_PUBLIC_GATEWAY_BASE_URL,
  gatewayFallbackBaseUrls: resolvedGatewayBaseUrls.slice(1),
  requestTimeoutMs: Number(
    process.env.EXPO_PUBLIC_REQUEST_TIMEOUT_MS ??
    process.env.REQUEST_TIMEOUT_MS ??
    DEFAULT_TIMEOUT_MS,
  ),
} as const;
