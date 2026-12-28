import { Body, Controller, Get, Header, HttpCode, HttpStatus, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ChatService } from './chat.service';
import { KnowledgeService } from '../rag/knowledge.service';
import { ChatRequestDto } from './dto/chat-request.dto';

@Controller('api/v1/chat')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly knowledgeService: KnowledgeService
  ) {}

  /**
   * Endpoint tra cứu danh sách phiếu khiếu nại của khách hàng / theo vận đơn
   */
  @Get('tickets')
  @HttpCode(HttpStatus.OK)
  async listTickets(
    @Query('phone') phone?: string,
    @Query('shipmentCode') shipmentCode?: string,
    @Query('userId') userId?: string,
  ) {
    return this.chatService.listTickets(phone, shipmentCode, userId);
  }

  /**
   * Endpoint kiểm tra trạng thái thanh toán VietQR trước khi tạo đơn (SePay webhook auto-confirm)
   */
  @Get('payment-status')
  @HttpCode(HttpStatus.OK)
  async getOrderPaymentStatus(
    @Query('paymentRef') paymentRef?: string,
    @Query('amount') amount?: string,
  ) {
    const parsedAmount = amount !== undefined ? Number(amount) : undefined;
    return this.chatService.checkOrderPaymentStatus(
      paymentRef || '',
      Number.isFinite(parsedAmount) ? parsedAmount : undefined,
    );
  }

  /**
   * Endpoint kiểm tra trạng thái sức khỏe của 4 AI Agents (Big Four Multi-Agent Matrix)
   */
  @Get('multi-agent-health')
  @HttpCode(HttpStatus.OK)
  async getMultiAgentHealth() {
    return this.chatService.checkMultiAgentHealth();
  }

  /**
   * Endpoint giám sát chỉ đọc (Read-Only) toàn bộ model AI, RAG Vector Store, Session Memory & Guardrails cho Admin Portal
   */
  @Get('monitoring/overview')
  @HttpCode(HttpStatus.OK)
  async getMonitoringOverview(@Query('probe') probe?: string) {
    const shouldProbe = probe === 'true' || probe === '1';
    return this.chatService.getMonitoringOverview(shouldProbe);
  }

  /**
   * Endpoint hỏi đáp chuẩn REST (JSON response)
   */
  @Post('message')
  @HttpCode(HttpStatus.OK)
  async handleMessage(@Body() dto: ChatRequestDto) {
    if (!dto.message || dto.message.trim().length === 0) {
      return {
        error: 'Message is required and cannot be empty.',
      };
    }
    return this.chatService.handleMessage(dto);
  }

  /**
   * Endpoint Server-Sent Events (SSE) Streaming
   */
  @Post('stream')
  @Header('Content-Type', 'text/event-stream')
  @Header('Cache-Control', 'no-cache')
  @Header('Connection', 'keep-alive')
  async streamMessage(@Body() dto: ChatRequestDto, @Res() res: Response) {
    if (!dto.message || dto.message.trim().length === 0) {
      res.status(HttpStatus.BAD_REQUEST).json({ error: 'Message is required' });
      return;
    }

    try {
      for await (const chunk of this.chatService.streamMessage(dto)) {
        res.write(`event: ${chunk.event}\ndata: ${JSON.stringify(chunk.data)}\n\n`);
      }
      res.end();
    } catch (err: any) {
      res.write(`event: error\ndata: ${JSON.stringify({ message: err.message })}\n\n`);
      res.end();
    }
  }

  /**
   * Endpoint đồng bộ lại tài liệu tri thức (Admin / Ingestion Trigger)
   */
  @Post('ingest')
  @HttpCode(HttpStatus.OK)
  async triggerIngest() {
    const result = await this.knowledgeService.reindexAll();
    return {
      success: true,
      message: 'Knowledge base successfully reindexed and saved to vector store.',
      ...result,
    };
  }
}
