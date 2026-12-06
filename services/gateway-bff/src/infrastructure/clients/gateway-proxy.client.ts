import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import type { Request, Response as ExpressResponse } from 'express';

import { ApiGroup, ServiceRegistryClient } from './service-registry.client';

type RequestWithRawBody = Request & { rawBody?: Buffer };
type AuthRoleGroup = 'OPS' | 'SHIPPER' | 'MERCHANT' | 'COURIER_APP' | 'CUSTOMER_APP';

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'content-length',
  'expect',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

@Injectable()
export class GatewayProxyClient {
  private readonly logger = new Logger(GatewayProxyClient.name);

  constructor(private readonly serviceRegistryClient: ServiceRegistryClient) {}

  rejectMissingService(group: ApiGroup, response: ExpressResponse): void {
    response.status(400).json({
      message: `Target service is required for /${group} routes.`,
    });
  }

  async forward(
    group: ApiGroup,
    wildcardPath: string,
    request: Request,
    response: ExpressResponse,
    transform?: (payload: unknown) => Promise<unknown>,
  ): Promise<void> {
    const [serviceName, ...targetPathSegments] = wildcardPath
      .split('/')
      .filter(Boolean);

    if (!serviceName) {
      this.rejectMissingService(group, response);
      return;
    }

    const targetBaseUrl = this.serviceRegistryClient.resolveServiceUrl(serviceName);
    const targetUrl = this.buildTargetUrl(targetBaseUrl, targetPathSegments, request);

    try {
      const upstreamResponse = await fetch(targetUrl, {
        method: request.method,
        headers: this.buildHeaders(request),
        body: this.buildRequestBody(request, group, serviceName, targetPathSegments),
        redirect: 'manual',
      });

      response.status(upstreamResponse.status);

      upstreamResponse.headers.forEach((value, key) => {
        const normalizedKey = key.toLowerCase();
        if (HOP_BY_HOP_HEADERS.has(normalizedKey)) {
          return;
        }

        response.setHeader(key, value);
      });

      let responseBody = Buffer.from(await upstreamResponse.arrayBuffer());
      if (transform && upstreamResponse.ok && upstreamResponse.headers.get('content-type')?.includes('application/json')) {
        const payload: unknown = JSON.parse(responseBody.toString('utf8'));
        responseBody = Buffer.from(JSON.stringify(await transform(payload)));
        // The personalized body no longer matches upstream cache validators or encoding.
        for (const header of ['etag', 'content-encoding', 'content-md5', 'last-modified']) {
          response.removeHeader(header);
        }
        response.setHeader('Cache-Control', 'private, no-store');
      }
      response.send(responseBody);
    } catch (error) {
      const upstreamMessage =
        error instanceof Error ? error.message : 'Unable to reach upstream service.';

      this.logger.error(
        `Proxy request failed for service "${serviceName}" -> ${targetUrl}: ${upstreamMessage}`,
      );

      throw new BadGatewayException(
        `Upstream "${serviceName}" unavailable at ${targetUrl}. ${upstreamMessage}`,
      );
    }
  }

  private buildTargetUrl(
    targetBaseUrl: string,
    targetPathSegments: string[],
    request: Request,
  ): string {
    const normalizedBaseUrl = targetBaseUrl.endsWith('/')
      ? targetBaseUrl
      : `${targetBaseUrl}/`;
    const targetPath = targetPathSegments.join('/');
    const url = new URL(targetPath, normalizedBaseUrl);
    const rawQuery = request.originalUrl.split('?')[1];

    if (rawQuery) {
      url.search = `?${rawQuery}`;
    }

    return url.toString();
  }

  private buildHeaders(request: Request): Headers {
    const headers = new Headers();

    for (const [key, value] of Object.entries(request.headers)) {
      const normalizedKey = key.toLowerCase();

      if (
        value === undefined ||
        HOP_BY_HOP_HEADERS.has(normalizedKey)
      ) {
        continue;
      }

      if (Array.isArray(value)) {
        for (const item of value) {
          headers.append(key, item);
        }

        continue;
      }

      headers.set(key, value);
    }

    headers.set('x-forwarded-for', request.ip ?? '');
    headers.set('x-forwarded-host', request.hostname ?? '');
    headers.set('x-forwarded-proto', request.protocol ?? '');
    headers.set('x-gateway-group', request.baseUrl.replace(/^\//, ''));

    return headers;
  }

  private buildRequestBody(
    request: RequestWithRawBody,
    group: ApiGroup,
    serviceName: string,
    targetPathSegments: string[],
  ): BodyInit | undefined {
    if (request.method === 'GET' || request.method === 'HEAD') {
      return undefined;
    }

    const roleScopedAuthBody = this.buildRoleScopedAuthBody(
      request,
      group,
      serviceName,
      targetPathSegments,
    );

    if (roleScopedAuthBody) {
      return roleScopedAuthBody;
    }

    if (Buffer.isBuffer(request.rawBody)) {
      return new Uint8Array(request.rawBody);
    }

    if (request.body === undefined || request.body === null) {
      return undefined;
    }

    if (typeof request.body === 'string') {
      return request.body;
    }

    if (Buffer.isBuffer(request.body)) {
      return new Uint8Array(request.body);
    }

    return JSON.stringify(request.body);
  }

  private buildRoleScopedAuthBody(
    request: RequestWithRawBody,
    group: ApiGroup,
    serviceName: string,
    targetPathSegments: string[],
  ): string | null {
    const roleGroup = resolveAuthRoleGroup(group);
    if (!roleGroup || serviceName !== 'auth') {
      return null;
    }

    const targetPath = targetPathSegments.join('/');
    if (targetPath !== 'auth/login' && targetPath !== 'auth/refresh') {
      return null;
    }

    const parsedBody = parseRequestJsonBody(request);
    if (!parsedBody) {
      return null;
    }

    return JSON.stringify({
      ...parsedBody,
      roleGroup,
    });
  }
}

function resolveAuthRoleGroup(group: ApiGroup): AuthRoleGroup | null {
  if (group === 'ops') {
    return 'OPS';
  }

  if (group === 'courier') {
    return 'COURIER_APP';
  }

  if (group === 'merchant') {
    return 'MERCHANT';
  }

  if (group === 'customer') {
    return 'CUSTOMER_APP';
  }

  return null;
}

function parseRequestJsonBody(
  request: RequestWithRawBody,
): Record<string, unknown> | null {
  if (
    request.body &&
    typeof request.body === 'object' &&
    !Array.isArray(request.body) &&
    !Buffer.isBuffer(request.body)
  ) {
    return request.body as Record<string, unknown>;
  }

  if (typeof request.body === 'string') {
    return parseJsonObject(request.body);
  }

  if (Buffer.isBuffer(request.rawBody)) {
    return parseJsonObject(request.rawBody.toString('utf8'));
  }

  if (Buffer.isBuffer(request.body)) {
    return parseJsonObject(request.body.toString('utf8'));
  }

  return null;
}

function parseJsonObject(rawValue: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(rawValue) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}
