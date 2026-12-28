import { Alert, Linking } from 'react-native';

import type { ShipmentMetadata } from '../features/shipment/shipment.types';
import type { TaskType } from '../features/tasks/tasks.types';

export interface GeoCoordinate {
  latitude: number;
  longitude: number;
}

export interface NavigationDestination {
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  preferCoordinates?: boolean;
}

function readMetadataPath(
  metadata: ShipmentMetadata | null,
  path: string,
): unknown {
  if (!metadata) {
    return null;
  }

  const keys = path.split('.');
  let current: unknown = metadata;

  for (const key of keys) {
    if (!current || typeof current !== 'object' || !(key in current)) {
      return null;
    }

    current = (current as Record<string, unknown>)[key];
  }

  return current;
}

function readMetadataString(
  metadata: ShipmentMetadata | null,
  paths: string[],
): string | null {
  for (const path of paths) {
    const value = readMetadataPath(metadata, path);
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function readMetadataNumber(
  metadata: ShipmentMetadata | null,
  paths: string[],
): number | null {
  for (const path of paths) {
    const value = readMetadataPath(metadata, path);
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === 'string') {
      const parsed = Number(value.trim());
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return null;
}

function readCoordinateValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return null;
}

function normalizeCoordinate(input: {
  latitude: unknown;
  longitude: unknown;
}): GeoCoordinate | null {
  const latitude = readCoordinateValue(input.latitude);
  const longitude = readCoordinateValue(input.longitude);

  if (
    latitude === null ||
    longitude === null ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
  };
}

function readMetadataCoordinateObject(
  metadata: ShipmentMetadata | null,
  paths: string[],
): GeoCoordinate | null {
  for (const path of paths) {
    const value = readMetadataPath(metadata, path);

    if (typeof value === 'string') {
      const [latitude, longitude] = value.split(',').map((part) => part.trim());
      const coordinate = normalizeCoordinate({ latitude, longitude });
      if (coordinate) {
        return coordinate;
      }
    }

    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      const coordinate = normalizeCoordinate({
        latitude: record.latitude ?? record.lat,
        longitude: record.longitude ?? record.lng ?? record.lon,
      });
      if (coordinate) {
        return coordinate;
      }
    }
  }

  return null;
}

function resolveAddressPaths(taskType: TaskType): string[] {
  if (taskType === 'PICKUP') {
    return [
      'pickupAddress',
      'pickup.address',
      'pickup.location.address',
      'senderAddress',
      'sender.address',
      'merchant.address',
      'origin.address',
    ];
  }

  if (taskType === 'RETURN') {
    return [
      'returnAddress',
      'return.address',
      'return.location.address',
      'senderAddress',
      'sender.address',
      'pickupAddress',
      'pickup.address',
    ];
  }

  return [
    'deliveryAddress',
    'delivery.address',
    'delivery.location.address',
    'receiverAddress',
    'recipientAddress',
    'receiver.address',
    'recipient.address',
    'address',
  ];
}

function resolveCoordinateObjectPaths(taskType: TaskType): string[] {
  if (taskType === 'PICKUP') {
    return [
      'pickupCoordinate',
      'pickupCoordinates',
      'pickup.coordinate',
      'pickup.coordinates',
      'pickup.location',
      'pickup.location.coordinate',
      'pickup.location.coordinates',
      'sender.location',
      'sender.coordinate',
      'sender.coordinates',
      'origin.location',
      'origin.coordinate',
      'origin.coordinates',
    ];
  }

  if (taskType === 'RETURN') {
    return [
      'returnCoordinate',
      'returnCoordinates',
      'return.coordinate',
      'return.coordinates',
      'return.location',
      'return.location.coordinate',
      'return.location.coordinates',
      'sender.location',
      'sender.coordinate',
      'sender.coordinates',
      'pickup.location',
      'pickup.coordinate',
      'pickup.coordinates',
    ];
  }

  return [
    'deliveryCoordinate',
    'deliveryCoordinates',
    'delivery.coordinate',
    'delivery.coordinates',
    'delivery.location',
    'delivery.location.coordinate',
    'delivery.location.coordinates',
    'receiver.location',
    'receiver.coordinate',
    'receiver.coordinates',
    'recipient.location',
    'recipient.coordinate',
    'recipient.coordinates',
    'coordinate',
    'coordinates',
    'location',
  ];
}

function resolveLatitudePaths(taskType: TaskType): string[] {
  if (taskType === 'PICKUP') {
    return [
      'pickupLatitude',
      'pickupLat',
      'pickup.latitude',
      'pickup.lat',
      'pickup.location.latitude',
      'pickup.location.lat',
      'senderLatitude',
      'senderLat',
      'sender.latitude',
      'sender.lat',
      'sender.location.latitude',
      'sender.location.lat',
      'origin.latitude',
      'origin.lat',
    ];
  }

  if (taskType === 'RETURN') {
    return [
      'returnLatitude',
      'returnLat',
      'return.latitude',
      'return.lat',
      'return.location.latitude',
      'return.location.lat',
      'senderLatitude',
      'senderLat',
      'sender.latitude',
      'sender.lat',
      'pickupLatitude',
      'pickupLat',
    ];
  }

  return [
    'deliveryLatitude',
    'deliveryLat',
    'delivery.latitude',
    'delivery.lat',
    'delivery.location.latitude',
    'delivery.location.lat',
    'receiverLatitude',
    'receiverLat',
    'recipientLatitude',
    'recipientLat',
    'receiver.latitude',
    'receiver.lat',
    'recipient.latitude',
    'recipient.lat',
    'receiver.location.latitude',
    'receiver.location.lat',
    'recipient.location.latitude',
    'recipient.location.lat',
    'latitude',
    'lat',
  ];
}

function resolveLongitudePaths(taskType: TaskType): string[] {
  if (taskType === 'PICKUP') {
    return [
      'pickupLongitude',
      'pickupLng',
      'pickup.longitude',
      'pickup.lng',
      'pickup.location.longitude',
      'pickup.location.lng',
      'senderLongitude',
      'senderLng',
      'sender.longitude',
      'sender.lng',
      'sender.location.longitude',
      'sender.location.lng',
      'origin.longitude',
      'origin.lng',
    ];
  }

  if (taskType === 'RETURN') {
    return [
      'returnLongitude',
      'returnLng',
      'return.longitude',
      'return.lng',
      'return.location.longitude',
      'return.location.lng',
      'senderLongitude',
      'senderLng',
      'sender.longitude',
      'sender.lng',
      'pickupLongitude',
      'pickupLng',
    ];
  }

  return [
    'deliveryLongitude',
    'deliveryLng',
    'delivery.longitude',
    'delivery.lng',
    'delivery.location.longitude',
    'delivery.location.lng',
    'receiverLongitude',
    'receiverLng',
    'recipientLongitude',
    'recipientLng',
    'receiver.longitude',
    'receiver.lng',
    'recipient.longitude',
    'recipient.lng',
    'receiver.location.longitude',
    'receiver.location.lng',
    'recipient.location.longitude',
    'recipient.location.lng',
    'longitude',
    'lng',
  ];
}

function normalizeForAddressCompare(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isUsableAddress(value: string | null | undefined): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length < 3) {
    return false;
  }
  const norm = normalizeForAddressCompare(trimmed);
  return norm !== 'n a' && norm !== 'na' && norm !== 'chua co dia chi' && norm !== 'chua cap nhat';
}

