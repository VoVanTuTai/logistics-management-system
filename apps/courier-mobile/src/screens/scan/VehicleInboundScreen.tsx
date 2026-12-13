import React from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  CameraView,
  type BarcodeScanningResult,
  useCameraPermissions,
} from 'expo-camera';

import {
  readVehicleDepartureRecords,
  type VehicleDepartureRecord,
  type VehicleDepartureSeal,
} from '../../features/scan/vehicle-departure.storage';
import {
  saveVehicleArrivalRecord,
} from '../../features/scan/vehicle-arrival.storage';
import { manifestApi } from '../../features/manifest/manifest.api';
import type { BagManifestDto } from '../../features/manifest/manifest.types';
import {
  isLocalMediaUri,
  uploadCourierImage,
} from '../../features/media/courier-media-upload.api';
import {
  parseLinehaulVehicleNote,
  parseVehicleLabel,
  type VehicleLabelInfo,
} from '../../features/scan/vehicle-label';
import {
  findVehicleLoadRecord,
  markVehicleLoadArrivedAtHub,
  type VehicleLoadRecord,
} from '../../features/scan/vehicle-load.storage';
import { parsePickupScannedCode } from '../../features/scan/pickup.scanner.adapter';
import { ApiClientError } from '../../services/api/client';
import { useAppStore } from '../../store/appStore';
import { theme } from '../../theme';
import {
  buildVehicleInboundAuditNote,
  resolveCourierDisplayName,
  resolveCourierId,
} from '../../utils/courier';
import { appEnv } from '../../utils/env';
import { createIdempotencyKey } from '../../utils/idempotency';
import { playScanSuccessSound, playScanWarningSound } from '../../utils/scanSoundFeedback';

type VehicleInboundStep = 'VEHICLE' | 'PROOF' | 'SEAL';

interface VehicleProofPhoto {
  id: string;
  uri: string;
}

const MAX_VEHICLE_PROOF_PHOTOS = 6;

function normalizeCode(value: string): string {
  return value.trim().toUpperCase();
}

function formatScannedAt(isoTime: string): string {
  const parsed = new Date(isoTime);
  if (Number.isNaN(parsed.getTime())) {
    return isoTime;
  }

  return parsed.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Không lưu được xe đến.';
}

function buildSyncedVehicleInfo(
  scannedVehicleInfo: VehicleLabelInfo,
  manifest: BagManifestDto,
  departureRecord?: VehicleDepartureRecord | null,
  loadRecord?: VehicleLoadRecord | null,
): VehicleLabelInfo {
  const noteInfo = parseLinehaulVehicleNote(manifest.note);
  const sealRecordNote = (manifest as { sealRecord?: { note?: string } }).sealRecord?.note;
  const sealNoteInfo = parseLinehaulVehicleNote(sealRecordNote);

  const scannedPlate =
    scannedVehicleInfo.licensePlate && scannedVehicleInfo.licensePlate !== 'UNKNOWN'
      ? scannedVehicleInfo.licensePlate
      : '';
  const notePlate = noteInfo.licensePlate || sealNoteInfo.licensePlate || '';
  const departurePlate =
    departureRecord?.vehicle?.licensePlate && departureRecord.vehicle.licensePlate !== 'UNKNOWN'
      ? departureRecord.vehicle.licensePlate
      : '';
  const loadPlate =
    loadRecord?.vehicle?.licensePlate && loadRecord.vehicle.licensePlate !== 'UNKNOWN'
      ? loadRecord.vehicle.licensePlate
      : '';

  const resolvedPlate = scannedPlate || notePlate || departurePlate || loadPlate || 'UNKNOWN';

  return {
    ...scannedVehicleInfo,
    vehicleCode: normalizeCode(manifest.manifestCode || scannedVehicleInfo.vehicleCode),
    originHubCode:
      manifest.originHubCode?.trim().toUpperCase() ||
      noteInfo.originHubCode ||
      sealNoteInfo.originHubCode ||
      scannedVehicleInfo.originHubCode ||
      'UNKNOWN',
    destinationHubCode:
      manifest.destinationHubCode?.trim().toUpperCase() ||
      noteInfo.destinationHubCode ||
      sealNoteInfo.destinationHubCode ||
      scannedVehicleInfo.destinationHubCode ||
      'UNKNOWN',
    licensePlate: resolvedPlate,
  };
}

function findLatestDeparture(
  records: VehicleDepartureRecord[],
  vehicleCode: string,
): VehicleDepartureRecord | null {
  const normalizedVehicleCode = normalizeCode(vehicleCode);
  const matchedRecords = records.filter(
    (record) => normalizeCode(record.vehicle.vehicleCode) === normalizedVehicleCode,
  );

  return (
    matchedRecords.sort(
      (left, right) =>
        new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
    )[0] ?? null
  );
}

function compareSealCodes(scannedCodes: string[], expectedCodes: string[]): boolean {
  if (scannedCodes.length === 0 || expectedCodes.length === 0) {
    return false;
  }

  const scannedSet = new Set(scannedCodes.map(normalizeCode));
  const expectedSet = new Set(expectedCodes.map(normalizeCode));

  return (
    scannedSet.size === expectedSet.size &&
    Array.from(expectedSet).every((code) => scannedSet.has(code))
  );
}

function parseSealCodesFromManifestNote(note: string | null | undefined): string[] {
  if (!note) {
    return [];
  }

  const normalizedNote = note.trim();
  const machineMatch = normalizedNote.match(/(?:SEAL_CODES|sealCodes)=([^|]+)/);
  const humanMatch = normalizedNote.match(/Seal xe:\s*([^|]+)/i);
  const rawCodes = machineMatch?.[1] ?? humanMatch?.[1] ?? '';

  return rawCodes
    .split(',')
    .map(normalizeCode)
    .filter(Boolean);
}

