import { apiClient } from '../client';
import {
  normalizeMediaPublicUrl,
  cleanCustomerNote,
  extractProofImageFromEvent,
  isPickupTimelineEvent,
  isDeliveryTimelineEvent,
} from '../../utils/trackingUtils';
import {
  resolveOrderPayment,
  type PayerType,
  type ShippingPaymentMethod,
  type ShippingPaymentStatus,
} from '../../utils/shippingPayment';

export interface TimelineEventResponse {
  id: string;
  eventId?: string;
  eventTypeCode?: string;
  eventType?: string;
  eventSource?: string;
  actor?: string | null;
  locationCode?: string | null;
  locationText?: string | null;
  statusAfterEventCode?: string | null;
  statusAfterEvent?: string | null;
  occurredAt: string;
  note?: string | null;
  metadata?: Record<string, any> | null;
  photoUrl?: string | null;
  proofImageUrl?: string | null;
}

export interface TrackingCurrentResponse {
  shipmentCode: string;
  currentStatusCode?: string | null;
  currentStatus?: string | null;
  currentLocationCode?: string | null;
  currentLocationText?: string | null;
  lastEventTypeCode?: string | null;
  lastEventType?: string | null;
  lastEventAt?: string | null;
  updatedAt?: string | null;
}

export interface PublicContactView {
  name: string | null;
  phone: string | null;
  address: string | null;
  addressDetail: string | null;
  ward: string | null;
  district: string | null;
  province: string | null;
  region: string | null;
  hubCode: string | null;
}

export interface PublicOrderView {
  code: string;
  statusCode: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  sender: PublicContactView;
  receiver: PublicContactView;
  package: {
    itemType: string | null;
    weightKg: number | null;
    dimensionsCm: {
      length: number | null;
      width: number | null;
      height: number | null;
    };
    declaredValue: number | null;
  };
  serviceType: string | null;
  codAmount: number | null;
  estimatedFee: number | null;
  payerType?: PayerType;
  shippingPaymentMethod?: ShippingPaymentMethod | null;
  shippingPaymentStatus?: ShippingPaymentStatus;
  shippingPaidAt?: string | null;
  shippingPaymentRef?: string | null;
  receiverPayableAmount?: number;
  currency: string | null;
  deliveryNote: string | null;
  source: string | null;
  routing: {
    originHubCode: string | null;
    destinationHubCode: string | null;
  };
}

export interface GpsPositionView {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  capturedAt?: string | null;
  source?: string | null;
}

export interface PublicProofPhotosView {
  pickupPhotoUrl?: string | null;
  pickupOccurredAt?: string | null;
  pickupLocation?: string | null;
  deliveryPhotoUrl?: string | null;
  deliveryOccurredAt?: string | null;
  deliveryLocation?: string | null;
}

export interface UnifiedTrackingResponse {
  shipmentCode: string;
  current: TrackingCurrentResponse | null;
  timeline: TimelineEventResponse[];
  order?: PublicOrderView | null;
  gpsPosition?: GpsPositionView | null;
  requiresReceiverPhone?: boolean;
  proofPhotos?: PublicProofPhotosView | null;
}