function composeFullNavigationAddress(
  metadata: ShipmentMetadata | null,
  taskType: TaskType,
): string | null {
  const baseAddress = readMetadataString(metadata, resolveAddressPaths(taskType));

  const isPickupOrReturn = taskType === 'PICKUP' || taskType === 'RETURN';
  const detailAddress = readMetadataString(
    metadata,
    isPickupOrReturn
      ? ['sender.addressDetail', 'pickup.addressDetail', 'sender.rawAddress']
      : ['receiver.addressDetail', 'recipient.addressDetail', 'delivery.addressDetail', 'receiver.rawAddress'],
  );
  const ward = readMetadataString(
    metadata,
    isPickupOrReturn
      ? ['sender.ward', 'senderWard', 'pickup.ward']
      : ['receiver.ward', 'receiverWard', 'recipient.ward', 'delivery.ward'],
  );
  const district = readMetadataString(
    metadata,
    isPickupOrReturn
      ? ['sender.district', 'senderDistrict', 'pickup.district']
      : ['receiver.district', 'receiverDistrict', 'recipient.district', 'delivery.district'],
  );
  const province = readMetadataString(
    metadata,
    isPickupOrReturn
      ? ['sender.province', 'sender.city', 'senderProvince', 'senderCity', 'pickup.province']
      : ['receiver.province', 'receiver.city', 'receiverProvince', 'receiverCity', 'recipient.province', 'delivery.province'],
  );

  const primary = isUsableAddress(baseAddress)
    ? baseAddress
    : isUsableAddress(detailAddress)
      ? detailAddress
      : null;

  const parts: string[] = [];
  let combinedNormalized = '';

  const appendIfMissing = (segment: string | null) => {
    if (!isUsableAddress(segment)) {
      return;
    }
    const clean = segment.replace(/\s*,\s*/g, ', ').replace(/^,+|,+$/g, '').trim();
    if (!clean) {
      return;
    }
    const normSeg = normalizeForAddressCompare(clean);
    if (!normSeg) {
      return;
    }
    // Tránh lặp lại phường/quận/tỉnh nếu đã có trong chuỗi địa chỉ chính
    const strippedAdmin = normSeg.replace(/^(phuong|xa|thi tran|quan|huyen|thi xa|thanh pho|tp|tinh)\s+/, '');
    if (
      combinedNormalized &&
      (combinedNormalized.includes(normSeg) ||
        (strippedAdmin.length >= 3 && combinedNormalized.includes(strippedAdmin)))
    ) {
      return;
    }
    parts.push(clean);
    combinedNormalized = `${combinedNormalized} ${normSeg}`.trim();
  };

  appendIfMissing(primary);
  appendIfMissing(ward);
  appendIfMissing(district);
  appendIfMissing(province);

  return parts.length > 0 ? parts.join(', ') : null;
}

