import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { CskhTicket, Prisma } from '@prisma/client';
import { ClaimsService } from './claims.service';
import {
  type CatalogHub,
  type TicketRoutingDecision,
  type TrackingRoutingSnapshot,
  resolveCskhTicketRouting,
  resolveOpsTicketAllowedHubCodes,
} from './cskh-routing.engine';

export interface CreateCskhTicketInput {
  customerUserId?: string;
  idempotencyKey?: string;
  shipmentCode: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  source?: string;
  category?: string;
  priority?: string;
  title: string;
  description: string;
  assignedHubCode?: string;
  assignedHubName?: string;
  assignedAgent?: string;
  images?: Array<{
    fileName?: string;
    url?: string;
    fileSizeBytes?: number;
    bucket?: string;
    type?: string;
  }>;
  notes?: Array<{
    id: string;
    author: string;
    authorRole: string;
    content: string;
    createdAt: string;
    attachments?: any[];
  }>;
}

export interface AddCskhNoteInput {
  author: string;
  authorRole: string;
  content: string;
}

export interface AssignCskhHubInput {
  targetHubCode: string;
  reason?: string;
  operator?: string;
  operatorRole?: string;
}

export interface WithdrawCskhTicketInput {
  customerUserId?: string;
  customerPhone?: string;
  customerName?: string;
  reason?: string;
}

const WITHDRAW_SUMMARY_PREFIX = 'Khách hàng chủ động rút khiếu nại';
const WITHDRAWABLE_STATUSES = new Set([
  'NEW',
  'IN_PROGRESS',
  'WAITING_CUSTOMER',
]);

export interface EscalateToClaimInput {
  reportedBy: string;
  declaredValue?: number;
  codAmount?: number;
  claimRequestedAmount?: number;
  packageDescription?: string;
  damageDescription?: string;
}

export interface OpsCskhScopeContext {
  userId?: string | null;
  username?: string | null;
  roles: string[];
  hubCodes: string[];
}

const HUB_CATALOG_CACHE_TTL_MS = 60_000;

@Injectable()
export class CskhService {
  private readonly logger = new Logger(CskhService.name);
  private readonly masterdataServiceUrl = (
    process.env.MASTERDATA_SERVICE_URL || 'http://localhost:3001'
  ).replace(/\/+$/, '');
  private readonly trackingServiceUrl = (
    process.env.TRACKING_SERVICE_URL || 'http://localhost:3008'
  ).replace(/\/+$/, '');

