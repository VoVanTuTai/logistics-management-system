import { All, Body, Controller, ForbiddenException, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { GatewayAuthGuard } from '../../common/guards/gateway-auth.guard';
import { GatewayRoleGuard } from '../../common/guards/gateway-role.guard';
import { CustomerTicketsService } from './customer-tickets.service';

@UseGuards(GatewayAuthGuard, GatewayRoleGuard)
@Controller('customer/shipment/cskh/tickets')
export class CustomerTicketsController {
  constructor(private readonly tickets: CustomerTicketsService) {}

  @Get('routing-preview')
  routingPreview(
    @Req() request: Request,
    @Query('shipmentCode') shipmentCode?: string,
    @Query('category') category?: string,
  ) {
    return this.tickets.routingPreview(request.headers.authorization, shipmentCode, category);
  }

  @Get()
  list(@Req() request: Request, @Query('shipmentCode') shipmentCode?: string) {
    return this.tickets.list(request.headers.authorization, shipmentCode);
  }

  @Post()
  create(@Req() request: Request, @Body() body: Record<string, unknown>) {
    return this.tickets.create(request.headers.authorization, body);
  }

  @Get('evidence/upload-url')
  uploadUrl(@Req() request: Request, @Query('filename') filename?: string, @Query('contentType') contentType?: string) {
    return this.tickets.uploadUrl(request.headers.authorization, filename, contentType);
  }

  @Get(':id')
  detail(@Req() request: Request, @Param('id') id: string) {
    return this.tickets.detail(request.headers.authorization, id);
  }

  @Post(':id/notes')
  note(@Req() request: Request, @Param('id') id: string, @Body('content') content: unknown) {
    return this.tickets.addNote(request.headers.authorization, id, content);
  }

  @Post(':id/withdraw')
  withdraw(@Req() request: Request, @Param('id') id: string, @Body('reason') reason?: unknown) {
    return this.tickets.withdraw(request.headers.authorization, id, reason);
  }

  @All('*')
  rejectUnsupported(): never {
    throw new ForbiddenException('Thao tác này chỉ dành cho nhân viên xử lý khiếu nại.');
  }
}
