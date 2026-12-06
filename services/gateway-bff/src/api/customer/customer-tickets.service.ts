import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ServiceRegistryClient } from '../../infrastructure/clients/service-registry.client';
import { MediaUploadService } from '../media/media-upload.service';

type Data = Record<string, any>;
const categories = new Set(['DELIVERY_EXPEDITE', 'ADDRESS_CHANGE', 'DAMAGE_COMPLAINT', 'LOST_IN_TRANSIT', 'COURIER_ATTITUDE', 'AI_HANDOVER', 'COD_DISCREPANCY', 'GENERAL_INQUIRY']);

@Injectable()
export class CustomerTicketsService {
  constructor(private readonly registry: ServiceRegistryClient, private readonly media: MediaUploadService) {}

  async uploadUrl(authorization: string | undefined, filename: unknown, contentType: unknown) {
    await this.actor(authorization);
    const name = required(filename, 'Tên ảnh', 250);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(String(contentType))) throw new BadRequestException('Định dạng ảnh không được hỗ trợ.');
    return this.media.createUploadUrl(name, String(contentType), 'cskh-evidence');
  }

  async routingPreview(authorization: string | undefined, shipmentCode: unknown, category?: unknown): Promise<unknown> {
    const user = await this.actor(authorization);
    const code = required(shipmentCode, 'Mã vận đơn', 100).toUpperCase();
    const shipment = await this.call('shipment', `/shipments/${encodeURIComponent(code)}`) as Data;
    const metadata = data(shipment.metadata);
    if (shipment.createdByUserId !== user.id && ![shipment.receiverPhone, data(metadata.receiver).phone, data(metadata.sender).phone].some((phone) => normalizedPhone(phone) === user.phone)) {
      throw new NotFoundException('Không tìm thấy đơn hàng thuộc tài khoản của bạn.');
    }
    const cat = typeof category === 'string' && category.trim() ? category.trim().toUpperCase() : 'GENERAL_INQUIRY';
    const query = new URLSearchParams({ shipmentCode: code, category: cat });
    return this.call('shipment', `/cskh/tickets/routing-preview?${query}`);
  }

  async list(authorization?: string, shipmentCode?: string): Promise<unknown> {
    const user = await this.actor(authorization);
    const query = new URLSearchParams({
      customerUserId: user.id,
      customerPhone: user.phone,
    });
    if (shipmentCode?.trim()) query.set('shipmentCode', shipmentCode.trim().toUpperCase());
    return this.call('shipment', `/cskh/tickets?${query}`);
  }

  async detail(authorization: string | undefined, id: string): Promise<unknown> {
    const user = await this.actor(authorization);
    return this.ownedTicket(user, id);
  }

  async create(authorization: string | undefined, body: Data): Promise<unknown> {
    const user = await this.actor(authorization);
    const code = required(body.shipmentCode, 'Mã vận đơn', 100).toUpperCase();
    const description = required(body.description, 'Nội dung khiếu nại', 10000);
    const title = required(body.title, 'Tiêu đề', 250);
    const category = typeof body.category === 'string' ? body.category : 'GENERAL_INQUIRY';
    if (!categories.has(category)) throw new BadRequestException('Loại khiếu nại không hợp lệ.');
    const key = required(body.idempotencyKey, 'Mã yêu cầu gửi phiếu', 150);
    const shipment = await this.call('shipment', `/shipments/${encodeURIComponent(code)}`) as Data;
    const metadata = data(shipment.metadata);
    if (shipment.createdByUserId !== user.id && ![shipment.receiverPhone, data(metadata.receiver).phone, data(metadata.sender).phone].some((phone) => normalizedPhone(phone) === user.phone)) {
      throw new NotFoundException('Không tìm thấy đơn hàng thuộc tài khoản của bạn.');
    }
    if (body.images !== undefined && !Array.isArray(body.images)) throw new BadRequestException('Danh sách ảnh bằng chứng không hợp lệ.');
    const images = Array.isArray(body.images) ? body.images : [];
    if (images.length > 8 || images.some((image) => !/^https?:\/\//i.test(String(data(image).url ?? '')))) {
      throw new BadRequestException('Ảnh bằng chứng phải được tải lên trước khi gửi; tối đa 8 ảnh.');
    }
    const bucket = process.env.S3_BUCKET_NAME || 'nexus-pod-images';
    const storage = new URL(process.env.S3_ENDPOINT || 'http://localhost:9000');
    const evidence = images.map((value) => {
      const image = data(value);
      let url: URL;
      try { url = new URL(String(image.url)); } catch { throw new BadRequestException('Đường dẫn ảnh không hợp lệ.'); }
      if (url.origin !== storage.origin || !url.pathname.startsWith(`/${bucket}/cskh-evidence/`)) throw new BadRequestException('Ảnh bằng chứng không thuộc kho lưu trữ khiếu nại.');
      if (image.fileSizeBytes !== undefined && (!Number.isFinite(image.fileSizeBytes) || image.fileSizeBytes <= 0 || image.fileSizeBytes > 10 * 1024 * 1024)) throw new BadRequestException('Ảnh bằng chứng phải nhỏ hơn hoặc bằng 10 MB.');
      return { fileName: required(image.fileName, 'Tên ảnh', 250), url: url.href, type: 'IMAGE', bucket,
        fileSizeBytes: typeof image.fileSizeBytes === 'number' ? image.fileSizeBytes : undefined };
    });
    return this.call('shipment', '/cskh/tickets', {
      shipmentCode: code, customerUserId: user.id,
      customerName: user.displayName || user.username || 'Khách hàng', customerPhone: user.phone,
      idempotencyKey: `${user.id}:${key}`, category, title, description, images: evidence,
      source: body.source === 'CUSTOMER_MOBILE' ? 'CUSTOMER_MOBILE' : 'CUSTOMER_TRACKING', priority: ['DAMAGE_COMPLAINT', 'LOST_IN_TRANSIT'].includes(category) ? 'P2_HIGH' : 'P3_NORMAL',
    });
  }

  async addNote(authorization: string | undefined, id: string, content: unknown): Promise<unknown> {
    const user = await this.actor(authorization);
    const note = required(content, 'Nội dung phản hồi', 10000);
    const ticket = await this.ownedTicket(user, id);
    return this.call('shipment', `/cskh/tickets/${encodeURIComponent(ticket.id)}/notes`, {
      content: note, author: user.displayName || user.username, authorRole: 'Khách hàng',
    });
  }

  async withdraw(authorization: string | undefined, id: string, reason?: unknown): Promise<unknown> {
    const user = await this.actor(authorization);
    let cleanReason: string | undefined;
    if (reason !== undefined && reason !== null && String(reason).trim() !== '') {
      if (typeof reason !== 'string' || reason.trim().length > 500) {
        throw new BadRequestException('Lý do rút khiếu nại không hợp lệ (tối đa 500 ký tự).');
      }
      cleanReason = reason.trim();
    }
    const ticket = await this.ownedTicket(user, id);
    return this.call('shipment', `/cskh/tickets/${encodeURIComponent(ticket.id)}/withdraw`, {
      customerUserId: user.id,
      customerPhone: user.phone,
      customerName: user.displayName || user.username,
      ...(cleanReason ? { reason: cleanReason } : {}),
    });
  }

  private async ownedTicket(user: Data, id: string): Promise<Data> {
    const ticket = await this.call('shipment', `/cskh/tickets/${encodeURIComponent(id)}`) as Data;
    const matchesUserId = Boolean(ticket.customerUserId && ticket.customerUserId === user.id);
    const matchesPhone = Boolean(normalizedPhone(ticket.customerPhone) && normalizedPhone(ticket.customerPhone) === user.phone);
    if (!matchesUserId && !matchesPhone) {
      throw new NotFoundException('Không tìm thấy phiếu khiếu nại.');
    }
    return ticket;
  }

  private async actor(authorization?: string): Promise<Data> {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException('Vui lòng đăng nhập để quản lý phiếu khiếu nại.');
    const session = await this.call('auth', '/auth/introspect', { accessToken: token }) as Data;
    if (!session.active || !session.user?.id) throw new UnauthorizedException('Phiên đăng nhập đã hết hạn.');
    if (!session.user.roles?.includes('CUSTOMER')) throw new ForbiddenException('Tài khoản không thuộc nhóm khách hàng.');
    const phone = normalizedPhone(session.user.phone || session.user.username);
    if (!phone) throw new BadRequestException('Tài khoản chưa có số điện thoại hợp lệ.');
    return { ...session.user, phone };
  }

  private async call(service: string, path: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(this.registry.resolveServiceUrl(service).replace(/\/+$/, '') + path, {
        method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000), redirect: 'error',
      });
    } catch { throw new ServiceUnavailableException('Chưa kết nối được hệ thống khiếu nại. Vui lòng thử lại.'); }
    const result = await response.json().catch(() => null) as Data | null;
    if (!response.ok) throw new HttpException(result?.message || 'Không xử lý được yêu cầu khiếu nại.', response.status);
    return result;
  }
}

function data(value: unknown): Data { return value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {}; }
function required(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new BadRequestException(`${label} không hợp lệ (tối đa ${max} ký tự).`);
  return value.trim();
}
function normalizedPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const phone = value.replace(/\D/g, '').replace(/^84(?=\d{9}$)/, '0');
  return /^0\d{9}$/.test(phone) ? phone : null;
}
