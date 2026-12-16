import { Injectable, Logger } from '@nestjs/common';

import { ServiceRegistryClient } from '../../infrastructure/clients/service-registry.client';

type JsonRecord = Record<string, unknown>;
type TaskType = 'PICKUP' | 'DELIVERY';

export interface ShipmentCourierView {
  courierId: string;
  name: string | null;
  phone: string | null;
  taskId: string;
  taskType: TaskType;
  taskStatus: 'ASSIGNED' | 'COMPLETED';
  assignedAt: string;
  profileStatus: 'AVAILABLE' | 'NOT_FOUND' | 'UNAVAILABLE';
}

export interface ShipmentCouriersView {
  status: 'AVAILABLE' | 'UNAVAILABLE';
  pickup: ShipmentCourierView | null;
  delivery: ShipmentCourierView | null;
}

const BATCH_SIZE = 100;
const MAX_SHIPMENTS = 500;
const REQUEST_TIMEOUT_MS = 2500;
const PROFILE_TTL_MS = 30_000;

/** Adds contact details only to shipment responses already authorized upstream. */
@Injectable()
export class ShipmentCouriersService {
  private readonly logger = new Logger(ShipmentCouriersService.name);
  private profiles: Map<string, JsonRecord> | null = null;
  private profilesExpireAt = 0;
  private profilesLoading: Promise<Map<string, JsonRecord>> | null = null;
  private profilesRetryAt = 0;

  constructor(private readonly registry: ServiceRegistryClient) {}

  async enrich(payload: unknown, accessToken: string): Promise<unknown> {
    const envelope = record(payload);
    const candidates = Array.isArray(payload) ? payload : Array.isArray(envelope?.items) ? envelope.items : [payload];
    const shipments = candidates.map(record).filter((item): item is JsonRecord =>
      Boolean(item && text(item.code) && text(item.id) && 'metadata' in item),
    );
    if (!shipments.length) return payload;

    // Resolve identity independently of caller-supplied headers, including in dev mode.
    let actor: JsonRecord | null = null;
    try {
      if (accessToken) {
        const session = record(await this.get('auth', '/auth/introspect', { accessToken }));
        const user = record(session?.user);
        if (session?.active === true && Array.isArray(user?.roles) && user.roles.includes('CUSTOMER')) actor = user;
      }
    } catch {
      this.logger.warn('Shipment courier contact authorization unavailable.');
    }
    const authorized = actor ? shipments.filter((shipment) => ownsShipment(shipment, actor!)) : [];
    const codes = Array.from(new Set(authorized.map((shipment) => text(shipment.code)!)));
    const views = new Map<string, ShipmentCouriersView>();
    // Limit work on unpaginated legacy responses; never invent a contact for omitted orders.
    const batches: string[][] = [];
    for (let offset = 0; offset < Math.min(codes.length, MAX_SHIPMENTS); offset += BATCH_SIZE) {
      batches.push(codes.slice(offset, Math.min(offset + BATCH_SIZE, MAX_SHIPMENTS)));
    }
    for (let offset = 0; offset < batches.length; offset += 3) {
      await Promise.all(batches.slice(offset, offset + 3).map(async (batch) => {
        try {
          const tasks = await this.get('dispatch', `/tasks?shipmentCodes=${encodeURIComponent(batch.join(','))}`);
          if (!Array.isArray(tasks)) throw new Error('Invalid dispatch response');
          for (const code of batch) {
            views.set(code, {
              status: 'AVAILABLE',
              pickup: selectCourier(tasks, code, 'PICKUP'),
              delivery: selectCourier(tasks, code, 'DELIVERY'),
            });
          }
        } catch {
          // A contact lookup must not prevent reading an order or restore stale metadata.
          this.logger.warn('Shipment courier assignment lookup unavailable.');
        }
      }));
    }

    const assignments = Array.from(views.values()).flatMap((view) => [view.pickup, view.delivery])
      .filter((view): view is ShipmentCourierView => view !== null);
    if (assignments.length) {
      let profiles: Map<string, JsonRecord> | null = null;
      try {
        profiles = await this.loadProfiles();
      } catch {
        this.logger.warn('Shipment courier profile lookup unavailable.');
      }
      for (const assignment of assignments) {
        const profile = profiles?.get(assignment.courierId);
        assignment.name = text(profile?.displayName);
        assignment.phone = contactPhone(profile?.phone);
        assignment.profileStatus = profiles === null ? 'UNAVAILABLE' : profile ? 'AVAILABLE' : 'NOT_FOUND';
      }
    }

    const enrichShipment = (value: unknown): unknown => {
      const shipment = record(value);
      if (!shipment || !shipments.includes(shipment)) return value;
      const courierAssignments = authorized.includes(shipment) ? views.get(text(shipment.code)!) ?? unavailable() : unavailable();
      // Keep the projection outside writable shipment metadata.
      return { ...shipment, courierAssignments };
    };
    if (Array.isArray(payload)) return payload.map(enrichShipment);
    if (Array.isArray(envelope?.items)) return { ...envelope, items: envelope.items.map(enrichShipment) };
    return enrichShipment(payload);
  }