  private hubCatalogCache: CatalogHub[] = [];
  private hubCatalogExpiresAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly claimsService: ClaimsService,
  ) {}

  private async getHubCatalog(): Promise<CatalogHub[]> {
    if (Date.now() < this.hubCatalogExpiresAt && this.hubCatalogCache.length > 0) {
      return this.hubCatalogCache;
    }

    try {
      const response = await fetch(`${this.masterdataServiceUrl}/hubs?isActive=true`, {
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        const rows = (await response.json()) as unknown;
        if (Array.isArray(rows) && rows.length > 0) {
          this.hubCatalogCache = rows as CatalogHub[];
          this.hubCatalogExpiresAt = Date.now() + HUB_CATALOG_CACHE_TTL_MS;
          return this.hubCatalogCache;
        }
      }
    } catch {
      // Masterdata offline or unit test environment; fallback gracefully
    }

    this.hubCatalogExpiresAt = Date.now() + 5_000;
    return this.hubCatalogCache;
  }

  private async getTrackingSnapshot(
    shipmentCode: string,
  ): Promise<TrackingRoutingSnapshot | null> {
    if (!shipmentCode) return null;

    try {
      const [curRes, timeRes] = await Promise.allSettled([
        fetch(
          `${this.trackingServiceUrl}/tracking/${encodeURIComponent(shipmentCode)}/current`,
          { signal: AbortSignal.timeout(1200) },
        ),
        fetch(
          `${this.trackingServiceUrl}/tracking/${encodeURIComponent(shipmentCode)}/timeline`,
          { signal: AbortSignal.timeout(1200) },
        ),
      ]);

      let current: Record<string, any> | null = null;
      if (curRes.status === 'fulfilled' && curRes.value.ok) {
        current = (await curRes.value.json().catch(() => null)) as Record<
          string,
          any
        > | null;
      }

      let timeline: any[] = [];
      if (timeRes.status === 'fulfilled' && timeRes.value.ok) {
        const rawTimeline = await timeRes.value.json().catch(() => null);
        if (Array.isArray(rawTimeline)) timeline = rawTimeline;
      }

      if (!current && timeline.length === 0) return null;

      return {
        currentStatusCode: current?.currentStatusCode ?? null,
        currentLocationCode: current?.currentLocationCode ?? null,
        timeline,
      };
    } catch {
      return null;
    }
  }

  private buildPhoneVariants(rawPhone?: string): string[] {
    if (!rawPhone?.trim()) return [];
    const trimmed = rawPhone.trim();
    const digits = trimmed.replace(/\D/g, '');
    const variants = new Set<string>([trimmed]);
    if (digits) {
      variants.add(digits);
      if (digits.startsWith('84') && digits.length === 11) {
        const local = `0${digits.slice(2)}`;
        variants.add(local);
        variants.add(`+${digits}`);
      } else if (digits.startsWith('0') && digits.length === 10) {
        variants.add(`84${digits.slice(1)}`);
        variants.add(`+84${digits.slice(1)}`);
      }
    }
    return Array.from(variants);
  }

  private async resolveAllowedOpsHubCodes(
    opsScope?: OpsCskhScopeContext,
  ): Promise<string[] | null> {
    if (!opsScope) return null;
    const hubCatalog = await this.getHubCatalog();
    return resolveOpsTicketAllowedHubCodes({
      assignedHubCodes: opsScope.hubCodes,
      roles: opsScope.roles,
      userId: opsScope.userId,
      username: opsScope.username,
      hubCatalog,
    });
  }

  private isTicketInAllowedOpsScope(
    ticket: Pick<CskhTicket, 'assignedHubCode'>,
    allowedHubCodes: string[] | null,
    opsScope?: OpsCskhScopeContext,
  ): boolean {
    if (allowedHubCodes === null) return true;
    if (allowedHubCodes.length === 0) return false;
    const target = (ticket.assignedHubCode || '').trim().toUpperCase();
    if (!target) return false;
    if (allowedHubCodes.includes(target)) return true;

    // Prefix fallback when masterdata catalog wasn't loaded for provincial/regional ops
    const roles = (opsScope?.roles ?? []).map((r) => r.trim().toUpperCase());
    const isWardOnly =
      roles.includes('HUB_OPS') &&
      !roles.includes('PROVINCIAL_OPS') &&
      !roles.includes('REGIONAL_OPS');
    if (isWardOnly) return false;

    return allowedHubCodes.some((allowed) => {
      if (/^\d{6}B\d+$/i.test(allowed)) {
        const province3 = allowed.slice(3, 6).toUpperCase();
        return target.startsWith(province3) || target.startsWith(allowed.slice(0, 6));
      }
      if (/^\d{3}[A-Z]\d{3}$/i.test(allowed)) {
        return target.startsWith(allowed.slice(0, 3).toUpperCase());
      }
      return false;
    });
  }

  async list(
    filters?: {
      search?: string;
      status?: string;
      category?: string;
      priority?: string;
      customerPhone?: string;
      customerUserId?: string;
      shipmentCode?: string;
      assignedHubCode?: string;
    },
    opsScope?: OpsCskhScopeContext,
  ): Promise<CskhTicket[]> {
    const where: Prisma.CskhTicketWhereInput = {};
    const andClauses: Prisma.CskhTicketWhereInput[] = [];

    if (filters?.status && filters.status !== 'ALL') where.status = filters.status;
    if (filters?.category && filters.category !== 'ALL') where.category = filters.category;
    if (filters?.priority && filters.priority !== 'ALL') where.priority = filters.priority;
    if (filters?.assignedHubCode && filters.assignedHubCode !== 'ALL') {
      where.assignedHubCode = filters.assignedHubCode.trim().toUpperCase();
    }

    const phoneVariants = this.buildPhoneVariants(filters?.customerPhone);
    if (filters?.customerUserId && phoneVariants.length > 0) {
      andClauses.push({
        OR: [
          { customerUserId: filters.customerUserId },
          { customerUserId: null, customerPhone: { in: phoneVariants } },
        ],
      });
    } else if (filters?.customerUserId) {
      where.customerUserId = filters.customerUserId;
    } else if (phoneVariants.length > 0) {
      where.customerPhone = { in: phoneVariants };
    }

    if (filters?.shipmentCode) {
      where.shipmentCode = filters.shipmentCode.trim().toUpperCase();
    }

    if (filters?.search) {
      const term = filters.search.trim();
      andClauses.push({
        OR: [
          { ticketCode: { contains: term, mode: 'insensitive' } },
          { shipmentCode: { contains: term, mode: 'insensitive' } },
          { customerName: { contains: term, mode: 'insensitive' } },
          { customerPhone: { contains: term, mode: 'insensitive' } },
          { title: { contains: term, mode: 'insensitive' } },
        ],
      });
    }

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const tickets = await this.prisma.cskhTicket.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });

    if (!opsScope) {
      return tickets.map((t) => this.mapTicketAttachments(t));
    }

    const allowedHubCodes = await this.resolveAllowedOpsHubCodes(opsScope);
    if (allowedHubCodes === null) {
      return tickets.map((t) => this.mapTicketAttachments(t));
    }

    return tickets
      .filter((t) => this.isTicketInAllowedOpsScope(t, allowedHubCodes, opsScope))
      .map((t) => this.mapTicketAttachments(t));
  }

  private mapTicketAttachments(ticket: CskhTicket): any {
    const rawNotes = Array.isArray(ticket.notes) ? (ticket.notes as any[]) : [];
    const extractedAttachments: any[] = [];
    for (const n of rawNotes) {
      if (Array.isArray(n.attachments)) {
        extractedAttachments.push(...n.attachments);
      }
    }
    return {
      ...ticket,
      attachments: extractedAttachments,
    };
  }

  async getById(id: string, opsScope?: OpsCskhScopeContext): Promise<CskhTicket> {
    const normalizedCode = id.toUpperCase().replace(/^TCK_0*/, 'TCK-202609-0');
    const found = await this.prisma.cskhTicket.findFirst({
      where: {
        OR: [
          { id },
          { ticketCode: id },
          { ticketCode: { equals: id, mode: 'insensitive' } },
          { ticketCode: { equals: normalizedCode, mode: 'insensitive' } },
        ],
      },
    });

    if (!found) {
      throw new NotFoundException(`CSKH Ticket ${id} not found.`);
    }

    if (opsScope) {
      const allowedHubCodes = await this.resolveAllowedOpsHubCodes(opsScope);
      if (!this.isTicketInAllowedOpsScope(found, allowedHubCodes, opsScope)) {
        throw new ForbiddenException(
          'Tài khoản OPS không có quyền truy cập phiếu khiếu nại ngoài phạm vi hub được gán.',
        );
      }
    }

    return this.mapTicketAttachments(found);
  }

  async previewRouting(
    shipmentCode?: string,
    category?: string,
  ): Promise<TicketRoutingDecision> {
    const cleanCode = (shipmentCode || '').trim().toUpperCase();
    const [existingShipment, hubCatalog, tracking] = await Promise.all([
      cleanCode
        ? this.prisma.shipment.findUnique({ where: { code: cleanCode } })
        : Promise.resolve(null),
      this.getHubCatalog(),
      cleanCode ? this.getTrackingSnapshot(cleanCode) : Promise.resolve(null),
    ]);

    return resolveCskhTicketRouting({
      shipment: existingShipment,
      tracking,
      category,
      hubCatalog,
    });
  }

  async create(
    input: CreateCskhTicketInput,
    opsScope?: OpsCskhScopeContext,
  ): Promise<CskhTicket> {
    if (input.idempotencyKey) {
      const previous = await this.prisma.cskhTicket.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (previous) return this.mapTicketAttachments(previous);
    }

    const cleanShipmentCode = input.shipmentCode.trim().toUpperCase();
    const month = new Date().toISOString().slice(0, 7).replace('-', '');
    const ticketCode = `TCK-${month}-${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;

    const [existingShipment, hubCatalog, tracking] = await Promise.all([
      this.prisma.shipment.findUnique({
        where: { code: cleanShipmentCode },
      }),
      this.getHubCatalog(),
      this.getTrackingSnapshot(cleanShipmentCode),
    ]);

    const decision = resolveCskhTicketRouting({
      shipment: existingShipment,
      tracking,
      category: input.category,
      hubCatalog,
      requestedHubCode: input.assignedHubCode,
      requestedHubName: input.assignedHubName,
      allowManualOverride: Boolean(opsScope && input.assignedHubCode),
    });

    this.logger.log(
      `Routing ticket ${ticketCode} (shipment=${cleanShipmentCode}, category=${input.category || 'GENERAL_INQUIRY'}, stage=${decision.custodyStage}, basis=${decision.routingBasis}) -> ${decision.assignedHubName} (${decision.assignedHubCode})`,
    );

    // Ensure shipment FK target exists when a complaint arrives for an unknown/external code
    await this.prisma.shipment.upsert({
      where: { code: cleanShipmentCode },
      update: {},
      create: {
        code: cleanShipmentCode,
        currentStatus: 'EXCEPTION',
      },
    });

    const priority = input.priority || 'P3_NORMAL';
    const limitHours =
      priority === 'P1_CRITICAL' ? 4 : priority === 'P2_HIGH' ? 12 : 24;
    const deadline = new Date(Date.now() + limitHours * 3600 * 1000);

    const ticketNotes: any[] = input.notes ? [...input.notes] : [];
    if (input.images && input.images.length > 0) {
      const attList = input.images.map((img, idx) => ({
        id: `att_${Date.now()}_${idx}`,
        type: img.type || 'IMAGE',
        url: img.url,
        thumbnailUrl: img.url,
        fileName: img.fileName || `anh_bang_chung_${idx + 1}.jpg`,
        fileSizeBytes: img.fileSizeBytes || 350000,
        uploadedAt: new Date().toISOString(),
        uploadedBy: input.customerName || 'Khách hàng',
        minioBucket: img.bucket || 'cskh-evidence',
      }));
      ticketNotes.push({
        id: `n_att_${Date.now()}`,
        author: input.customerName || 'Khách hàng',
        authorRole: 'Customer Attachment',
        content: `Đã đính kèm ${attList.length} hình ảnh bằng chứng khiếu nại hiện trường.`,
        createdAt: new Date().toISOString(),
        attachments: attList,
      });
    }

    const created = await this.prisma.cskhTicket
      .create({
        data: {
          customerUserId: input.customerUserId,
          idempotencyKey: input.idempotencyKey,
          ticketCode,
          shipmentCode: cleanShipmentCode,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          customerEmail: input.customerEmail,
          source: input.source || 'AI_CHATBOT',
          category: input.category || 'GENERAL_INQUIRY',
          priority,
          status: 'NEW',
          title: input.title,
          description: input.description,
          assignedHubCode: decision.assignedHubCode,
          assignedHubName: decision.assignedHubName,
          routingStage: decision.custodyStage,
          routingBasis: decision.routingBasis,
          routingReason: decision.routingReason,
          assignedAgent: input.assignedAgent,
          slaLimitHours: limitHours,
          slaDeadline: deadline,
          notes: ticketNotes,
        },
      })
      .catch(async (error: { code?: string }) => {
        if (error.code !== 'P2002' || !input.idempotencyKey) throw error;
        const previous = await this.prisma.cskhTicket.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (!previous) throw error;
        return previous;
      });

    return this.mapTicketAttachments(created);
  }

  async assignHub(
    id: string,
    input: AssignCskhHubInput,
    opsScope?: OpsCskhScopeContext,
  ): Promise<CskhTicket> {
    const item = await this.getById(id, opsScope);
    const targetCode = (input.targetHubCode || '').trim().toUpperCase();
    if (!targetCode) {
      throw new BadRequestException('Mã bưu cục tiếp nhận mới không được để trống.');
    }

    const hubCatalog = await this.getHubCatalog();
    const targetHub = hubCatalog.find(
      (h) => String(h.code || '').trim().toUpperCase() === targetCode,
    );
    if (hubCatalog.length > 0 && !targetHub) {
      throw new BadRequestException(
        `Không tìm thấy bưu cục hợp lệ "${targetCode}" trong danh mục Masterdata.`,
      );
    }

    const newHubCode = targetHub ? targetHub.code.toUpperCase() : targetCode;
    const newHubName = targetHub ? targetHub.name : `Bưu cục ${newHubCode}`;
    const oldLabel = item.assignedHubName
      ? `${item.assignedHubName} (${item.assignedHubCode || 'N/A'})`
      : item.assignedHubCode || 'Chưa phân tuyến';
    const reason =
      input.reason?.trim() ||
      'Điều phối chuyển tuyến xử lý theo trạng thái vận chuyển thực tế.';

    const existingNotes = Array.isArray(item.notes) ? (item.notes as any[]) : [];
    const transferNote = {
      id: `n_xfer_${Date.now()}`,
      author: input.operator?.trim() || opsScope?.username || 'CSKH Điều phối',
      authorRole: input.operatorRole?.trim() || 'OPS Hub Transfer',
      content: `Chuyển tuyến phụ trách từ [${oldLabel}] sang [${newHubName} (${newHubCode})]. Lý do: ${reason}`,
      createdAt: new Date().toISOString(),
    };

    const updated = await this.prisma.cskhTicket.update({
      where: { id: item.id },
      data: {
        assignedHubCode: newHubCode,
        assignedHubName: newHubName,
        routingBasis: 'MANUAL_OPS_ASSIGNMENT',
        routingReason: `Chuyển tuyến từ ${oldLabel}: ${reason}`,
        notes: [...existingNotes, transferNote],
      },
    });

    return this.mapTicketAttachments(updated);
  }

  async updateStatus(
    id: string,
    status: string,
    resolutionSummary?: string,
    author = 'CSKH Operator',
    authorRole = 'CSKH Specialist',
    opsScope?: OpsCskhScopeContext,
  ): Promise<CskhTicket> {
    const item = await this.getById(id, opsScope);

    const data: Prisma.CskhTicketUpdateInput = { status };
    if (resolutionSummary) {
      data.resolutionSummary = resolutionSummary;
    }
    if (status === 'RESOLVED') {
      data.resolvedAt = new Date();
    } else if (status === 'CLOSED') {
      data.closedAt = new Date();
    }

    const existingNotes = Array.isArray(item.notes) ? (item.notes as any[]) : [];
    if (resolutionSummary) {
      const statusNote = {
        id: `n_${Date.now()}`,
        author,
        authorRole,
        content: `[${status}] ${resolutionSummary}`,
        createdAt: new Date().toISOString(),
      };
      data.notes = [...existingNotes, statusNote];
    }

    const updated = await this.prisma.cskhTicket.update({
      where: { id: item.id },
      data,
    });
    return this.mapTicketAttachments(updated);
  }

  async addNote(
    id: string,
    noteInput: AddCskhNoteInput,
    opsScope?: OpsCskhScopeContext,
  ): Promise<CskhTicket> {
    const item = await this.getById(id, opsScope);
    const existingNotes = Array.isArray(item.notes) ? (item.notes as any[]) : [];

    const newNote = {
      id: `n_${Date.now()}`,
      author: noteInput.author,
      authorRole: noteInput.authorRole,
      content: noteInput.content,
      createdAt: new Date().toISOString(),
    };

    const updated = await this.prisma.cskhTicket.update({
      where: { id: item.id },
      data: {
        notes: [...existingNotes, newNote],
      },
    });
    return this.mapTicketAttachments(updated);
  }

  async withdraw(
    id: string,
    input: WithdrawCskhTicketInput,
    opsScope?: OpsCskhScopeContext,
  ): Promise<CskhTicket> {
    const item = await this.getById(id, opsScope);

    if (!opsScope) {
      const matchesUserId = Boolean(
        input.customerUserId &&
          item.customerUserId &&
          item.customerUserId === input.customerUserId,
      );
      const callerPhones = new Set(this.buildPhoneVariants(input.customerPhone));
      const ticketPhones = this.buildPhoneVariants(item.customerPhone);
      const matchesPhone = ticketPhones.some((p) => callerPhones.has(p));
      const unclaimedPhoneMatch = !item.customerUserId && matchesPhone;
      const phoneOnlyMatch = !input.customerUserId && matchesPhone;

      if (!matchesUserId && !unclaimedPhoneMatch && !phoneOnlyMatch) {
        throw new ForbiddenException(
          'Bạn không có quyền rút phiếu khiếu nại này.',
        );
      }
    }

    if (
      item.status === 'CLOSED' &&
      String(item.resolutionSummary || '').startsWith(WITHDRAW_SUMMARY_PREFIX)
    ) {
      return this.mapTicketAttachments(item);
    }

    if (!WITHDRAWABLE_STATUSES.has(item.status)) {
      if (item.status === 'ESCALATED_CLAIMS') {
        throw new BadRequestException(
          'Phiếu đã chuyển sang hồ sơ bồi thường chính thức, không thể tự rút trực tuyến.',
        );
      }
      if (item.status === 'RESOLVED') {
        throw new BadRequestException(
          'Phiếu khiếu nại đã được giải quyết hoàn tất, không thể rút.',
        );
      }
      throw new BadRequestException(
        'Phiếu khiếu nại đã đóng, không thể thực hiện rút lại.',
      );
    }

    const cleanReason = input.reason?.trim().slice(0, 500) || '';
    const resolutionSummary = cleanReason
      ? `${WITHDRAW_SUMMARY_PREFIX}: ${cleanReason}`
      : `${WITHDRAW_SUMMARY_PREFIX}.`;

    const existingNotes = Array.isArray(item.notes) ? (item.notes as any[]) : [];
    const withdrawNote = {
      id: `n_wd_${Date.now()}`,
      author: input.customerName?.trim() || item.customerName || 'Khách hàng',
      authorRole: 'Khách hàng',
      content: cleanReason
        ? `[Khách hàng rút khiếu nại] Lý do: ${cleanReason}`
        : '[Khách hàng rút khiếu nại] Khách hàng xác nhận tự rút yêu cầu khiếu nại.',
      createdAt: new Date().toISOString(),
    };

    const updated = await this.prisma.cskhTicket.update({
      where: { id: item.id },
      data: {
        status: 'CLOSED',
        closedAt: new Date(),
        resolutionSummary,
        notes: [...existingNotes, withdrawNote],
      },
    });

    this.logger.log(
      `Ticket ${updated.ticketCode} withdrawn by customer (${updated.customerPhone})`,
    );

    return this.mapTicketAttachments(updated);
  }

  /**
   * GAP #5: Automatic bridge from CSKH Ticket -> CompensationClaim (Claims & Liability Matrix)
   */
  async escalateToClaim(
    id: string,
    claimInput: EscalateToClaimInput,
    opsScope?: OpsCskhScopeContext,
  ): Promise<{ ticket: CskhTicket; claim: any }> {
    const ticket = await this.getById(id, opsScope);

    const incidentType =
      ticket.category === 'DAMAGE_COMPLAINT' ? 'DAMAGED' : 'LOST_IN_TRANSIT';

    const [shipment, hubCatalog, tracking] = await Promise.all([
      this.prisma.shipment.findUnique({
        where: { code: ticket.shipmentCode },
      }),
      this.getHubCatalog(),
      this.getTrackingSnapshot(ticket.shipmentCode),
    ]);

    const routing = resolveCskhTicketRouting({
      shipment,
      tracking,
      category: ticket.category,
      hubCatalog,
    });

    const originHubCode =
      routing.originHub?.hubCode || ticket.assignedHubCode || '000HQ001';
    const destinationHubCode =
      routing.destinationHub?.hubCode || ticket.assignedHubCode || originHubCode;

    // Tự động trích xuất thông tin STK nhận bồi thường nếu khách đính kèm trong mô tả phiếu CSKH
    const parsedBankMatch =
      /\[TK nhận bồi thường:\s*([^|\]]+)\|\s*STK:\s*([^|\]]+)\|\s*Chủ TK:\s*([^\]]+)\]/i.exec(
        ticket.description || '',
      );

    const claim = await this.claimsService.create({
      shipmentCode: ticket.shipmentCode,
      customerName: ticket.customerName,
      customerPhone: ticket.customerPhone,
      originHubCode,
      destinationHubCode,
      incidentType,
      declaredValue: claimInput.declaredValue ?? 1000000,
      codAmount: claimInput.codAmount ?? 0,
      claimRequestedAmount:
        claimInput.claimRequestedAmount ?? claimInput.declaredValue ?? 1000000,
      reportedBy: `${claimInput.reportedBy} (Chuyển tiếp tự động từ CSKH Ticket [${ticket.ticketCode}])`,
      packageDescription: claimInput.packageDescription || ticket.title,
      damageDescription: claimInput.damageDescription || ticket.description,
      beneficiaryBankName: parsedBankMatch?.[1]?.trim() || null,
      beneficiaryAccountNumber: parsedBankMatch?.[2]?.trim() || null,
      beneficiaryAccountHolder: parsedBankMatch?.[3]?.trim() || null,
    });

    const existingNotes = Array.isArray(ticket.notes) ? (ticket.notes as any[]) : [];
    const bridgeNote = {
      id: `n_clm_${Date.now()}`,
      author: 'Hệ Thống Tự Động',
      authorRole: 'System Pipeline',
      content: `⚡ Đã tự động kích hoạt Hồ sơ Đền bù & Phân định trách nhiệm [${claim.claimCode}]. Chuyển quyền giám định cho QA Lead trên Ma trận Bồi thường 4 ô.`,
      createdAt: new Date().toISOString(),
    };

    const updatedTicket = await this.prisma.cskhTicket.update({
      where: { id: ticket.id },
      data: {
        status: 'ESCALATED_CLAIMS',
        linkedClaimCode: claim.claimCode,
        notes: [...existingNotes, bridgeNote],
      },
    });

    return { ticket: this.mapTicketAttachments(updatedTicket), claim };
  }
}