export function formatGoogleMapsAddressQuery(address: string | null | undefined): string | null {
  if (!isUsableAddress(address)) {
    return null;
  }
  const cleaned = address
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/,+/g, ',')
    .replace(/^,\s*|,\s*$/g, '')
    .trim();

  if (!cleaned) {
    return null;
  }

  const norm = normalizeForAddressCompare(cleaned);
  if (norm.includes('viet nam') || norm.includes('vietnam')) {
    return cleaned;
  }

  return `${cleaned}, Việt Nam`;
}

export function resolveShipmentNavigationDestination(input: {
  taskType: TaskType;
  metadata: ShipmentMetadata | null;
}): NavigationDestination | null {
  const address = composeFullNavigationAddress(input.metadata, input.taskType);
  const objectCoordinate = readMetadataCoordinateObject(
    input.metadata,
    resolveCoordinateObjectPaths(input.taskType),
  );
  const coordinate =
    objectCoordinate ??
    normalizeCoordinate({
      latitude: readMetadataNumber(
        input.metadata,
        resolveLatitudePaths(input.taskType),
      ),
      longitude: readMetadataNumber(
        input.metadata,
        resolveLongitudePaths(input.taskType),
      ),
    });

  if (coordinate) {
    return {
      address,
      latitude: coordinate.latitude,
      longitude: coordinate.longitude,
    };
  }

  if (address) {
    return { address, latitude: null, longitude: null };
  }

  return null;
}

export async function openGoogleMapsDirections(
  destination: NavigationDestination | null,
): Promise<void> {
  if (!destination) {
    Alert.alert(
      'Chưa có điểm đến',
      'Đơn hàng chưa có địa chỉ hoặc tọa độ để mở chỉ đường.',
    );
    return;
  }

  const formattedAddress = formatGoogleMapsAddressQuery(destination.address);
  const coordinateQuery =
    destination.latitude !== null && destination.longitude !== null
      ? `${destination.latitude},${destination.longitude}`
      : null;

  // Ưu tiên địa chỉ thực tế ghi trên đơn hàng để Google Maps định vị đúng số nhà/tên đường,
  // tránh bị lệch về tọa độ tâm bưu cục/phường fallback. Chỉ dùng tọa độ khi không có địa chỉ
  // hoặc khi màn hình chủ động yêu cầu (ví dụ: mở tâm vùng tuyến phụ trách).
  const destinationQuery = destination.preferCoordinates
    ? (coordinateQuery ?? formattedAddress)
    : (formattedAddress ?? coordinateQuery);

  if (!destinationQuery) {
    Alert.alert(
      'Chưa có điểm đến',
      'Đơn hàng chưa có địa chỉ hoặc tọa độ để mở chỉ đường.',
    );
    return;
  }

  const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    destinationQuery,
  )}&travelmode=driving`;

  try {
    await Linking.openURL(url);
  } catch (error) {
    Alert.alert(
      'Không thể mở chỉ đường',
      error instanceof Error
        ? error.message
        : 'Không thể mở Google Maps cho điểm đến này.',
    );
  }
}