  private async loadProfiles(): Promise<Map<string, JsonRecord>> {
    if (this.profiles && this.profilesExpireAt > Date.now()) return this.profiles;
    if (this.profilesLoading) return this.profilesLoading;
    if (this.profilesRetryAt > Date.now()) throw new Error('Profile lookup cooling down');

    this.profilesLoading = (async () => {
      try {
        const result = await this.get('auth', '/auth/users?roleGroup=SHIPPER');
        if (!Array.isArray(result)) throw new Error('Invalid courier profile response');
        const profiles = new Map<string, JsonRecord>();
        for (const value of result) {
          const user = record(value);
          const id = text(user?.username);
          if (id && Array.isArray(user?.roles) && user.roles.includes('COURIER')) {
            // Keep only public contact fields in the short-lived server-side cache.
            profiles.set(id, { displayName: text(user.displayName), phone: contactPhone(user.phone) });
          }
        }
        this.profiles = profiles;
        this.profilesExpireAt = Date.now() + PROFILE_TTL_MS;
        this.profilesRetryAt = 0;
        return profiles;
      } catch (error) {
        this.profiles = null;
        this.profilesExpireAt = 0;
        this.profilesRetryAt = Date.now() + 2000;
        throw error;
      } finally {
        this.profilesLoading = null;
      }
    })();
    return this.profilesLoading;
  }

  private async get(service: string, path: string, body?: unknown): Promise<unknown> {
    const base = this.registry.resolveServiceUrl(service).replace(/\/+$/, '');
    const response = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`Courier lookup upstream HTTP ${response.status}`);
    return response.json();
  }
}

function selectCourier(values: unknown[], shipmentCode: string, taskType: TaskType): ShipmentCourierView | null {
  const tasks = values.map(record).filter((task): task is JsonRecord =>
    Boolean(task && task.shipmentCode === shipmentCode && task.taskType === taskType),
  ).sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt) || String(b.id).localeCompare(String(a.id)));
  const task = tasks[0];
  if (!task || (task.status !== 'ASSIGNED' && task.status !== 'COMPLETED') || !text(task.id)) return null;
  const assignments = (Array.isArray(task.assignments) ? task.assignments : []).map(record)
    .filter((assignment): assignment is JsonRecord => Boolean(assignment && text(assignment.courierId)))
    .sort((a, b) => timestamp(b.assignedAt) - timestamp(a.assignedAt));
  const assignment = assignments.find((item) => item.unassignedAt === null)
    ?? (task.status === 'COMPLETED' ? assignments[0] : undefined);
  if (!assignment || !text(assignment.assignedAt)) return null;
  return {
    courierId: text(assignment.courierId)!,
    name: null,
    phone: null,
    taskId: text(task.id)!,
    taskType,
    taskStatus: task.status,
    assignedAt: text(assignment.assignedAt)!,
    profileStatus: 'UNAVAILABLE',
  };
}

function unavailable(): ShipmentCouriersView {
  return { status: 'UNAVAILABLE', pickup: null, delivery: null };
}

function ownsShipment(shipment: JsonRecord, actor: JsonRecord): boolean {
  if (text(shipment.createdByUserId) && shipment.createdByUserId === actor.id) return true;
  const phone = normalizedPhone(actor.phone);
  if (!phone) return false;
  const metadata = record(shipment.metadata);
  // Lists may include orders created by OPS on behalf of the sender.
  return [shipment.receiverPhone, record(metadata?.receiver)?.phone, record(metadata?.sender)?.phone]
    .some((candidate) => normalizedPhone(candidate) === phone);
}

function normalizedPhone(value: unknown): string | null {
  const phone = contactPhone(value);
  return phone?.replace(/^\+?84(?=\d{9}$)/, '0') ?? null;
}

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function timestamp(value: unknown): number {
  const parsed = Date.parse(text(value) ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function contactPhone(value: unknown): string | null {
  const phone = text(value)?.replace(/[\s().-]/g, '');
  return phone && /^\+?\d{8,15}$/.test(phone) ? phone : null;
}
