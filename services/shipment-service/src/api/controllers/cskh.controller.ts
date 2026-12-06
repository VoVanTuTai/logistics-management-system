import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  type AddCskhNoteInput,
  type AssignCskhHubInput,
  type CreateCskhTicketInput,
  CskhService,
  type EscalateToClaimInput,
  type OpsCskhScopeContext,
  type WithdrawCskhTicketInput,
} from '../../application/services/cskh.service';
import type { TicketRoutingDecision } from '../../application/services/cskh-routing.engine';
import type { CskhTicket } from '@prisma/client';

interface ScopedRequest {
  headers: Record<string, string | string[] | undefined>;
}

@Controller('cskh/tickets')
export class CskhController {
  constructor(private readonly cskhService: CskhService) {}

  @Get('routing-preview')
  previewRouting(
    @Query('shipmentCode') shipmentCode?: string,
    @Query('category') category?: string,
  ): Promise<TicketRoutingDecision> {
    return this.cskhService.previewRouting(shipmentCode, category);
  }

  @Get()
  list(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('priority') priority?: string,
    @Query('customerPhone') customerPhone?: string,
    @Query('shipmentCode') shipmentCode?: string,
    @Query('customerUserId') customerUserId?: string,
    @Query('assignedHubCode') assignedHubCode?: string,
    @Req() request?: ScopedRequest,
  ): Promise<CskhTicket[]> {
    return this.cskhService.list(
      {
        search,
        status,
        category,
        priority,
        customerPhone,
        shipmentCode,
        customerUserId,
        assignedHubCode,
      },
      extractOpsCskhScope(request),
    );
  }

  @Get(':id')
  getById(
    @Param('id') id: string,
    @Req() request?: ScopedRequest,
  ): Promise<CskhTicket> {
    return this.cskhService.getById(id, extractOpsCskhScope(request));
  }

  @Post()
  create(
    @Body() body: CreateCskhTicketInput,
    @Req() request?: ScopedRequest,
  ): Promise<CskhTicket> {
    return this.cskhService.create(body, extractOpsCskhScope(request));
  }

  @Patch(':id/assign-hub')
  assignHub(
    @Param('id') id: string,
    @Body() body: AssignCskhHubInput,
    @Req() request?: ScopedRequest,
  ): Promise<CskhTicket> {
    return this.cskhService.assignHub(id, body, extractOpsCskhScope(request));
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id') id: string,
    @Body()
    body: {
      status: string;
      resolutionSummary?: string;
      resolutionNote?: string;
      author?: string;
      authorRole?: string;
    },
    @Req() request?: ScopedRequest,
  ): Promise<CskhTicket> {
    const summary = body.resolutionSummary || body.resolutionNote;
    return this.cskhService.updateStatus(
      id,
      body.status,
      summary,
      body.author,
      body.authorRole,
      extractOpsCskhScope(request),
    );
  }

  @Post(':id/notes')
  addNote(
    @Param('id') id: string,
    @Body() body: AddCskhNoteInput,
    @Req() request?: ScopedRequest,
  ): Promise<CskhTicket> {
    return this.cskhService.addNote(id, body, extractOpsCskhScope(request));
  }

  @Post(':id/withdraw')
  withdraw(
    @Param('id') id: string,
    @Body() body: WithdrawCskhTicketInput,
    @Req() request?: ScopedRequest,
  ): Promise<CskhTicket> {
    return this.cskhService.withdraw(id, body, extractOpsCskhScope(request));
  }

  @Post(':id/escalate-to-claim')
  escalateToClaim(
    @Param('id') id: string,
    @Body() body: EscalateToClaimInput,
    @Req() request?: ScopedRequest,
  ): Promise<{ ticket: CskhTicket; claim: any }> {
    return this.cskhService.escalateToClaim(
      id,
      body,
      extractOpsCskhScope(request),
    );
  }
}

function extractOpsCskhScope(
  request?: ScopedRequest,
): OpsCskhScopeContext | undefined {
  if (!request?.headers) return undefined;
  const roles = readHeaderList(request, 'x-ops-roles');
  const hubCodes = readHeaderList(request, 'x-ops-hub-codes');
  const userId = readSingleHeader(request, 'x-ops-user-id');
  const username = readSingleHeader(request, 'x-ops-username');

  if (roles.length === 0 && hubCodes.length === 0 && !userId && !username) {
    return undefined;
  }

  return {
    userId,
    username,
    roles,
    hubCodes,
  };
}

function readSingleHeader(request: ScopedRequest, name: string): string | null {
  const value = request.headers[name];
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
}

function readHeaderList(request: ScopedRequest, name: string): string[] {
  const value = request.headers[name];
  const list = Array.isArray(value) ? value : [value];
  return Array.from(
    new Set(
      list
        .filter((item): item is string => typeof item === 'string')
        .flatMap((item) => item.split(','))
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean),
    ),
  );
}