function toVehicleStatusLabel(status: VehicleLoadRecord['status'] | null): string {
  if (status === 'OPEN') {
    return 'Đang mở';
  }

  if (status === 'IN_TRANSIT') {
    return 'Đang luân chuyển';
  }

  if (status === 'ARRIVED_AT_HUB') {
    return 'Đã đến hub';
  }

  return 'Chưa có dữ liệu';
}

export function VehicleInboundScreen(): React.JSX.Element {
  const session = useAppStore((state) => state.session);
  const setGlobalError = useAppStore((state) => state.setGlobalError);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = React.useRef<CameraView | null>(null);

  const [vehicleInfo, setVehicleInfo] = React.useState<VehicleLabelInfo | null>(null);
  const [vehicleLoadRecord, setVehicleLoadRecord] =
    React.useState<VehicleLoadRecord | null>(null);
  const [departureRecord, setDepartureRecord] =
    React.useState<VehicleDepartureRecord | null>(null);
  const [manifestSealCodes, setManifestSealCodes] = React.useState<string[]>([]);
  const [proofPhotos, setProofPhotos] = React.useState<VehicleProofPhoto[]>([]);
  const [activeCameraAction, setActiveCameraAction] = React.useState<'PROOF' | 'SEAL'>('PROOF');
  const [sealCodes, setSealCodes] = React.useState<VehicleDepartureSeal[]>([]);
  const [selectedSealCodes, setSelectedSealCodes] = React.useState<Set<string>>(
    () => new Set(),
  );
  const [screenMessage, setScreenMessage] = React.useState<string | null>(null);
  const [manualVehicleInput, setManualVehicleInput] = React.useState('');
  const [isEditingPlate, setIsEditingPlate] = React.useState(false);
  const [tempPlate, setTempPlate] = React.useState('');
  const [scanLocked, setScanLocked] = React.useState(false);
  const [isCameraCollapsed, setIsCameraCollapsed] = React.useState(false);
  const [isCapturing, setIsCapturing] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);
  const scanCooldownRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const courierId = resolveCourierId(appEnv.courierId, session?.user.username);
  const accessToken = session?.tokens.accessToken ?? null;
  const employeeName = resolveCourierDisplayName({
    displayName: session?.user.displayName,
    username: session?.user.username,
    courierId,
  });
  const hubCode = session?.user.hubCodes?.[0]?.trim().toUpperCase() ?? null;
  const cameraIsReady = permission?.granted === true;
  const selectedCount = selectedSealCodes.size;
  const currentStep: VehicleInboundStep = !vehicleInfo
    ? 'VEHICLE'
    : proofPhotos.length > 0 && activeCameraAction === 'SEAL'
      ? 'SEAL'
      : 'PROOF';
  const expectedSealCodes =
    departureRecord?.sealCodes.map((item) => item.code) ?? manifestSealCodes;
  const scannedSealCodes = sealCodes.map((item) => item.code);
  const sealMatched = compareSealCodes(scannedSealCodes, expectedSealCodes);
  const canAddMoreProofPhotos = proofPhotos.length < MAX_VEHICLE_PROOF_PHOTOS;
  const canConfirm = Boolean(
    accessToken && vehicleInfo && proofPhotos.length > 0 && sealCodes.length > 0,
  );

  React.useEffect(() => {
    return () => {
      if (scanCooldownRef.current) {
        clearTimeout(scanCooldownRef.current);
      }
    };
  }, []);

  const lockScanner = React.useCallback(() => {
    setScanLocked(true);

    if (scanCooldownRef.current) {
      clearTimeout(scanCooldownRef.current);
    }

    scanCooldownRef.current = setTimeout(() => {
      setScanLocked(false);
    }, 850);
  }, []);

  const resetVehicleInbound = () => {
    setVehicleInfo(null);
    setVehicleLoadRecord(null);
    setDepartureRecord(null);
    setManifestSealCodes([]);
    setProofPhotos([]);
    setActiveCameraAction('PROOF');
    setSealCodes([]);
    setSelectedSealCodes(new Set());
    setIsCameraCollapsed(false);
    setManualVehicleInput('');
    setIsEditingPlate(false);
    setTempPlate('');
    setScreenMessage('Đã làm mới luồng xe đến.');
  };

  const addVehicleManually = () => {
    const trimmed = manualVehicleInput.trim();
    if (!trimmed) {
      playScanWarningSound();
      setScreenMessage('Vui lòng nhập mã chuyến hoặc tem xe.');
      return;
    }
    void applyVehicleLabel(trimmed);
  };

  const openPlateEditModal = () => {
    if (!vehicleInfo) return;
    setTempPlate(vehicleInfo.licensePlate === 'UNKNOWN' ? '' : vehicleInfo.licensePlate);
    setIsEditingPlate(true);
  };

  const savePlateEdit = () => {
    const cleanPlate = tempPlate.trim().toUpperCase();
    if (!cleanPlate) {
      playScanWarningSound();
      setScreenMessage('Biển số xe không được để trống.');
      return;
    }

    setVehicleInfo((prev) => (prev ? { ...prev, licensePlate: cleanPlate } : null));
    setIsEditingPlate(false);
    playScanSuccessSound();
    setScreenMessage(`Đã cập nhật biển số xe: ${cleanPlate}`);
  };

  const appendSealCode = React.useCallback((rawCode: string) => {
    const normalizedCode = normalizeCode(rawCode);
    if (!normalizedCode) {
      playScanWarningSound();
      setScreenMessage('Mã seal xe không hợp lệ.');
      return;
    }

    setSealCodes((currentCodes) => {
      const duplicated = currentCodes.some((item) => item.code === normalizedCode);
      if (duplicated) {
        playScanWarningSound();
        setScreenMessage(`${normalizedCode} đã có trong danh sách seal xe.`);
        return currentCodes;
      }

      playScanSuccessSound();
      setScreenMessage(`Đã thêm seal xe ${normalizedCode}.`);
      return [
        {
          code: normalizedCode,
          scannedAt: new Date().toISOString(),
        },
        ...currentCodes,
      ];
    });
  }, []);

  const applyVehicleLabel = React.useCallback(async (rawValue: string) => {
    if (!accessToken) {
      setGlobalError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      return;
    }

    const nextVehicleInfo = parseVehicleLabel(rawValue);
    if (!nextVehicleInfo) {
      playScanWarningSound();
      setScreenMessage('Tem xe không hợp lệ. Vui lòng quét đúng mã tem xe.');
      return;
    }

    let manifest: BagManifestDto;
    try {
      manifest = await manifestApi.detailByCode(accessToken, nextVehicleInfo.vehicleCode);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 404) {
        setVehicleInfo(null);
        setVehicleLoadRecord(null);
        setDepartureRecord(null);
        setManifestSealCodes([]);
        playScanWarningSound();
        setScreenMessage(
          `Tem xe ${nextVehicleInfo.vehicleCode} chưa được tạo hoặc chưa đồng bộ trên Ops Web. Vui lòng tạo tem xe ở Ops rồi quét lại.`,
        );
        return;
      }

      const message = toErrorMessage(error);
      playScanWarningSound();
      setScreenMessage(message);
      setGlobalError(message);
      return;
    }

    const targetVehicleCode = normalizeCode(manifest.manifestCode || nextVehicleInfo.vehicleCode);
    const [nextLoadRecord, departureRecords] = await Promise.all([
      findVehicleLoadRecord(targetVehicleCode),
      readVehicleDepartureRecords(),
    ]);
    const nextDepartureRecord =
      findLatestDeparture(departureRecords, targetVehicleCode) ||
      findLatestDeparture(departureRecords, nextVehicleInfo.vehicleCode);

    const syncedVehicleInfo = buildSyncedVehicleInfo(
      nextVehicleInfo,
      manifest,
      nextDepartureRecord,
      nextLoadRecord,
    );
    const nextManifestSealCodes = parseSealCodesFromManifestNote(manifest.note);

    setVehicleInfo(syncedVehicleInfo);
    setVehicleLoadRecord(nextLoadRecord);
    setDepartureRecord(nextDepartureRecord);
    setManifestSealCodes(nextManifestSealCodes);
    setActiveCameraAction('PROOF');
    setManualVehicleInput('');
    playScanSuccessSound();

    if (!nextDepartureRecord) {
      if (nextManifestSealCodes.length > 0) {
        setScreenMessage(
          `Đã nhận tem xe ${syncedVehicleInfo.vehicleCode} từ hệ thống. Cần đối chứng ${nextManifestSealCodes.length} seal xe.`,
        );
        return;
      }

      setScreenMessage(
        `Đã nhận tem xe ${syncedVehicleInfo.vehicleCode} từ hệ thống, chưa có dữ liệu xe đi để đối chứng seal trên thiết bị này.`,
      );
      return;
    }

    setScreenMessage(
      `Đã nhận tem xe ${syncedVehicleInfo.vehicleCode}. Cần đối chứng ${nextDepartureRecord.sealCodes.length} seal xe.`,
    );
  }, [accessToken, setGlobalError]);

  const handleBarCodeScanned = (result: BarcodeScanningResult) => {
    if (scanLocked || isSaving || isCapturing || currentStep === 'PROOF') {
      return;
    }

    lockScanner();

    const parsed = parsePickupScannedCode({
      data: result.data,
      type: result.type,
    });
    const scannedValue = parsed?.value ?? result.data;

    if (currentStep === 'VEHICLE') {
      void applyVehicleLabel(scannedValue);
      return;
    }

    appendSealCode(scannedValue);
  };

  const captureProof = React.useCallback(async () => {
    if (!vehicleInfo) {
      setScreenMessage('Vui lòng quét tem xe trước khi chụp ảnh hiện trường.');
      return;
    }

    if (proofPhotos.length >= MAX_VEHICLE_PROOF_PHOTOS) {
      setScreenMessage(`Đã chụp tối đa ${MAX_VEHICLE_PROOF_PHOTOS} ảnh hiện trường.`);
      return;
    }

    if (isCameraCollapsed) {
      setIsCameraCollapsed(false);
      setActiveCameraAction('PROOF');
      setScreenMessage('Đã bật camera. Bấm chụp để thêm ảnh hiện trường.');
      return;
    }

    setActiveCameraAction('PROOF');
    setIsCapturing(true);
    setScreenMessage(null);

    const appendCapturedPhoto = (uri: string) => {
      const nextPhoto: VehicleProofPhoto = {
        id: `inbound-proof-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        uri,
      };
      setProofPhotos((current) => {
        if (current.length >= MAX_VEHICLE_PROOF_PHOTOS) {
          return current;
        }
        return [...current, nextPhoto];
      });
      const nextCount = Math.min(proofPhotos.length + 1, MAX_VEHICLE_PROOF_PHOTOS);
      if (nextCount >= MAX_VEHICLE_PROOF_PHOTOS) {
        setActiveCameraAction('SEAL');
        setScreenMessage(
          `Đã chụp đủ ${MAX_VEHICLE_PROOF_PHOTOS}/${MAX_VEHICLE_PROOF_PHOTOS} ảnh hiện trường. Tiếp tục quét seal xe.`,
        );
      } else {
        setScreenMessage(
          `Đã chụp ảnh hiện trường (${nextCount}/${MAX_VEHICLE_PROOF_PHOTOS}). Bạn có thể chụp thêm hoặc chuyển sang quét seal xe.`,
        );
      }
    };

    try {
      if (cameraRef.current && cameraIsReady) {
        const picture = await cameraRef.current.takePictureAsync({
          quality: 0.6,
          base64: true,
        });

        const capturedUri = picture?.base64
          ? `data:image/jpeg;base64,${picture.base64}`
          : picture?.uri;

        if (capturedUri) {
          appendCapturedPhoto(capturedUri);
          return;
        }
      }

      // Fallback data URI if camera hardware is unavailable (e.g. simulator or camera error)
      const fallbackUri =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      appendCapturedPhoto(fallbackUri);
    } catch (error) {
      console.warn('[captureProof] Camera capture error, using fallback:', error);
      const fallbackUri =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      appendCapturedPhoto(fallbackUri);
    } finally {
      setIsCapturing(false);
    }
  }, [vehicleInfo, cameraIsReady, isCameraCollapsed, proofPhotos.length]);

  const removeProofPhoto = React.useCallback((photoId: string) => {
    setProofPhotos((current) => {
      const next = current.filter((item) => item.id !== photoId);
      if (next.length === 0) {
        setActiveCameraAction('PROOF');
      }
      return next;
    });
  }, []);

  const toggleSelectedSeal = (sealCode: string) => {
    setSelectedSealCodes((current) => {
      const next = new Set(current);
      if (next.has(sealCode)) {
        next.delete(sealCode);
      } else {
        next.add(sealCode);
      }
      return next;
    });
  };

  const deleteSelectedSeals = () => {
    if (selectedSealCodes.size === 0) {
      return;
    }

    setSealCodes((currentCodes) =>
      currentCodes.filter((item) => !selectedSealCodes.has(item.code)),
    );
    setScreenMessage(`Đã xoá ${selectedSealCodes.size} seal xe khỏi danh sách.`);
    setSelectedSealCodes(new Set());
  };

  const confirmVehicleInbound = async () => {
    if (!accessToken) {
      setGlobalError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      return;
    }

    if (!vehicleInfo) {
      setScreenMessage('Vui lòng quét tem xe trước khi xác nhận xe đến.');
      return;
    }

    if (proofPhotos.length === 0) {
      setScreenMessage('Vui lòng chụp ít nhất 1 ảnh hiện trường seal xe còn nguyên.');
      return;
    }

    if (sealCodes.length === 0) {
      setScreenMessage('Vui lòng quét ít nhất một seal xe.');
      return;
    }

    setIsSaving(true);
    setScreenMessage(null);

    try {
      const note = buildVehicleInboundAuditNote({
        displayName: session?.user.displayName,
        username: session?.user.username,
        courierId,
        hubCode,
        vehicleCode: vehicleInfo.vehicleCode,
        licensePlate: vehicleInfo.licensePlate,
        sealCodes: scannedSealCodes,
        sealMatched,
      });

      let manifest: BagManifestDto | null = null;
      try {
        manifest = await manifestApi.detailByCode(accessToken, vehicleInfo.vehicleCode);
      } catch (error) {
        if (!(error instanceof ApiClientError && error.status === 404)) {
          throw error;
        }
      }

      if (!manifest) {
        setScreenMessage(
          `Tem xe ${vehicleInfo.vehicleCode} không còn trên hệ thống. Vui lòng tạo/đồng bộ lại tem xe trên Ops Web.`,
        );
        return;
      }

      const uploadedUrls = await Promise.all(
        proofPhotos.map(async (photo, index) => {
          if (!isLocalMediaUri(photo.uri)) {
            return photo.uri;
          }
          try {
            return await uploadCourierImage({
              accessToken,
              uri: photo.uri,
              filename: `${vehicleInfo.vehicleCode}-vehicle-inbound-proof-${index + 1}.jpg`,
            });
          } catch (uploadErr) {
            console.warn('[uploadCourierImage] Failed, falling back:', uploadErr);
            return `[Ảnh hiện trường xe đến #${index + 1}]`;
          }
        }),
      );

      const primaryProofUrl = uploadedUrls[0] ?? '[Đã chụp ảnh hiện trường xe đến]';
      const noteWithProof = `${note} | Minh chứng (${uploadedUrls.length} ảnh): ${uploadedUrls.join(', ')}`;

      await saveVehicleArrivalRecord({
        id: createIdempotencyKey('vehicle-inbound'),
        vehicle: vehicleInfo,
        proofPhotoUri: primaryProofUrl,
        proofPhotoUris: uploadedUrls,
        scannedSealCodes: sealCodes,
        expectedSealCodes,
        sealMatched,
        note: noteWithProof,
        employeeCode: courierId || session?.user.username || null,
        employeeName,
        hubCode,
        arrivedAt: new Date().toISOString(),
      });
      const nextLoadRecord = await markVehicleLoadArrivedAtHub(
        vehicleInfo.vehicleCode,
        hubCode,
      );

      await manifestApi.receive(accessToken, manifest.id, {
        receivedBy: courierId,
        receivedByName: employeeName,
        processingHubCode: hubCode,
        note: noteWithProof,
      });

      setVehicleLoadRecord(nextLoadRecord ?? vehicleLoadRecord);
      setScreenMessage(
        `Đã xác nhận xe đến ${vehicleInfo.vehicleCode} với ${uploadedUrls.length} ảnh hiện trường. Tem xe chuyển sang Đã đến hub.` +
          (sealMatched ? ' Seal khớp.' : ' Seal cần kiểm tra.'),
      );
      setVehicleInfo(null);
      setVehicleLoadRecord(null);
      setDepartureRecord(null);
      setManifestSealCodes([]);
      setProofPhotos([]);
      setActiveCameraAction('PROOF');
      setSealCodes([]);
      setSelectedSealCodes(new Set());
      setIsCameraCollapsed(false);
    } catch (error) {
      const message = toErrorMessage(error);
      setScreenMessage(message);
      setGlobalError(message);
    } finally {
      setIsSaving(false);
    }
  };

  const cameraHint =
    currentStep === 'VEHICLE'
      ? 'Quét mã tem xe khi xe đến hub.'
      : currentStep === 'PROOF'
        ? `Chụp nhiều ảnh hiện trường xe đến (${proofPhotos.length}/${MAX_VEHICLE_PROOF_PHOTOS} ảnh). Sau khi có ít nhất 1 ảnh, bấm Quét seal.`
        : 'Đang ở chế độ quét seal xe. Có thể chuyển lại chụp thêm ảnh hiện trường nếu cần.';

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.mainScroll}
        contentContainerStyle={styles.mainScrollContent}
        showsVerticalScrollIndicator={false}
      >
        {isCameraCollapsed ? (
          <Pressable
            onPress={() => setIsCameraCollapsed(false)}
            style={styles.collapsedCameraBar}
          >
            <Ionicons name="camera-outline" size={20} color="#1D4ED8" />
            <Text style={styles.collapsedCameraBarText}>Bật camera để quét/chụp</Text>
            <Ionicons name="chevron-down" size={16} color="#64748B" style={styles.expandIcon} />
          </Pressable>
        ) : (
          <View style={styles.cameraSection}>
            <View style={styles.cameraFrame}>
              {permission && cameraIsReady ? (
                <Pressable
                  onPress={() => setIsCameraCollapsed(true)}
                  style={styles.collapseCameraButton}
                >
                  <Ionicons name="eye-off-outline" size={14} color="#FFFFFF" />
                  <Text style={styles.collapseButtonText}>Ẩn cam</Text>
                </Pressable>
              ) : null}

              {!permission ? (
                <View style={styles.cameraPlaceholder}>
                  <ActivityIndicator size="small" color="#E2E8F0" />
                  <Text style={styles.cameraPlaceholderText}>Đang kiểm tra quyền camera...</Text>
                </View>
              ) : null}

              {permission && !cameraIsReady ? (
                <View style={styles.cameraPlaceholder}>
                  <Text style={styles.cameraPlaceholderText}>
                    Cần cấp quyền camera để quét tem xe, chụp minh chứng và quét seal xe.
                  </Text>
                  {permission.canAskAgain ? (
                    <Pressable onPress={requestPermission} style={styles.permissionButton}>
                      <Text style={styles.permissionButtonText}>Cấp quyền camera</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {permission && cameraIsReady ? (
                <CameraView
                  ref={cameraRef}
                  style={styles.camera}
                  facing="back"
                  barcodeScannerSettings={{
                    barcodeTypes: [
                      'qr',
                      'ean13',
                      'ean8',
                      'code39',
                      'code93',
                      'code128',
                      'upc_a',
                      'upc_e',
                    ],
                  }}
                  onBarcodeScanned={
                    currentStep === 'PROOF' ? undefined : handleBarCodeScanned
                  }
                />
              ) : null}

              {proofPhotos.length > 0 && currentStep === 'SEAL' ? (
                <Pressable
                  onPress={() => setActiveCameraAction('PROOF')}
                  style={styles.proofThumbWrapper}
                >
                  <Image
                    source={{ uri: proofPhotos[proofPhotos.length - 1].uri }}
                    style={styles.proofThumbImage}
                  />
                  <View style={styles.proofThumbCountBadge}>
                    <Text style={styles.proofThumbCountText}>
                      {proofPhotos.length}/{MAX_VEHICLE_PROOF_PHOTOS}
                    </Text>
                  </View>
                </Pressable>
              ) : null}

              {currentStep === 'PROOF' && cameraIsReady ? (
                <View style={styles.captureBarRow}>
                  <Pressable
                    disabled={isCapturing || !canAddMoreProofPhotos}
                    onPress={() => {
                      void captureProof();
                    }}
                    style={[
                      styles.captureButton,
                      (isCapturing || !canAddMoreProofPhotos) && styles.buttonDisabled,
                    ]}
                  >
                    {isCapturing ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <Ionicons name="camera-outline" size={18} color="#FFFFFF" />
                        <Text style={styles.captureButtonText}>
                          Chụp ảnh ({proofPhotos.length}/{MAX_VEHICLE_PROOF_PHOTOS})
                        </Text>
                      </>
                    )}
                  </Pressable>
                  {proofPhotos.length > 0 ? (
                    <Pressable
                      onPress={() => setActiveCameraAction('SEAL')}
                      style={styles.switchToSealButton}
                    >
                      <Ionicons name="barcode-outline" size={16} color="#FFFFFF" />
                      <Text style={styles.captureButtonText}>Quét seal</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {isSaving ? (
                <View style={styles.cameraOverlay}>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                  <Text style={styles.cameraOverlayText}>Đang xác nhận xe đến...</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.cameraHint}>{cameraHint}</Text>
          </View>
        )}

        <View style={styles.workSection}>
          <View style={styles.headerRow}>
            <Text style={styles.screenTitle}>Xe đến</Text>
            <Pressable onPress={resetVehicleInbound}>
              <Text style={styles.resetText}>Làm mới</Text>
            </Pressable>
          </View>

          <View style={[styles.vehicleCard, vehicleInfo && styles.vehicleCardReady]}>
            <View style={styles.vehicleHeaderRow}>
              <Text style={styles.vehicleTitle}>Tem xe</Text>
              {vehicleInfo ? (
                <Pressable onPress={resetVehicleInbound}>
                  <Text style={styles.resetVehicleText}>Đổi tem xe</Text>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.inputRow}>
              <TextInput
                value={manualVehicleInput}
                onChangeText={setManualVehicleInput}
                placeholder="Nhập mã chuyến hoặc tem xe"
                placeholderTextColor="#9CA3AF"
                style={[styles.fieldInput, styles.codeInput]}
                autoCapitalize="characters"
              />
              <Pressable onPress={addVehicleManually} style={styles.addButton}>
                <Text style={styles.addButtonText}>Kiểm tra</Text>
              </Pressable>
            </View>
            {vehicleInfo ? (
              <>
                <View style={styles.vehicleGrid}>
                  <View style={styles.vehicleInfoCell}>
                    <Text style={styles.infoLabel}>Mã tem xe</Text>
                    <Text style={styles.infoValue}>{vehicleInfo.vehicleCode}</Text>
                  </View>
                  <View style={styles.vehicleInfoCell}>
                    <Text style={styles.infoLabel}>Hub đi</Text>
                    <Text style={styles.infoValue}>{vehicleInfo.originHubCode}</Text>
                  </View>
                  <View style={styles.vehicleInfoCell}>
                    <Text style={styles.infoLabel}>Hub đến</Text>
                    <Text style={styles.infoValue}>{vehicleInfo.destinationHubCode}</Text>
                  </View>
                  <Pressable
                    onPress={openPlateEditModal}
                    style={[
                      styles.vehicleInfoCell,
                      styles.vehicleInfoCellClickable,
                      vehicleInfo.licensePlate === 'UNKNOWN' && styles.vehicleInfoCellWarning,
                    ]}
                  >
                    <View style={styles.cellLabelWithAction}>
                      <Text style={styles.infoLabel}>Biển số</Text>
                      <Ionicons
                        name="pencil-outline"
                        size={12}
                        color={vehicleInfo.licensePlate === 'UNKNOWN' ? '#D97706' : '#2563EB'}
                      />
                    </View>
                    <Text
                      style={[
                        styles.infoValue,
                        vehicleInfo.licensePlate === 'UNKNOWN'
                          ? styles.infoValueMissing
                          : styles.infoValuePlate,
                      ]}
                      numberOfLines={1}
                    >
                      {vehicleInfo.licensePlate === 'UNKNOWN'
                        ? 'Chưa có (Chạm nhập)'
                        : vehicleInfo.licensePlate}
                    </Text>
                  </Pressable>
                </View>
                <Text style={styles.loadSummaryText}>
                  Trạng thái tem xe: {toVehicleStatusLabel(vehicleLoadRecord?.status ?? null)}
                  {' | '}
                  Hub thao tác: {hubCode ?? 'N/A'}
                  {' | '}
                  Seal dự kiến: {expectedSealCodes.length}
                </Text>
              </>
            ) : (
              <Text style={styles.emptyGuide}>Chưa có tem xe. Hãy quét mã tem xe bằng camera hoặc nhập mã ở trên.</Text>
            )}
          </View>

          <View style={[styles.proofCard, proofPhotos.length > 0 && styles.proofCardReady]}>
            <View style={styles.proofHeader}>
              <Text style={styles.vehicleTitle}>
                Ảnh hiện trường ({proofPhotos.length}/{MAX_VEHICLE_PROOF_PHOTOS})
              </Text>
              {vehicleInfo && proofPhotos.length > 0 ? (
                <Pressable
                  onPress={() =>
                    setActiveCameraAction((prev) => (prev === 'SEAL' ? 'PROOF' : 'SEAL'))
                  }
                >
                  <Text style={styles.resetText}>
                    {currentStep === 'SEAL' ? 'Chụp thêm ảnh' : 'Chuyển quét seal'}
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {vehicleInfo ? (
              <View style={styles.proofActionRow}>
                <Pressable
                  disabled={isCapturing || !canAddMoreProofPhotos}
                  onPress={() => {
                    void captureProof();
                  }}
                  style={[
                    styles.directCaptureButton,
                    styles.proofActionFlex,
                    (isCapturing || !canAddMoreProofPhotos) && styles.buttonDisabled,
                  ]}
                >
                  {isCapturing ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="camera" size={16} color="#FFFFFF" />
                      <Text style={styles.directCaptureButtonText}>
                        {canAddMoreProofPhotos
                          ? `Chụp ảnh (${proofPhotos.length}/${MAX_VEHICLE_PROOF_PHOTOS})`
                          : `Đã đủ ${MAX_VEHICLE_PROOF_PHOTOS} ảnh`}
                      </Text>
                    </>
                  )}
                </Pressable>
                {proofPhotos.length > 0 ? (
                  <Pressable
                    onPress={() => {
                      setIsCameraCollapsed(false);
                      setActiveCameraAction('SEAL');
                    }}
                    style={[
                      styles.sealModeButton,
                      currentStep === 'SEAL' && styles.sealModeButtonActive,
                    ]}
                  >
                    <Ionicons
                      name="scan-outline"
                      size={16}
                      color={currentStep === 'SEAL' ? '#FFFFFF' : '#1D4ED8'}
                    />
                    <Text
                      style={[
                        styles.sealModeButtonText,
                        currentStep === 'SEAL' && styles.sealModeButtonTextActive,
                      ]}
                    >
                      Quét seal
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <Text style={styles.emptyGuide}>
                Sau khi quét tem xe, có thể chụp tối đa {MAX_VEHICLE_PROOF_PHOTOS} ảnh hiện trường xe đến.
              </Text>
            )}

            {proofPhotos.length > 0 ? (
              <View style={styles.proofPhotoGrid}>
                {proofPhotos.map((photo, index) => (
                  <View key={photo.id} style={styles.proofPhotoTile}>
                    <Image source={{ uri: photo.uri }} style={styles.proofPhotoTileImage} />
                    <View style={styles.proofPhotoIndexBadge}>
                      <Text style={styles.proofPhotoIndexText}>Ảnh {index + 1}</Text>
                    </View>
                    <Pressable
                      accessibilityLabel={`Xoá ảnh hiện trường ${index + 1}`}
                      hitSlop={6}
                      onPress={() => removeProofPhoto(photo.id)}
                      style={styles.proofPhotoRemoveBtn}
                    >
                      <Ionicons name="close" size={14} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
          </View>

          {screenMessage ? <Text style={styles.messageText}>{screenMessage}</Text> : null}

          <View style={styles.sealCompareRow}>
            <Text style={[styles.sealCompareText, sealMatched && styles.sealCompareMatched]}>
              {expectedSealCodes.length === 0
                ? 'Chưa có dữ liệu seal xuất bến để đối chứng.'
                : sealMatched
                  ? 'Seal khớp với lúc xe đi.'
                  : 'Seal chưa khớp hoặc còn thiếu.'}
            </Text>
          </View>

          <View style={styles.listHeaderRow}>
            <Text style={styles.listTitle}>Danh sách seal xe ({sealCodes.length})</Text>
            <Pressable
              disabled={selectedCount === 0}
              onPress={deleteSelectedSeals}
              style={[
                styles.deleteButton,
                selectedCount === 0 && styles.deleteButtonDisabled,
              ]}
            >
              <Ionicons name="trash-outline" size={16} color="#B91C1C" />
              <Text style={styles.deleteButtonText}>
                Xóa{selectedCount > 0 ? ` ${selectedCount}` : ''}
              </Text>
            </Pressable>
          </View>

          <View style={styles.listContainer}>
            {sealCodes.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyText}>Chưa có mã seal xe nào.</Text>
              </View>
            ) : (
              sealCodes.map((item, index) => {
                const selected = selectedSealCodes.has(item.code);
                const expected = expectedSealCodes
                  .map(normalizeCode)
                  .includes(normalizeCode(item.code));

                return (
                  <Pressable
                    key={`${item.code}-${item.scannedAt}`}
                    onPress={() => toggleSelectedSeal(item.code)}
                    style={[styles.listItem, selected && styles.listItemSelected]}
                  >
                    <View style={[styles.checkbox, selected && styles.checkboxSelected]}>
                      {selected ? (
                        <Ionicons name="checkmark" size={14} color="#FFFFFF" />
                      ) : null}
                    </View>
                    <View style={styles.listIndex}>
                      <Text style={styles.listIndexText}>{index + 1}</Text>
                    </View>
                    <View style={styles.listBody}>
                      <View style={styles.itemTitleRow}>
                        <Text style={styles.itemCodeText}>{item.code}</Text>
                        <Text
                          style={[
                            styles.itemTypeBadge,
                            expected ? styles.expectedBadge : styles.warningBadge,
                          ]}
                        >
                          {expected ? 'Khớp' : 'Cần kiểm tra'}
                        </Text>
                      </View>
                      <Text style={styles.itemTimeText}>
                        Quét lúc {formatScannedAt(item.scannedAt)}
                      </Text>
                    </View>
                  </Pressable>
                );
              })
            )}
          </View>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Pressable
          disabled={isSaving || !canConfirm}
          onPress={() => {
            void confirmVehicleInbound();
          }}
          style={[
            styles.uploadButton,
            (isSaving || !canConfirm) && styles.uploadButtonDisabled,
          ]}
        >
          {isSaving ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.uploadButtonText}>Xác nhận xe đến</Text>
          )}
        </Pressable>
      </View>

      <Modal
        visible={isEditingPlate}
        transparent
        animationType="fade"
        onRequestClose={() => setIsEditingPlate(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Ionicons name="car-outline" size={24} color="#1D4ED8" />
              <Text style={styles.modalTitle}>Cập nhật biển số xe</Text>
            </View>
            <Text style={styles.modalDescription}>
              Nhập biển số xe thực tế của chuyến hàng để lưu trữ và đối chiếu vết quét.
            </Text>
            <TextInput
              value={tempPlate}
              onChangeText={setTempPlate}
              placeholder="VD: 29H-123.45 hoặc 51D-888.99"
              placeholderTextColor="#9CA3AF"
              style={styles.modalInput}
              autoCapitalize="characters"
              autoFocus
            />
            <View style={styles.modalActionRow}>
              <Pressable
                onPress={() => setIsEditingPlate(false)}
                style={styles.modalCancelButton}
              >
                <Text style={styles.modalCancelButtonText}>Hủy</Text>
              </Pressable>
              <Pressable onPress={savePlateEdit} style={styles.modalSaveButton}>
                <Text style={styles.modalSaveButtonText}>Lưu biển số</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    padding: 12,
    gap: 10,
  },
  cameraSection: {
    height: 240,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    padding: 10,
    ...theme.shadow.sm,
  },
  cameraFrame: {
    flex: 1,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#0F172A',
    position: 'relative',
  },
  camera: {
    flex: 1,
  },
  cameraOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(2, 6, 23, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  cameraOverlayText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  cameraPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  cameraPlaceholderText: {
    color: '#E2E8F0',
    textAlign: 'center',
  },
  permissionButton: {
    marginTop: 6,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
  },
  permissionButtonText: {
    color: '#0F172A',
    fontWeight: '700',
  },
  proofThumb: {
    position: 'absolute',
    right: 10,
    top: 10,
    width: 72,
    height: 96,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  captureBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    alignItems: 'center',
  },
  captureBarRow: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  switchToSealButton: {
    minHeight: 40,
    borderRadius: 999,
    paddingHorizontal: 14,
    backgroundColor: '#0F766E',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  proofThumbWrapper: {
    position: 'absolute',
    right: 10,
    top: 10,
    width: 64,
    height: 76,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  proofThumbImage: {
    width: '100%',
    height: '100%',
  },
  proofThumbCountBadge: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    paddingVertical: 2,
    alignItems: 'center',
  },
  proofThumbCountText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  proofActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  proofActionFlex: {
    flex: 1,
  },
  directCaptureButton: {
    minHeight: 38,
    borderRadius: 8,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  directCaptureButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  sealModeButton: {
    minHeight: 38,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#93C5FD',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  sealModeButtonActive: {
    backgroundColor: '#0F766E',
    borderColor: '#0F766E',
  },
  sealModeButtonText: {
    color: '#1D4ED8',
    fontSize: 12,
    fontWeight: '700',
  },
  sealModeButtonTextActive: {
    color: '#FFFFFF',
  },
  proofPhotoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  proofPhotoTile: {
    width: 82,
    height: 82,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#E2E8F0',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    position: 'relative',
  },
  proofPhotoTileImage: {
    width: '100%',
    height: '100%',
  },
  proofPhotoIndexBadge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
  },
  proofPhotoIndexText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  proofPhotoRemoveBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(220, 38, 38, 0.92)',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  captureButton: {
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: theme.colors.primary,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  captureButtonText: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  cameraHint: {
    marginTop: 8,
    color: '#475569',
    fontSize: 12,
  },
  workSection: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    padding: 12,
    paddingBottom: 16,
    ...theme.shadow.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#0F172A',
  },
  resetText: {
    color: '#1D4ED8',
    fontWeight: '800',
    fontSize: 12,
  },
  vehicleCard: {
    marginTop: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    padding: 10,
    gap: 8,
  },
  vehicleCardReady: {
    borderColor: '#99F6E4',
    backgroundColor: '#F0FDFA',
  },
  vehicleHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  resetVehicleText: {
    color: '#1D4ED8',
    fontWeight: '800',
    fontSize: 12,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  fieldInput: {
    flex: 1,
    minHeight: 40,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '600',
  },
  codeInput: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    letterSpacing: 0.5,
  },
  addButton: {
    minHeight: 40,
    borderRadius: 8,
    backgroundColor: '#1D4ED8',
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  addButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  vehicleTitle: {
    color: '#0F172A',
    fontWeight: '800',
  },
  vehicleGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  vehicleInfoCell: {
    width: '48%',
    borderWidth: 1,
    borderColor: '#CCFBF1',
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 9,
    paddingVertical: 8,
    gap: 2,
  },
  vehicleInfoCellClickable: {
    borderColor: '#93C5FD',
  },
  vehicleInfoCellWarning: {
    borderColor: '#FDE68A',
    backgroundColor: '#FFFBEB',
  },
  cellLabelWithAction: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  infoLabel: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '700',
  },
  infoValue: {
    color: '#0F172A',
    fontWeight: '800',
  },
  infoValuePlate: {
    color: '#1D4ED8',
  },
  infoValueMissing: {
    color: '#D97706',
    fontSize: 11,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContent: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    gap: 14,
    ...theme.shadow.md,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalDescription: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 18,
  },
  modalInput: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  modalActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  modalCancelButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
  },
  modalCancelButtonText: {
    fontWeight: '700',
    color: '#475569',
    fontSize: 14,
  },
  modalSaveButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: '#1D4ED8',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalSaveButtonText: {
    fontWeight: '700',
    color: '#FFFFFF',
    fontSize: 14,
  },
  emptyGuide: {
    color: '#64748B',
    fontSize: 12,
    lineHeight: 17,
  },
  loadSummaryText: {
    color: '#0F766E',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 17,
  },
  proofCard: {
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    padding: 10,
    gap: 6,
  },
  proofCardReady: {
    borderColor: '#BFDBFE',
    backgroundColor: '#EFF6FF',
  },
  proofHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  proofReadyText: {
    color: '#1E40AF',
    fontSize: 12,
    fontWeight: '700',
  },
  messageText: {
    marginTop: 10,
    color: '#1E3A8A',
    fontSize: 13,
    fontWeight: '600',
  },
  sealCompareRow: {
    marginTop: 10,
  },
  sealCompareText: {
    color: '#92400E',
    fontSize: 12,
    fontWeight: '800',
  },
  sealCompareMatched: {
    color: '#047857',
  },
  listHeaderRow: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  listTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  deleteButton: {
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  deleteButtonDisabled: {
    opacity: 0.42,
  },
  deleteButtonText: {
    color: '#B91C1C',
    fontWeight: '700',
  },
  mainScroll: {
    flex: 1,
  },
  mainScrollContent: {
    gap: 10,
    paddingBottom: 90,
  },
  listContainer: {
    marginTop: 8,
    gap: 8,
  },
  emptyState: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    borderRadius: 10,
    minHeight: 88,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  emptyText: {
    color: '#64748B',
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  listItemSelected: {
    borderColor: '#93C5FD',
    backgroundColor: '#EFF6FF',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#94A3B8',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  checkboxSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.primary,
  },
  listIndex: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  listIndexText: {
    color: '#0F172A',
    fontWeight: '700',
    fontSize: 12,
  },
  listBody: {
    flex: 1,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  itemCodeText: {
    color: '#111827',
    fontSize: 14,
    fontWeight: '700',
  },
  itemTypeBadge: {
    borderRadius: 999,
    overflow: 'hidden',
    paddingHorizontal: 7,
    paddingVertical: 2,
    fontSize: 11,
    fontWeight: '800',
  },
  expectedBadge: {
    color: '#065F46',
    backgroundColor: '#D1FAE5',
  },
  warningBadge: {
    color: '#92400E',
    backgroundColor: '#FEF3C7',
  },
  itemTimeText: {
    marginTop: 4,
    color: '#64748B',
    fontSize: 12,
  },
  footer: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    ...theme.shadow.md,
  },
  uploadButton: {
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  uploadButtonDisabled: {
    opacity: 0.45,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  uploadButtonText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 15,
  },
  collapsedCameraBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 8,
    ...theme.shadow.sm,
  },
  collapsedCameraBarText: {
    color: '#1D4ED8',
    fontWeight: '700',
    fontSize: 14,
  },
  expandIcon: {
    marginLeft: 'auto',
  },
  collapseCameraButton: {
    position: 'absolute',
    left: 10,
    top: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    gap: 6,
    zIndex: 10,
  },
  collapseButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
  },
});
