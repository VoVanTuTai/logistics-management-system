import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ServiceRegistryClient } from '../../infrastructure/clients/service-registry.client';
import { AuthServiceClient } from '../../infrastructure/clients/auth-service.client';

@Controller('api/v1/ai-assistant')
export class AiAssistantController {
  private readonly logger = new Logger(AiAssistantController.name);

  constructor(
    private readonly serviceRegistryClient: ServiceRegistryClient,
    private readonly authServiceClient: AuthServiceClient,
  ) {}

  private async canonicalBody(request: Request, body: any): Promise<Record<string, unknown>> {
    const next = { ...(body || {}) } as Record<string, unknown>;
    const token = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!token) {
      delete next.userId;
      delete next.userPhone;
      delete next.userName;
      next.senderRole = 'GUEST';
      return next;
    }
    try {
      const session = await this.authServiceClient.introspect(token);
      if (session.active && session.user?.id) {
        const roles = Array.isArray(session.user.roles) ? session.user.roles.map((r) => String(r).toUpperCase()) : [];
        next.userId = session.user.id;
        next.userPhone = session.user.phone || session.user.username;
        next.userName = session.user.displayName || session.user.username;
        next.senderRole = roles.includes('MERCHANT') ? 'MERCHANT' : 'CUSTOMER';
      } else {
        this.logger.warn('AI assistant auth introspect returned inactive session; falling back to GUEST');
        delete next.userId;
        delete next.userPhone;
        delete next.userName;
        next.senderRole = 'GUEST';
      }
    } catch (err: any) {
      this.logger.warn(`AI assistant auth introspect failed (${err?.message || 'unknown'}); falling back to GUEST`);
      delete next.userId;
      delete next.userPhone;
      delete next.userName;
      next.senderRole = 'GUEST';
    }
    return next;
  }

  private getChatbotBaseUrl(): string {
    try {
      return this.serviceRegistryClient.resolveServiceUrl('chatbot');
    } catch {
      return process.env.CHATBOT_SERVICE_URL || 'http://localhost:3013';
    }
  }

  @Get('health')
  async getHealth(): Promise<any> {
    const baseUrl = this.getChatbotBaseUrl();
    try {
      const resp = await fetch(`${baseUrl}/health`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!resp.ok) {
        throw new HttpException('Chatbot service unhealthy', HttpStatus.BAD_GATEWAY);
      }
      return await resp.json();
    } catch (err: any) {
      this.logger.error(`Health check failed for chatbot at ${baseUrl}: ${err.message}`);
      throw new HttpException(
        `Chatbot service unavailable: ${err.message}`,
        HttpStatus.SERVICE_UNAVAILABLE
      );
    }
  }

  @Get('payment-status')
  async getOrderPaymentStatus(
    @Query('paymentRef') paymentRef?: string,
    @Query('amount') amount?: string,
  ): Promise<any> {
    const baseUrl = this.getChatbotBaseUrl();
    const params = new URLSearchParams();
    if (paymentRef) params.set('paymentRef', paymentRef);
    if (amount) params.set('amount', amount);
    try {
      const resp = await fetch(
        `${baseUrl}/api/v1/chat/payment-status?${params.toString()}`,
        { signal: AbortSignal.timeout(4000) },
      );
      if (!resp.ok) {
        return {
          paid: false,
          paymentRef: (paymentRef || '').trim().toUpperCase(),
          amount: 0,
          providerEventId: null,
          referenceCode: null,
          paidAt: null,
        };
      }
      return await resp.json();
    } catch (err: any) {
      this.logger.warn(`Failed to check AI payment status: ${err.message}`);
      return {
        paid: false,
        paymentRef: (paymentRef || '').trim().toUpperCase(),
        amount: 0,
        providerEventId: null,
        referenceCode: null,
        paidAt: null,
      };
    }
  }

  @Post('message')
  async sendMessage(@Req() request: Request, @Body() body: any): Promise<any> {
    const baseUrl = this.getChatbotBaseUrl();
    const canonical = await this.canonicalBody(request, body);
    this.logger.log(
      `Proxying chat message to ${baseUrl}/api/v1/chat/message (role=${String(canonical.senderRole || 'GUEST')}, hasAuth=${Boolean(request.headers.authorization)})`,
    );

    try {
      const resp = await fetch(`${baseUrl}/api/v1/chat/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(canonical),
        signal: AbortSignal.timeout(45000),
      });

      if (!resp.ok) {
        const errorText = await resp.text();
        throw new HttpException(
          `Chatbot error (${resp.status}): ${errorText}`,
          resp.status
        );
      }

      return await resp.json();
    } catch (err: any) {
      this.logger.error(`Failed to proxy chat message: ${err.message}`);
      if (err instanceof HttpException) throw err;
      throw new HttpException(
        `Failed to reach AI Chatbot service: ${err.message}`,
        HttpStatus.BAD_GATEWAY
      );
    }
  }

  @Post('stream')
  async streamMessage(@Req() request: Request, @Body() body: any, @Res() res: Response): Promise<void> {
    const baseUrl = this.getChatbotBaseUrl();
    this.logger.log(`Proxying SSE chat stream to ${baseUrl}/api/v1/chat/stream`);

    try {
      const upstream = await fetch(`${baseUrl}/api/v1/chat/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(await this.canonicalBody(request, body)),
      });

      if (!upstream.ok) {
        res.status(upstream.status).send(await upstream.text());
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      if (upstream.body) {
        const reader = upstream.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
      }
      res.end();
    } catch (err: any) {
      this.logger.error(`Failed to stream chat message: ${err.message}`);
      if (!res.headersSent) {
        res.status(HttpStatus.BAD_GATEWAY).json({
          message: `Failed to stream AI Chatbot service: ${err.message}`,
        });
      } else {
        res.end();
      }
    }
  }

  @Post('ingest')
  async ingestKnowledge(): Promise<any> {
    const baseUrl = this.getChatbotBaseUrl();
    const resp = await fetch(`${baseUrl}/api/v1/chat/ingest`, { method: 'POST' });
    if (!resp.ok) {
      throw new HttpException('Failed to ingest knowledge', resp.status);
    }
    return await resp.json();
  }
}