export const trackingApi = {
  getTracking: async (
    shipmentCode: string,
    accessToken?: string | null,
    receiverPhone?: string,
  ): Promise<UnifiedTrackingResponse> => {
    const code = encodeURIComponent(shipmentCode.trim().toUpperCase());
    const phoneParam = receiverPhone?.trim() ? `?receiverPhone=${encodeURIComponent(receiverPhone.trim())}` : '';

    if (!accessToken) {
      // Public / Guest tracking endpoint (strict security)
      try {
        const publicData = await apiClient<any>(`/public/tracking/public/track/${code}${phoneParam}`, {
          method: 'GET',
        });

        let gpsPosition: GpsPositionView | null = null;
        try {
          gpsPosition = await apiClient<GpsPositionView>(`/public/scan/locations/${code}/latest-position`, {
            method: 'GET',
          });
        } catch {
          // GPS is optional
        }

        const rawTimeline: any[] = Array.isArray(publicData.timeline) ? publicData.timeline : [];
        let pickupPhotoUrl = publicData.proofPhotos?.pickupPhotoUrl || null;
        let deliveryPhotoUrl = publicData.proofPhotos?.deliveryPhotoUrl || null;
        let pickupOccurredAt = publicData.proofPhotos?.pickupOccurredAt || null;
        let deliveryOccurredAt = publicData.proofPhotos?.deliveryOccurredAt || null;
        let pickupLocation = publicData.proofPhotos?.pickupLocation || null;
        let deliveryLocation = publicData.proofPhotos?.deliveryLocation || null;

        const processedTimeline: TimelineEventResponse[] = rawTimeline.map((ev, idx) => {
          let proof = extractProofImageFromEvent(ev);
          if (!proof && idx === rawTimeline.length - 1 && publicData.order?.metadata?.podImageUrl) {
            proof = publicData.order.metadata.podImageUrl;
          }
          if (!proof) {
            if (isDeliveryTimelineEvent(ev) && deliveryPhotoUrl) {
              proof = deliveryPhotoUrl;
            } else if (isPickupTimelineEvent(ev) && pickupPhotoUrl) {
              proof = pickupPhotoUrl;
            }
          }
          const normalizedProof = normalizeMediaPublicUrl(proof) ?? null;

          if (normalizedProof) {
            if (isDeliveryTimelineEvent(ev)) {
              if (!deliveryPhotoUrl) deliveryPhotoUrl = normalizedProof;
              if (!deliveryOccurredAt) deliveryOccurredAt = ev.occurredAt;
              if (!deliveryLocation) deliveryLocation = ev.locationText || ev.locationCode;
            } else if (isPickupTimelineEvent(ev)) {
              if (!pickupPhotoUrl) pickupPhotoUrl = normalizedProof;
              if (!pickupOccurredAt) pickupOccurredAt = ev.occurredAt;
              if (!pickupLocation) pickupLocation = ev.locationText || ev.locationCode;
            }
          }

          return {
            ...ev,
            actor: null, // Bảo mật thông tin nội bộ: không để lộ danh tính nhân viên cho khách hàng
            eventSource: 'Hệ thống Nexus',
            note: cleanCustomerNote(ev.note) ?? null,
            proofImageUrl: normalizedProof,
          };
        });

        // Backfill timeline events if pickup/delivery photos were found
        processedTimeline.forEach((ev) => {
          if (!ev.proofImageUrl) {
            if (isDeliveryTimelineEvent(ev) && deliveryPhotoUrl) {
              ev.proofImageUrl = deliveryPhotoUrl;
            } else if (isPickupTimelineEvent(ev) && pickupPhotoUrl) {
              ev.proofImageUrl = pickupPhotoUrl;
            }
          }
        });

        const current = publicData.current ? {
          ...publicData.current,
          currentStatus:
            publicData.current.currentStatusCode === 'TASK_ASSIGNED' || publicData.current.currentStatusCode === 'PICKUP_ASSIGNED'
              ? 'Chờ lấy hàng'
              : publicData.current.currentStatus,
        } : null;

        let order = publicData.order ?? null;
        if (order) {
          const resolvedPay = resolveOrderPayment(
            order,
            Number(order.estimatedFee || 0),
            Number(order.codAmount || 0),
          );
          order = {
            ...order,
            payerType: resolvedPay.payerType,
            shippingPaymentMethod: resolvedPay.shippingPaymentMethod,
            shippingPaymentStatus: resolvedPay.shippingPaymentStatus,
            shippingPaidAt: resolvedPay.shippingPaidAt,
            shippingPaymentRef: resolvedPay.shippingPaymentRef,
            receiverPayableAmount: resolvedPay.receiverPayableAmount,
          };
        }
        if (!order) {
          try {
            const directShipment = await apiClient<any>(`/public/shipment/shipments/${code}`, {
              method: 'GET',
            });
            if (directShipment) {
              const meta = directShipment.metadata || {};
              const p = meta.package || {};
              const s = meta.sender || {};
              const r = meta.receiver || {};
              const codAmount = Number(meta.codAmount ?? p.codAmount ?? directShipment.codAmount ?? 0);
              const resolvedPay = resolveOrderPayment(meta, Number(meta.estimatedFee || meta.shippingFee || 0), codAmount);
              order = {
                code: directShipment.code,
                statusCode: directShipment.currentStatus,
                createdAt: directShipment.createdAt,
                updatedAt: directShipment.updatedAt,
                sender: {
                  name: s.name ? `${s.name.slice(0, 1)}***` : null,
                  phone: s.phone ? `${s.phone.slice(0, 3)}****${s.phone.slice(-3)}` : null,
                  address: s.address || null,
                  addressDetail: s.addressDetail || null,
                  ward: s.ward || null,
                  district: s.district || null,
                  province: s.province || null,
                  region: s.region || null,
                  hubCode: s.hubCode || null,
                },
                receiver: {
                  name: r.name ? `${r.name.slice(0, 1)}***` : null,
                  phone: r.phone ? `${r.phone.slice(0, 3)}****${r.phone.slice(-3)}` : null,
                  address: r.address || null,
                  addressDetail: r.addressDetail || null,
                  ward: r.ward || null,
                  district: r.district || null,
                  province: r.province || null,
                  region: r.region || null,
                  hubCode: r.hubCode || null,
                },
                package: {
                  itemType: p.itemName || p.itemType || null,
                  weightKg: Number(p.weightKg) || null,
                  dimensionsCm: {
                    length: Number(p.dimensionsCm?.length) || null,
                    width: Number(p.dimensionsCm?.width) || null,
                    height: Number(p.dimensionsCm?.height) || null,
                  },
                  declaredValue: Number(p.declaredValue) || null,
                },
                serviceType: meta.service?.type || meta.serviceType || 'TIÊU CHUẨN',
                codAmount: resolvedPay.codAmount,
                estimatedFee: resolvedPay.shippingFee,
                payerType: resolvedPay.payerType,
                shippingPaymentMethod: resolvedPay.shippingPaymentMethod,
                shippingPaymentStatus: resolvedPay.shippingPaymentStatus,
                shippingPaidAt: resolvedPay.shippingPaidAt,
                shippingPaymentRef: resolvedPay.shippingPaymentRef,
                receiverPayableAmount: resolvedPay.receiverPayableAmount,
                currency: 'VND',
                deliveryNote: meta.deliveryNote || meta.notes || null,
                source: 'PUBLIC_PORTAL',
                routing: {
                  originHubCode: s.hubCode || null,
                  destinationHubCode: r.hubCode || null,
                },
              };
            }
          } catch {
            // Silently continue
          }
        }

        return {
          shipmentCode,
          current,
          timeline: processedTimeline,
          order,
          gpsPosition,
          requiresReceiverPhone: !receiverPhone?.trim(),
          proofPhotos: {
            pickupPhotoUrl,
            pickupOccurredAt,
            pickupLocation,
            deliveryPhotoUrl,
            deliveryOccurredAt,
            deliveryLocation,
          },
        };
      } catch (err: any) {
        // Fallback: If public track fails, try fetching public shipment data directly
        try {
          const directShipment = await apiClient<any>(`/public/shipment/shipments/${code}`, {
            method: 'GET',
          });
          if (directShipment) {
            const meta = directShipment.metadata || {};
            const p = meta.package || {};
            const s = meta.sender || {};
            const r = meta.receiver || {};
            const codAmount = Number(meta.codAmount ?? p.codAmount ?? directShipment.codAmount ?? 0);
            const resolvedPay = resolveOrderPayment(meta, Number(meta.estimatedFee || meta.shippingFee || 0), codAmount);
            return {
              shipmentCode,
              current: {
                shipmentCode,
                currentStatusCode: directShipment.currentStatus,
                currentStatus: directShipment.currentStatus === 'TASK_ASSIGNED' ? 'Chờ lấy hàng' : directShipment.currentStatus,
              },
              timeline: [],
              order: {
                code: directShipment.code,
                statusCode: directShipment.currentStatus,
                createdAt: directShipment.createdAt,
                updatedAt: directShipment.updatedAt,
                sender: {
                  name: s.name ? `${s.name.slice(0, 1)}***` : null,
                  phone: s.phone ? `${s.phone.slice(0, 3)}****${s.phone.slice(-3)}` : null,
                  address: s.address || null,
                  addressDetail: s.addressDetail || null,
                  ward: s.ward || null,
                  district: s.district || null,
                  province: s.province || null,
                  region: s.region || null,
                  hubCode: s.hubCode || null,
                },
                receiver: {
                  name: r.name ? `${r.name.slice(0, 1)}***` : null,
                  phone: r.phone ? `${r.phone.slice(0, 3)}****${r.phone.slice(-3)}` : null,
                  address: r.address || null,
                  addressDetail: r.addressDetail || null,
                  ward: r.ward || null,
                  district: r.district || null,
                  province: r.province || null,
                  region: r.region || null,
                  hubCode: r.hubCode || null,
                },
                package: {
                  itemType: p.itemName || p.itemType || null,
                  weightKg: Number(p.weightKg) || null,
                  dimensionsCm: {
                    length: Number(p.dimensionsCm?.length) || null,
                    width: Number(p.dimensionsCm?.width) || null,
                    height: Number(p.dimensionsCm?.height) || null,
                  },
                  declaredValue: Number(p.declaredValue) || null,
                },
                serviceType: meta.service?.type || meta.serviceType || 'TIÊU CHUẨN',
                codAmount: resolvedPay.codAmount,
                estimatedFee: resolvedPay.shippingFee,
                payerType: resolvedPay.payerType,
                shippingPaymentMethod: resolvedPay.shippingPaymentMethod,
                shippingPaymentStatus: resolvedPay.shippingPaymentStatus,
                shippingPaidAt: resolvedPay.shippingPaidAt,
                shippingPaymentRef: resolvedPay.shippingPaymentRef,
                receiverPayableAmount: resolvedPay.receiverPayableAmount,
                currency: 'VND',
                deliveryNote: meta.deliveryNote || meta.notes || null,
                source: 'PUBLIC_PORTAL',
                routing: {
                  originHubCode: s.hubCode || null,
                  destinationHubCode: r.hubCode || null,
                },
              },
              requiresReceiverPhone: !receiverPhone?.trim(),
              proofPhotos: {
                pickupPhotoUrl: normalizeMediaPublicUrl(meta.pickupPhotoUrl || meta.pickupProofUrl) ?? null,
                deliveryPhotoUrl: normalizeMediaPublicUrl(meta.podImageUrl || meta.proofImageUrl || meta.deliveryPhotoUrl) ?? null,
              },
            };
          }
        } catch {
          // Continue to error check
        }
        if (
          err?.status === 400 ||
          err?.status === 403 ||
          err?.message?.includes('receiver phone') ||
          err?.message?.includes('số điện thoại')
        ) {
          return {
            shipmentCode,
            current: null,
            timeline: [],
            requiresReceiverPhone: true,
          };
        }
        throw err;
      }
    }

    // Logged-in Customer tracking endpoints
    const [timelineRes, currentRes, shipmentRes] = await Promise.allSettled([
      apiClient<any>(`/customer/tracking/tracking/${code}/timeline`, { method: 'GET', accessToken }),
      apiClient<any>(`/customer/tracking/tracking/${code}/current`, { method: 'GET', accessToken }),
      apiClient<any>(`/customer/shipment/shipments/${code}`, { method: 'GET', accessToken }),
    ]);

    const rawTimeline: any[] = timelineRes.status === 'fulfilled' && Array.isArray(timelineRes.value) ? timelineRes.value : [];
    const current = currentRes.status === 'fulfilled' ? currentRes.value : null;
    const shipmentData = shipmentRes.status === 'fulfilled' ? shipmentRes.value : null;

    let order: PublicOrderView | null = null;
    if (shipmentData) {
      const meta = shipmentData.metadata || {};
      const s = meta.sender || {};
      const r = meta.receiver || {};
      const p = meta.package || {};
      const resolvedPay = resolveOrderPayment(
        meta,
        Number(meta.estimatedFee || meta.shippingFee || meta.service?.fee || 0),
        Number(meta.codAmount || p.codAmount || 0),
      );
      order = {
        code: shipmentData.code,
        statusCode: shipmentData.currentStatus,
        createdAt: shipmentData.createdAt,
        updatedAt: shipmentData.updatedAt,
        sender: {
          name: s.name || null,
          phone: s.phone || null,
          address: s.address || null,
          addressDetail: s.addressDetail || null,
          ward: s.ward || null,
          district: s.district || null,
          province: s.province || null,
          region: s.region || null,
          hubCode: s.hubCode || null,
        },
        receiver: {
          name: r.name || null,
          phone: r.phone || null,
          address: r.address || null,
          addressDetail: r.addressDetail || null,
          ward: r.ward || null,
          district: r.district || null,
          province: r.province || null,
          region: r.region || null,
          hubCode: r.hubCode || null,
        },
        package: {
          itemType: p.itemName || p.itemType || null,
          weightKg: Number(p.weightKg) || null,
          dimensionsCm: {
            length: Number(p.dimensionsCm?.length) || null,
            width: Number(p.dimensionsCm?.width) || null,
            height: Number(p.dimensionsCm?.height) || null,
          },
          declaredValue: Number(p.declaredValue) || null,
        },
        serviceType: meta.service?.type || meta.serviceType || 'TIÊU CHUẨN',
        codAmount: resolvedPay.codAmount,
        estimatedFee: resolvedPay.shippingFee,
        payerType: resolvedPay.payerType,
        shippingPaymentMethod: resolvedPay.shippingPaymentMethod,
        shippingPaymentStatus: resolvedPay.shippingPaymentStatus,
        shippingPaidAt: resolvedPay.shippingPaidAt,
        shippingPaymentRef: resolvedPay.shippingPaymentRef,
        receiverPayableAmount: resolvedPay.receiverPayableAmount,
        currency: 'VND',
        deliveryNote: meta.deliveryNote || meta.notes || null,
        source: 'CUSTOMER_PORTAL',
        routing: {
          originHubCode: s.hubCode || null,
          destinationHubCode: r.hubCode || null,
        },
      };
    }

    let gpsPosition: GpsPositionView | null = null;
    try {
      gpsPosition = await apiClient<GpsPositionView>(`/public/scan/locations/${code}/latest-position`, {
        method: 'GET',
      });
    } catch {
      // Optional
    }

    let pickupPhotoUrl: string | null = null;
    let deliveryPhotoUrl: string | null = null;
    let pickupOccurredAt: string | null = null;
    let deliveryOccurredAt: string | null = null;
    let pickupLocation: string | null = null;
    let deliveryLocation: string | null = null;

    if (shipmentData?.metadata?.podImageUrl) {
      deliveryPhotoUrl = normalizeMediaPublicUrl(shipmentData.metadata.podImageUrl) ?? null;
    }
    if (shipmentData?.metadata?.pickupPhotoUrl) {
      pickupPhotoUrl = normalizeMediaPublicUrl(shipmentData.metadata.pickupPhotoUrl) ?? null;
    }

    const processedTimeline: TimelineEventResponse[] = rawTimeline.map((ev, idx) => {
      let proof = extractProofImageFromEvent(ev);
      if (!proof && idx === rawTimeline.length - 1 && shipmentData?.metadata?.podImageUrl) {
        proof = shipmentData.metadata.podImageUrl;
      }
      if (!proof) {
        if (isDeliveryTimelineEvent(ev) && deliveryPhotoUrl) {
          proof = deliveryPhotoUrl;
        } else if (isPickupTimelineEvent(ev) && pickupPhotoUrl) {
          proof = pickupPhotoUrl;
        }
      }
      const normalizedProof = normalizeMediaPublicUrl(proof) ?? null;

      if (normalizedProof) {
        if (isDeliveryTimelineEvent(ev)) {
          if (!deliveryPhotoUrl) deliveryPhotoUrl = normalizedProof;
          if (!deliveryOccurredAt) deliveryOccurredAt = ev.occurredAt;
          if (!deliveryLocation) deliveryLocation = ev.locationText || ev.locationCode;
        } else if (isPickupTimelineEvent(ev)) {
          if (!pickupPhotoUrl) pickupPhotoUrl = normalizedProof;
          if (!pickupOccurredAt) pickupOccurredAt = ev.occurredAt;
          if (!pickupLocation) pickupLocation = ev.locationText || ev.locationCode;
        }
      }

      return {
        ...ev,
        actor: null, // Bảo mật thông tin nội bộ: không để lộ danh tính nhân viên cho khách hàng
        eventSource: 'Hệ thống Nexus',
        note: cleanCustomerNote(ev.note) ?? null,
        proofImageUrl: normalizedProof,
      };
    });

    processedTimeline.forEach((ev) => {
      if (!ev.proofImageUrl) {
        if (isDeliveryTimelineEvent(ev) && deliveryPhotoUrl) {
          ev.proofImageUrl = deliveryPhotoUrl;
        } else if (isPickupTimelineEvent(ev) && pickupPhotoUrl) {
          ev.proofImageUrl = pickupPhotoUrl;
        }
      }
    });

    const normalizedCurrent = current ? {
      ...current,
      currentStatus:
        current.currentStatusCode === 'TASK_ASSIGNED' || current.currentStatusCode === 'PICKUP_ASSIGNED'
          ? 'Chờ lấy hàng'
          : current.currentStatus,
    } : null;

    return {
      shipmentCode,
      current: normalizedCurrent,
      timeline: processedTimeline,
      order,
      gpsPosition,
      requiresReceiverPhone: false,
      proofPhotos: {
        pickupPhotoUrl,
        pickupOccurredAt,
        pickupLocation,
        deliveryPhotoUrl,
        deliveryOccurredAt,
        deliveryLocation,
      },
    };
  },
};
