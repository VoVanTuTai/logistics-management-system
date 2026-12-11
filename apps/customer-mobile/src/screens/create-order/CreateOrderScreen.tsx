import { findHubForAddress } from '../../utils/hubMatching';
import { resolveHubForAddress } from '../../utils/vietnamProvincesData';
import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';

import { AddressSelectorModal, type StructuredAddress } from '../../components/AddressSelectorModal';
import { StandardLocationPickerModal } from '../../components/StandardLocationPickerModal';
import { LocationPickerMapModal } from '../../components/LocationPickerMapModal';
import { SavedAddressPickerModal } from '../../components/SavedAddressPickerModal';
import { AppHeader } from '../../components/AppHeader';
import { AppModal, type ModalVariant } from '../../components/common/AppModal';
import { InputField } from '../../components/InputField';
import { PrimaryButton } from '../../components/PrimaryButton';
import { StepIndicator } from '../../components/StepIndicator';
import { MOCK_SHIPPING_SERVICES } from '../../mock/mockServices';
import { computeFallbackPricing } from '../../utils/pricingCalculator';
import { FALLBACK_VIETNAM_PROVINCES } from '../../utils/vietnamProvincesData';
import type { RootStackParamList } from '../../navigation/types';
import { ApiClientError } from '../../services/api/client';
import { pricingApi, type PricingQuoteResponse } from '../../services/api/pricing.api';
import { shipmentApi } from '../../services/api/shipment.api';
import { bankAccountStore } from '../../store/bankAccountStore';
import {
  DEFAULT_HUB_RECORDS,
  masterdataApi,
  type HubRecord,
  type VietnamProvince,
  type VietnamWard,
} from '../../services/api/masterdata.api';
import { authStore, useAuthSession } from '../../store/authStore';
import { savedAddressStore } from '../../store/savedAddressStore';
import { colors, shadows, spacing } from '../../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'CreateOrder'>;

function formatVnd(val: number): string {
  return new Intl.NumberFormat('vi-VN').format(val) + 'đ';
}

export function CreateOrderScreen({ navigation, route }: Props): React.JSX.Element {
  const session = useAuthSession();
  const user = session?.user;

  const [step, setStep] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);
  const [liveFee, setLiveFee] = useState<number>(18000);
  const [liveQuote, setLiveQuote] = useState<PricingQuoteResponse | null>(null);
  const [isCalculatingFee, setIsCalculatingFee] = useState<boolean>(false);
  const [showFormulaHelp, setShowFormulaHelp] = useState<boolean>(false);

  // Address Modals state
  const [showSenderAddressModal, setShowSenderAddressModal] = useState(false);
  const [showReceiverAddressModal, setShowReceiverAddressModal] = useState(false);
  const [showSavedAddressPickerModal, setShowSavedAddressPickerModal] = useState(false);

  // Pickup mode: Lấy hàng tại nhà vs Gửi hàng tại bưu cục
  const [pickupMethod, setPickupMethod] = useState<'PICKUP' | 'DROP_OFF'>('PICKUP');
  const [allHubs, setAllHubs] = useState<HubRecord[]>(DEFAULT_HUB_RECORDS);
  const [showHubPickerModal, setShowHubPickerModal] = useState(false);
  const [hubSearchQuery, setHubSearchQuery] = useState('');
  const [selectedDropOffHub, setSelectedDropOffHub] = useState<HubRecord | null>(null);

  // Load hubs on mount
  useEffect(() => {
    masterdataApi
      .getHubs()
      .then((hubs) => {
        if (Array.isArray(hubs) && hubs.length > 0) {
          setAllHubs(hubs);
        }
      })
      .catch(() => {});
  }, []);

  const handleSelectPickupMethod = (method: 'PICKUP' | 'DROP_OFF') => {
    setPickupMethod(method);
    if (method === 'DROP_OFF') {
      const hubToSelect = selectedDropOffHub || allHubs[0];
      if (hubToSelect) {
        setSelectedDropOffHub(hubToSelect);
        setSenderAddress({
          province: hubToSelect.province,
          district: hubToSelect.district || '',
          ward: hubToSelect.ward || '',
          addressDetail: hubToSelect.addressDetail || hubToSelect.name,
          composedAddress: `${hubToSelect.name} - ${hubToSelect.addressDetail || hubToSelect.province}`,
          hubCode: hubToSelect.code,
          hubName: hubToSelect.name,
        });
      }
    } else {
      handleSelectSenderMode(senderAddressMode);
    }
  };

  const handleChooseDropOffHub = (hub: HubRecord) => {
    setSelectedDropOffHub(hub);
    setSenderAddress({
      province: hub.province,
      district: hub.district || '',
      ward: hub.ward || '',
      addressDetail: hub.addressDetail || hub.name,
      composedAddress: `${hub.name} - ${hub.addressDetail || hub.province}`,
      hubCode: hub.code,
      hubName: hub.name,
    });
    setShowHubPickerModal(false);
  };

  const filteredHubs = useMemo(() => {
    if (!hubSearchQuery.trim()) return allHubs;
    const q = hubSearchQuery.trim().toLowerCase();
    return allHubs.filter(
      (h) =>
        h.name.toLowerCase().includes(q) ||
        h.code.toLowerCase().includes(q) ||
        h.province.toLowerCase().includes(q) ||
        (h.district || '').toLowerCase().includes(q) ||
        (h.addressDetail || '').toLowerCase().includes(q),
    );
  }, [allHubs, hubSearchQuery]);

  // Sender details
  const [senderAddressMode, setSenderAddressMode] = useState<'SAVED' | 'MANUAL'>('SAVED');
  const [senderName, setSenderName] = useState(user?.displayName || user?.username || '');
  const [senderPhone, setSenderPhone] = useState(user?.phone || user?.username || '');
  const [senderAddress, setSenderAddress] = useState<StructuredAddress | null>(null);

  const handleSelectSenderMode = async (mode: 'SAVED' | 'MANUAL') => {
    setSenderAddressMode(mode);
    if (mode === 'SAVED') {
      const def = await savedAddressStore.getDefaultAddress();
      if (def) {
        setSenderName(def.name);
        setSenderPhone(def.phone);
        const matchedHub = findHubForAddress(allHubs, def.province || '', def.ward || '', def.district || '');
        const fallbackHub = resolveHubForAddress(def.province || '', def.ward || '', def.district || '');
        const resolvedHubCode = matchedHub?.code || fallbackHub.hubCode;
        const resolvedHubName = matchedHub?.name || fallbackHub.hubName;

        setSenderAddress({
          province: def.province || '',
          district: def.district || '',
          ward: def.ward || '',
          addressDetail: def.addressDetail || '',
          composedAddress: def.composedAddress || '',
          hubCode: resolvedHubCode,
          hubName: resolvedHubName,
          latitude: def.latitude,
          longitude: def.longitude,
        });
      }
    } else {
      setSenderName(user?.displayName || user?.username || '');
      setSenderPhone(user?.phone || user?.username || '');
      setSenderAddress(null);
    }
  };

  // Receiver details
  const [receiverName, setReceiverName] = useState('');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [receiverAddress, setReceiverAddress] = useState<StructuredAddress | null>(null);
  const [receiverProvince, setReceiverProvince] = useState<VietnamProvince | null>(null);
  const [receiverWard, setReceiverWard] = useState<VietnamWard | null>(null);
  const [receiverHub, setReceiverHub] = useState<HubRecord | null>(null);
  const [receiverDetailAddress, setReceiverDetailAddress] = useState<string>('');
  const [showReceiverProvincePicker, setShowReceiverProvincePicker] = useState<boolean>(false);
  const [showReceiverWardPicker, setShowReceiverWardPicker] = useState<boolean>(false);
  const [showReceiverMapModal, setShowReceiverMapModal] = useState<boolean>(false);

  // Sender details (Manual mode)
  const [senderProvince, setSenderProvince] = useState<VietnamProvince | null>(null);
  const [senderWard, setSenderWard] = useState<VietnamWard | null>(null);
  const [senderHub, setSenderHub] = useState<HubRecord | null>(null);
  const [senderDetailAddress, setSenderDetailAddress] = useState<string>('');
  const [showSenderProvincePicker, setShowSenderProvincePicker] = useState<boolean>(false);
  const [showSenderWardPicker, setShowSenderWardPicker] = useState<boolean>(false);
  const [showSenderMapModal, setShowSenderMapModal] = useState<boolean>(false);

  const handleSelectReceiverProvince = (p: VietnamProvince) => {
    setReceiverProvince(p);
    setReceiverWard(null);
    setReceiverHub(null);
    setReceiverAddress(null);
  };

  const handleSelectReceiverWardAndHub = (w: VietnamWard, h: HubRecord) => {
    setReceiverWard(w);
    setReceiverHub(h);
    const cleanWard = w.wardName || w.name;
    const cleanDistrict = w.district || '';
    const composed = [receiverDetailAddress.trim(), cleanWard, cleanDistrict, receiverProvince?.name || h.province]
      .filter(Boolean)
      .join(', ');
    setReceiverAddress({
      province: receiverProvince?.name || h.province,
      district: cleanDistrict,
      ward: cleanWard,
      addressDetail: receiverDetailAddress.trim(),
      composedAddress: composed,
      hubCode: h.code,
      hubName: h.name,
      latitude: h.latitude,
      longitude: h.longitude,
    });
  };

  const handleReceiverDetailAddressChange = (text: string) => {
    setReceiverDetailAddress(text);
    if (receiverProvince && receiverWard && receiverHub) {
      const cleanWard = receiverWard.wardName || receiverWard.name;
      const cleanDistrict = receiverWard.district || '';
      const composed = [text.trim(), cleanWard, cleanDistrict, receiverProvince.name].filter(Boolean).join(', ');
      setReceiverAddress({
        province: receiverProvince.name,
        district: cleanDistrict,
        ward: cleanWard,
        addressDetail: text.trim(),
        composedAddress: composed,
        hubCode: receiverHub.code,
        hubName: receiverHub.name,
        latitude: receiverAddress?.latitude || receiverHub.latitude,
        longitude: receiverAddress?.longitude || receiverHub.longitude,
      });
    }
  };

  const handleConfirmReceiverFromMap = (res: {
    province: string;
    ward: string;
    district?: string;
    street: string;
    composedAddress: string;
    hubCode: string;
    hubName: string;
    latitude?: number;
    longitude?: number;
  }) => {
    const foundProv = (FALLBACK_VIETNAM_PROVINCES.find(
      (p) =>
        p.name.toLowerCase().includes(res.province.toLowerCase()) ||
        res.province.toLowerCase().includes(p.name.toLowerCase()),
    ) as unknown as VietnamProvince) || null;
    if (foundProv) setReceiverProvince(foundProv);
    setReceiverWard({
      code: Math.floor(Math.random() * 9000) + 1000,
      name: res.district ? `${res.ward} (${res.district})` : res.ward,
      wardName: res.ward,
      district: res.district,
      codename: 'map_ward',
      provinceCode: foundProv?.code || 1,
    });
    setReceiverDetailAddress(res.street);
    const matchedHub = allHubs.find((h) => h.code === res.hubCode) || {
      code: res.hubCode,
      name: res.hubName,
      province: res.province,
      district: res.district,
      ward: res.ward,
      addressDetail: res.street,
    };
    setReceiverHub(matchedHub);
    setReceiverAddress({
      province: res.province,
      district: res.district || '',
      ward: res.ward,
      addressDetail: res.street,
      composedAddress: res.composedAddress,
      hubCode: res.hubCode,
      hubName: res.hubName,
      latitude: res.latitude,
      longitude: res.longitude,
    });
  };

  const handleSelectSenderProvince = (p: VietnamProvince) => {
    setSenderProvince(p);
    setSenderWard(null);
    setSenderHub(null);
    setSenderAddress(null);
  };

  const handleSelectSenderWardAndHub = (w: VietnamWard, h: HubRecord) => {
    setSenderWard(w);
    setSenderHub(h);
    const cleanWard = w.wardName || w.name;
    const cleanDistrict = w.district || '';
    const composed = [senderDetailAddress.trim(), cleanWard, cleanDistrict, senderProvince?.name || h.province]
      .filter(Boolean)
      .join(', ');
    setSenderAddress({
      province: senderProvince?.name || h.province,
      district: cleanDistrict,
      ward: cleanWard,
      addressDetail: senderDetailAddress.trim(),
      composedAddress: composed,
      hubCode: h.code,
      hubName: h.name,
      latitude: h.latitude,
      longitude: h.longitude,
    });
  };

  const handleSenderDetailAddressChange = (text: string) => {
    setSenderDetailAddress(text);
    if (senderProvince && senderWard && senderHub) {
      const cleanWard = senderWard.wardName || senderWard.name;
      const cleanDistrict = senderWard.district || '';
      const composed = [text.trim(), cleanWard, cleanDistrict, senderProvince.name].filter(Boolean).join(', ');
      setSenderAddress({
        province: senderProvince.name,
        district: cleanDistrict,
        ward: cleanWard,
        addressDetail: text.trim(),
        composedAddress: composed,
        hubCode: senderHub.code,
        hubName: senderHub.name,
        latitude: senderAddress?.latitude || senderHub.latitude,
        longitude: senderAddress?.longitude || senderHub.longitude,
      });
    }
  };

  const handleConfirmSenderFromMap = (res: {
    province: string;
    ward: string;
    district?: string;
    street: string;
    composedAddress: string;
    hubCode: string;
    hubName: string;
    latitude?: number;
    longitude?: number;
  }) => {
    const foundProv = (FALLBACK_VIETNAM_PROVINCES.find(
      (p) =>
        p.name.toLowerCase().includes(res.province.toLowerCase()) ||
        res.province.toLowerCase().includes(p.name.toLowerCase()),
    ) as unknown as VietnamProvince) || null;
    if (foundProv) setSenderProvince(foundProv);
    setSenderWard({
      code: Math.floor(Math.random() * 9000) + 1000,
      name: res.district ? `${res.ward} (${res.district})` : res.ward,
      wardName: res.ward,
      district: res.district,
      codename: 'map_ward',
      provinceCode: foundProv?.code || 1,
    });
    setSenderDetailAddress(res.street);
    const matchedHub = allHubs.find((h) => h.code === res.hubCode) || {
      code: res.hubCode,
      name: res.hubName,
      province: res.province,
      district: res.district,
      ward: res.ward,
      addressDetail: res.street,
    };
    setSenderHub(matchedHub);
    setSenderAddress({
      province: res.province,
      district: res.district || '',
      ward: res.ward,
      addressDetail: res.street,
      composedAddress: res.composedAddress,
      hubCode: res.hubCode,
      hubName: res.hubName,
      latitude: res.latitude,
      longitude: res.longitude,
    });
  };

  // Package & Service details
  const [itemName, setItemName] = useState('');
  const [weightKg, setWeightKg] = useState('0.5');
  const [lengthCm, setLengthCm] = useState('10');
  const [widthCm, setWidthCm] = useState('10');
  const [heightCm, setHeightCm] = useState('5');
  const [declaredValue, setDeclaredValue] = useState('');
  const [hasCod, setHasCod] = useState(false);
  const [codAmount, setCodAmount] = useState('');

  const [serviceId, setServiceId] = useState('STANDARD');
  const [payerType, setPayerType] = useState<'SENDER' | 'RECEIVER'>('SENDER');
  const [shippingPaymentMethod, setShippingPaymentMethod] = useState<'VIETQR' | 'CASH'>('VIETQR');
  const [extraCheckGoods, setExtraCheckGoods] = useState(true);
  const [extraInsurance, setExtraInsurance] = useState(false);
  const [notes, setNotes] = useState('');

  // Auto-sync sender details when session loads
  useEffect(() => {
    if (user) {
      if (!senderName) setSenderName(user.displayName || user.username || '');
      if (!senderPhone) setSenderPhone(user.phone || user.username || '');
    }
  }, [user]);

  // Auto-prefill default sender address from savedAddressStore if no route params override
  useEffect(() => {
    let isMounted = true;
    savedAddressStore.getDefaultAddress().then((def) => {
      if (def && isMounted && !route.params?.prefilledSenderAddress) {
        setSenderName(def.name);
        setSenderPhone(def.phone);
        const matchedHub = findHubForAddress(allHubs, def.province || '', def.ward || '', def.district || '');
        const fallbackHub = resolveHubForAddress(def.province || '', def.ward || '', def.district || '');
        const resolvedHubCode = matchedHub?.code || fallbackHub.hubCode;
        const resolvedHubName = matchedHub?.name || fallbackHub.hubName;

        setSenderAddress({
          province: def.province || '',
          district: def.district || '',
          ward: def.ward || '',
          addressDetail: def.addressDetail || '',
          composedAddress: def.composedAddress || '',
          hubCode: resolvedHubCode,
          hubName: resolvedHubName,
          latitude: def.latitude,
          longitude: def.longitude,
        });
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  // Sync prefilled params from PriceCalculatorScreen
  useEffect(() => {
    const params = route.params;
    if (params) {
      if (params.prefilledSenderAddress) {
        const s = params.prefilledSenderAddress;
        setSenderAddress(s);
        setSenderDetailAddress(s.addressDetail || '');
        const matchedP = (FALLBACK_VIETNAM_PROVINCES.find(
          (p) =>
            p.name.toLowerCase().includes(s.province.toLowerCase()) ||
            s.province.toLowerCase().includes(p.name.toLowerCase()),
        ) as unknown as VietnamProvince) || null;
        if (matchedP) {
          setSenderProvince(matchedP);
          setSenderWard({
            code: 1,
            name: s.district ? `${s.ward} (${s.district})` : s.ward,
            wardName: s.ward,
            district: s.district,
            codename: 'prefilled_ward',
            provinceCode: matchedP.code,
          });
        }
        if (s.hubCode) {
          const matchedH = allHubs.find((h) => h.code === s.hubCode) || {
            code: s.hubCode,
            name: s.hubName || 'Bưu cục gửi',
            province: s.province,
            addressDetail: s.addressDetail,
          };
          setSenderHub(matchedH);
        }
      }
      if (params.prefilledReceiverAddress) {
        const r = params.prefilledReceiverAddress;
        setReceiverAddress(r);
        setReceiverDetailAddress(r.addressDetail || '');
        const matchedP = (FALLBACK_VIETNAM_PROVINCES.find(
          (p) =>
            p.name.toLowerCase().includes(r.province.toLowerCase()) ||
            r.province.toLowerCase().includes(p.name.toLowerCase()),
        ) as unknown as VietnamProvince) || null;
        if (matchedP) {
          setReceiverProvince(matchedP);
          setReceiverWard({
            code: 1,
            name: r.district ? `${r.ward} (${r.district})` : r.ward,
            wardName: r.ward,
            district: r.district,
            codename: 'prefilled_ward',
            provinceCode: matchedP.code,
          });
        }
        if (r.hubCode) {
          const matchedH = allHubs.find((h) => h.code === r.hubCode) || {
            code: r.hubCode,
            name: r.hubName || 'Bưu cục nhận',
            province: r.province,
            addressDetail: r.addressDetail,
          };
          setReceiverHub(matchedH);
        }
      }
      if (params.prefilledWeightKg) setWeightKg(params.prefilledWeightKg);
      if (params.prefilledLengthCm) setLengthCm(params.prefilledLengthCm);
      if (params.prefilledWidthCm) setWidthCm(params.prefilledWidthCm);
      if (params.prefilledHeightCm) setHeightCm(params.prefilledHeightCm);
      if (params.prefilledHasCod !== undefined) setHasCod(params.prefilledHasCod);
      if (params.prefilledCodAmount) setCodAmount(params.prefilledCodAmount);
    }
  }, [route.params, allHubs]);

  // Calculate pricing quote dynamically from live backend pricing-service with debounce
  useEffect(() => {
    let isMounted = true;
    setIsCalculatingFee(true);

    const debounceTimer = setTimeout(async () => {
      if (!senderAddress || !receiverAddress) {
        if (isMounted) setIsCalculatingFee(false);
        return;
      }

      try {
        const quote = await pricingApi.calculateQuote({
          serviceType: serviceId,
          sender: {
            province: senderAddress.province,
            hubCode: senderAddress.hubCode,
          },
          receiver: {
            province: receiverAddress.province,
            hubCode: receiverAddress.hubCode,
          },
          package: {
            weightKg: Number(weightKg) || 0.5,
            dimensionsCm: {
              length: Number(lengthCm) || 10,
              width: Number(widthCm) || 10,
              height: Number(heightCm) || 5,
            },
            declaredValue: Number(declaredValue) || 0,
          },
          codAmount: hasCod ? Number(codAmount) || 0 : 0,
        });

        if (isMounted && quote?.totalFee) {
          setLiveFee(quote.totalFee);
          setLiveQuote(quote);
        }
      } catch {
        const fallback = computeFallbackPricing({
          serviceType: serviceId,
          senderProvince: senderAddress?.province,
          receiverProvince: receiverAddress?.province,
          weightKg: Number(weightKg) || 0.5,
          lengthCm: Number(lengthCm) || 10,
          widthCm: Number(widthCm) || 10,
          heightCm: Number(heightCm) || 5,
          codAmount: hasCod ? Number(codAmount) || 0 : 0,
          declaredValue: Number(declaredValue) || 0,
        });
        if (isMounted) {
          setLiveFee(fallback);
        }
      } finally {
        if (isMounted) {
          setIsCalculatingFee(false);
        }
      }
    }, 300);

    return () => {
      isMounted = false;
      clearTimeout(debounceTimer);
    };
  }, [
    serviceId,
    weightKg,
    lengthCm,
    widthCm,
    heightCm,
    declaredValue,
    hasCod,
    codAmount,
    senderAddress?.province,
    senderAddress?.hubCode,
    receiverAddress?.province,
    receiverAddress?.hubCode,
  ]);

  const [modalConfig, setModalConfig] = useState<{
    visible: boolean;
    variant: ModalVariant;
    title: string;
    message: string;
    onConfirm?: () => void;
  }>({
    visible: false,
    variant: 'warning',
    title: '',
    message: '',
  });

  const showModal = (
    title: string,
    message: string,
    variant: ModalVariant = 'warning',
    onConfirm?: () => void,
  ) => {
    setModalConfig({
      visible: true,
      variant,
      title,
      message,
      onConfirm,
    });
  };

  const handleNextStep = async () => {
    if (step === 1) {
      if (!senderName.trim() || !senderPhone.trim()) {
        showModal('Thiếu thông tin', 'Vui lòng nhập tên và số điện thoại người gửi.');
        return;
      }
      if (pickupMethod === 'DROP_OFF' && !senderAddress) {
        showModal('Thiếu thông tin', 'Vui lòng chọn bưu cục tiếp nhận gửi hàng.');
        return;
      }
      if (pickupMethod === 'PICKUP') {
        if (!senderAddress || !senderAddress.province || !senderAddress.ward || !senderAddress.addressDetail) {
          showModal('Thiếu thông tin', 'Vui lòng chọn Tỉnh/Thành, Phường/Xã và nhập địa chỉ chi tiết lấy hàng.');
          return;
        }
      }
      if (!receiverName.trim() || !receiverPhone.trim()) {
        showModal('Thiếu thông tin', 'Vui lòng nhập tên và số điện thoại người nhận.');
        return;
      }
      if (!receiverAddress || !receiverAddress.province || !receiverAddress.ward || !receiverAddress.addressDetail) {
        showModal('Thiếu thông tin', 'Vui lòng chọn Tỉnh/Thành, Phường/Xã và nhập địa chỉ chi tiết người nhận.');
        return;
      }
      setStep(2);
    } else if (step === 2) {
      if (!itemName.trim() || !weightKg.trim()) {
        showModal('Thiếu thông tin', 'Vui lòng nhập tên hàng hóa và khối lượng.');
        return;
      }
      setStep(3);
    } else {
      // Step 3 -> Create Shipment on Live Backend using SAME Merchant API & DTO
      const token = authStore.getAccessToken() || session?.accessToken;
      if (!token) {
        showModal('Phiên làm việc', 'Vui lòng đăng nhập lại để tiếp tục tạo đơn.', 'warning', () => navigation.replace('Login'));
        return;
      }

      if (!senderAddress || !receiverAddress) {
        showModal('Lỗi địa chỉ', 'Vui lòng chọn đầy đủ địa chỉ gửi và địa chỉ nhận.');
        return;
      }

      setSubmitting(true);
      try {
        const senderCoords = senderAddress.latitude && senderAddress.longitude
          ? { latitude: senderAddress.latitude, longitude: senderAddress.longitude }
          : null;
        const receiverCoords = receiverAddress.latitude && receiverAddress.longitude
          ? { latitude: receiverAddress.latitude, longitude: receiverAddress.longitude }
          : null;

        const metadataPayload = {
          createdBy: {
            username: user?.username || senderPhone,
            userId: user?.id || senderPhone,
          },
          createdByUsername: user?.username || senderPhone,
          createdByUserId: user?.id || senderPhone,
          sender: {
            name: senderName.trim(),
            phone: senderPhone.trim(),
            address: senderAddress.composedAddress,
            addressDetail: senderAddress.addressDetail,
            province: senderAddress.province,
            district: senderAddress.district,
            ward: senderAddress.ward,
            hubCode: senderAddress.hubCode,
            latitude: senderCoords?.latitude,
            longitude: senderCoords?.longitude,
            coordinate: senderCoords ?? undefined,
          },
          receiver: {
            name: receiverName.trim(),
            phone: receiverPhone.trim(),
            address: receiverAddress.composedAddress,
            addressDetail: receiverAddress.addressDetail,
            region: receiverAddress.province,
            province: receiverAddress.province,
            district: receiverAddress.district,
            ward: receiverAddress.ward,
            hubCode: receiverAddress.hubCode,
            latitude: receiverCoords?.latitude,
            longitude: receiverCoords?.longitude,
            coordinate: receiverCoords ?? undefined,
          },
          pickupLatitude: senderCoords?.latitude,
          pickupLongitude: senderCoords?.longitude,
          pickupCoordinate: senderCoords ?? undefined,
          deliveryLatitude: receiverCoords?.latitude,
          deliveryLongitude: receiverCoords?.longitude,
          deliveryCoordinate: receiverCoords ?? undefined,
          pickupType: pickupMethod,
          package: {
            itemType: itemName.trim(),
            itemName: itemName.trim(),
            weightKg: Number(weightKg) || 0.5,
            dimensionsCm: {
              length: Number(lengthCm) || 10,
              width: Number(widthCm) || 10,
              height: Number(heightCm) || 5,
            },
            declaredValue: Number(declaredValue) || 0,
          },
          service: {
            type: serviceId,
            pickupType: pickupMethod,
          },
          codAmount: hasCod ? Number(codAmount) || 0 : 0,
          deliveryNote: notes.trim() || null,
          estimatedFee: liveFee,
          shippingFee: liveFee,
          payerType,
          payer: payerType,
          paymentMethod: (payerType === 'RECEIVER' ? 'RECEIVER_COD' : shippingPaymentMethod) as 'VIETQR' | 'CASH' | 'RECEIVER_COD',
          shippingPaymentMethod: (payerType === 'RECEIVER' ? 'RECEIVER_COD' : shippingPaymentMethod) as 'VIETQR' | 'CASH' | 'RECEIVER_COD',
          shippingPaymentStatus: (payerType === 'RECEIVER' ? 'PAY_AT_DELIVERY' : 'UNPAID') as 'PAID' | 'UNPAID' | 'PAY_AT_DELIVERY',
          payment: {
            payer: payerType,
            shippingFee: liveFee,
            codAmount: hasCod ? Number(codAmount) || 0 : 0,
            shippingPaymentMethod: (payerType === 'RECEIVER' ? 'RECEIVER_COD' : shippingPaymentMethod) as 'VIETQR' | 'CASH' | 'RECEIVER_COD',
            shippingPaymentStatus: (payerType === 'RECEIVER' ? 'PAY_AT_DELIVERY' : 'UNPAID') as 'PAID' | 'UNPAID' | 'PAY_AT_DELIVERY',
            receiverPayableAmount:
              (hasCod ? Number(codAmount) || 0 : 0) + (payerType === 'RECEIVER' ? liveFee : 0),
          },
          originHubCode: senderAddress.hubCode,
          destinationHubCode: receiverAddress.hubCode,
          currentHubCode: senderAddress.hubCode,
          currentLocation: senderAddress.hubCode,
          senderHubCode: senderAddress.hubCode,
          receiverHubCode: receiverAddress.hubCode,
          routing: {
            originHubCode: senderAddress.hubCode,
            destinationHubCode: receiverAddress.hubCode,
          },
          pricing: liveQuote
            ? {
                quoteId: liveQuote.quoteId,
                currency: 'VND',
                totalFee: liveQuote.totalFee,
                serviceType: liveQuote.serviceType,
                actualWeightKg: liveQuote.actualWeightKg,
                volumetricWeightKg: liveQuote.volumetricWeightKg,
                chargeableWeightKg: liveQuote.chargeableWeightKg,
                source: 'pricing-service',
              }
            : null,
          source: 'customer-mobile',
          senderBankAccount: (await bankAccountStore.getBankAccount()) || undefined,
        };

        const createdShipment = await shipmentApi.createShipment(token, metadataPayload);

        navigation.replace('CreateOrderSuccess', {
          orderCode: createdShipment.code,
          shippingFeeVnd: liveFee,
          codAmountVnd: hasCod ? Number(codAmount) || 0 : 0,
          payerType,
          shippingPaymentMethod: payerType === 'RECEIVER' ? 'RECEIVER_COD' : shippingPaymentMethod,
        });
      } catch (error) {
        const msg = error instanceof ApiClientError ? error.message : 'Tạo vận đơn thất bại.';
        showModal('Lỗi tạo đơn', msg, 'error');
      } finally {
        setSubmitting(false);
      }
    }
  };

  const handlePrevStep = () => {
    if (step > 1) {
      setStep((prev) => prev - 1);
    } else {
      navigation.goBack();
    }
  };

  const handleGoToStep = (targetStep: number) => {
    if (targetStep === step) return;
    if (targetStep < step) {
      // Cho phép ấn quay lại xem các bước trước tự do
      setStep(targetStep);
      return;
    }
    // Khi ấn tới bước tiếp theo, xác thực dữ liệu bước trước
    if (targetStep === 2 && step === 1) {
      if (!senderName.trim() || !senderPhone.trim()) {
        showModal('Thiếu thông tin', 'Vui lòng nhập tên và số điện thoại người gửi.');
        return;
      }
      if (!senderAddress) {
        showModal('Thiếu thông tin', 'Vui lòng chọn địa chỉ / bưu cục gửi hàng.');
        return;
      }
      if (!receiverName.trim() || !receiverPhone.trim()) {
        showModal('Thiếu thông tin', 'Vui lòng nhập tên và số điện thoại người nhận.');
        return;
      }
      if (!receiverAddress) {
        showModal('Thiếu thông tin', 'Vui lòng chọn địa chỉ người nhận.');
        return;
      }
      setStep(2);
    } else if (targetStep === 3) {
      if (step === 1) {
        if (!senderName.trim() || !senderPhone.trim() || !senderAddress) {
          showModal('Thiếu thông tin', 'Vui lòng điền đầy đủ thông tin gửi ở Bước 1.');
          return;
        }
        if (!receiverName.trim() || !receiverPhone.trim() || !receiverAddress) {
          showModal('Thiếu thông tin', 'Vui lòng điền đầy đủ thông tin nhận ở Bước 1.');
          return;
        }
      }
      if (!itemName.trim() || !weightKg.trim()) {
        showModal('Thiếu thông tin', 'Vui lòng nhập tên hàng hóa và khối lượng ở Bước 2.');
        return;
      }
      setStep(3);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
    >
      <AppHeader title="Tạo đơn hàng mới" onBackPress={handlePrevStep} />
      <StepIndicator currentStep={step} onStepPress={handleGoToStep} />

      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* STEP 1: ĐỊA CHỈ GỬI & NHẬN (Lấy từ Database Masterdata) */}
        {step === 1 ? (
          <View style={styles.stepBlock}>
            {/* HÌNH THỨC GỬI HÀNG */}
            <View style={styles.card}>
              <View style={styles.cardTitleRow}>
                <Ionicons name="swap-horizontal" size={20} color={colors.primary} />
                <Text style={styles.cardTitle}>Hình thức gửi hàng</Text>
              </View>

              <View style={styles.methodChoiceRow}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  style={[
                    styles.methodChoiceBtn,
                    pickupMethod === 'PICKUP' && styles.methodChoiceBtnActive,
                  ]}
                  onPress={() => handleSelectPickupMethod('PICKUP')}
                >
                  <View
                    style={[
                      styles.methodChoiceIconCircle,
                      pickupMethod === 'PICKUP' && styles.methodChoiceIconCircleActive,
                    ]}
                  >
                    <Ionicons
                      name="home"
                      size={18}
                      color={pickupMethod === 'PICKUP' ? colors.surface : colors.primary}
                    />
                  </View>
                  <Text
                    style={[
                      styles.methodChoiceTitle,
                      pickupMethod === 'PICKUP' && styles.methodChoiceTitleActive,
                    ]}
                  >
                    Lấy hàng tại nhà
                  </Text>
                  <Text style={styles.methodChoiceDesc}>
                    Bưu tá đến tận nơi nhận theo địa chỉ của bạn
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  style={[
                    styles.methodChoiceBtn,
                    pickupMethod === 'DROP_OFF' && styles.methodChoiceBtnActive,
                  ]}
                  onPress={() => handleSelectPickupMethod('DROP_OFF')}
                >
                  <View
                    style={[
                      styles.methodChoiceIconCircle,
                      pickupMethod === 'DROP_OFF' && styles.methodChoiceIconCircleActive,
                    ]}
                  >
                    <Ionicons
                      name="business"
                      size={18}
                      color={pickupMethod === 'DROP_OFF' ? colors.surface : colors.primary}
                    />
                  </View>
                  <Text
                    style={[
                      styles.methodChoiceTitle,
                      pickupMethod === 'DROP_OFF' && styles.methodChoiceTitleActive,
                    ]}
                  >
                    Gửi tại bưu cục
                  </Text>
                  <Text style={styles.methodChoiceDesc}>
                    Tự mang hàng ra bưu cục Nexus gần nhất
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* SENDER CARD */}
            <View style={styles.card}>
              <View style={styles.cardTitleRow}>
                <Ionicons name="location" size={20} color={colors.info} />
                <Text style={styles.cardTitle}>Thông tin người gửi</Text>
              </View>

              {pickupMethod === 'DROP_OFF' ? (
                /* DROP-OFF MODE: Chọn Bưu cục gửi */
                <View style={styles.modeSection}>
                  <InputField
                    label="Họ và tên người gửi"
                    placeholder="Nhập tên người gửi"
                    value={senderName}
                    onChangeText={setSenderName}
                    required
                  />
                  <InputField
                    label="Số điện thoại người gửi"
                    placeholder="09xxxxxxxx"
                    keyboardType="phone-pad"
                    value={senderPhone}
                    onChangeText={setSenderPhone}
                    required
                  />

                  <Text style={styles.fieldLabel}>Bưu cục tiếp nhận gửi hàng (Nexus Hub) *</Text>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    style={[styles.addressBoxSelect, !senderAddress && styles.addressBoxUnselected]}
                    onPress={() => setShowHubPickerModal(true)}
                  >
                    {senderAddress ? (
                      <View style={styles.addressBoxTextCol}>
                        <Text style={styles.addressComposedText}>{senderAddress.hubName}</Text>
                        <Text style={styles.addressHubText}>
                          [{senderAddress.hubCode}] • {senderAddress.addressDetail || senderAddress.province}
                        </Text>
                      </View>
                    ) : (
                      <Text style={styles.addressPlaceholderText}>+ Bấm để chọn Bưu cục tiếp nhận gửi hàng</Text>
                    )}
                    <Ionicons name="chevron-forward" size={20} color={colors.primary} />
                  </TouchableOpacity>
                </View>
              ) : (
                /* PICKUP MODE: Lấy tận nhà */
                <>
                  {/* MODE SELECTOR: SAVED ADDRESS vs MANUAL ENTRY */}
                  <View style={styles.senderModeGroup}>
                    <TouchableOpacity
                      activeOpacity={0.8}
                      style={[styles.senderModePill, senderAddressMode === 'SAVED' && styles.senderModePillActive]}
                      onPress={() => handleSelectSenderMode('SAVED')}
                    >
                      <Ionicons
                        name={senderAddressMode === 'SAVED' ? 'radio-button-on' : 'radio-button-off'}
                        size={17}
                        color={senderAddressMode === 'SAVED' ? colors.primary : colors.textMuted}
                      />
                      <Text style={[styles.senderModeText, senderAddressMode === 'SAVED' && styles.senderModeTextActive]}>
                        Địa chỉ của tôi (Mặc định)
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      style={[styles.senderModePill, senderAddressMode === 'MANUAL' && styles.senderModePillActive]}
                      onPress={() => handleSelectSenderMode('MANUAL')}
                    >
                      <Ionicons
                        name={senderAddressMode === 'MANUAL' ? 'radio-button-on' : 'radio-button-off'}
                        size={17}
                        color={senderAddressMode === 'MANUAL' ? colors.primary : colors.textMuted}
                      />
                      <Text style={[styles.senderModeText, senderAddressMode === 'MANUAL' && styles.senderModeTextActive]}>
                        Tự nhập địa chỉ mới
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {senderAddressMode === 'SAVED' ? (
                    <View style={styles.modeSection}>
                      <TouchableOpacity
                        activeOpacity={0.8}
                        style={styles.pickSavedBtn}
                        onPress={() => setShowSavedAddressPickerModal(true)}
                      >
                        <Ionicons name="book-outline" size={16} color={colors.primary} />
                        <Text style={styles.pickSavedBtnText}>Đổi từ danh sách Địa chỉ của tôi</Text>
                        <Ionicons name="chevron-forward" size={16} color={colors.primary} />
                      </TouchableOpacity>

                      <InputField
                        label="Họ và tên người gửi"
                        placeholder="Nhập tên người gửi"
                        value={senderName}
                        onChangeText={setSenderName}
                        required
                      />
                      <InputField
                        label="Số điện thoại người gửi"
                        placeholder="09xxxxxxxx"
                        keyboardType="phone-pad"
                        value={senderPhone}
                        onChangeText={setSenderPhone}
                        required
                      />

                      <Text style={styles.fieldLabel}>Địa chỉ lấy hàng (Đã chọn từ Địa chỉ của tôi) *</Text>
                      <TouchableOpacity
                        activeOpacity={0.8}
                        style={[styles.addressBoxSelect, !senderAddress && styles.addressBoxUnselected]}
                        onPress={() => setShowSavedAddressPickerModal(true)}
                      >
                        {senderAddress ? (
                          <View style={styles.addressBoxTextCol}>
                            <Text style={styles.addressComposedText}>{senderAddress.composedAddress}</Text>
                            <Text style={styles.addressHubText}>Bưu cục gửi: {senderAddress.hubName} [{senderAddress.hubCode}]</Text>
                          </View>
                        ) : (
                          <Text style={styles.addressPlaceholderText}>+ Bấm để chọn từ danh sách Địa chỉ của tôi</Text>
                        )}
                        <Ionicons name="chevron-forward" size={20} color={colors.primary} />
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={styles.modeSection}>
                      <InputField
                        label="Họ và tên người gửi"
                        placeholder="Nhập tên người gửi mới"
                        value={senderName}
                        onChangeText={setSenderName}
                        required
                      />
                      <InputField
                        label="Số điện thoại người gửi"
                        placeholder="09xxxxxxxx"
                        keyboardType="phone-pad"
                        value={senderPhone}
                        onChangeText={setSenderPhone}
                        required
                      />

                      {/* TỈNH / THÀNH PHỐ GỬI */}
                      <Text style={styles.fieldLabel}>Tỉnh / Thành phố lấy hàng *</Text>
                      <TouchableOpacity
                        activeOpacity={0.7}
                        style={styles.formPickerSelectBtn}
                        onPress={() => setShowSenderProvincePicker(true)}
                      >
                        <Text style={[styles.formPickerSelectText, !senderProvince && styles.formPickerPlaceholder]}>
                          {senderProvince?.name || 'Chọn Tỉnh / Thành phố lấy hàng (34 Tỉnh/TP khả dụng)'}
                        </Text>
                        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                      </TouchableOpacity>

                      {/* PHƯỜNG / XÃ & BƯU CỤC LẤY HÀNG */}
                      <Text style={styles.fieldLabel}>Phường / Xã & Bưu cục tiếp nhận *</Text>
                      <TouchableOpacity
                        activeOpacity={0.7}
                        style={[styles.formPickerSelectBtn, !senderProvince && styles.formPickerSelectBtnDisabled]}
                        disabled={!senderProvince}
                        onPress={() => {
                          if (senderProvince) setShowSenderWardPicker(true);
                        }}
                      >
                        <Text style={[styles.formPickerSelectText, !senderWard && styles.formPickerPlaceholder]}>
                          {senderWard
                            ? `${senderWard.wardName || senderWard.name} - ${senderHub?.name || 'Bưu cục'} (${senderHub?.code || ''})`
                            : senderProvince
                            ? 'Chọn Phường / Xã & Bưu cục tiếp nhận'
                            : 'Vui lòng chọn Tỉnh / Thành trước'}
                        </Text>
                        <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                      </TouchableOpacity>

                      {/* ĐỊA CHỈ CHI TIẾT LẤY HÀNG */}
                      <InputField
                        label="Địa chỉ chi tiết lấy hàng (Số nhà, tên đường, tòa nhà...) *"
                        placeholder="Ví dụ: 123 Nguyễn Trãi, Tòa Landmark 81..."
                        value={senderDetailAddress}
                        onChangeText={handleSenderDetailAddressChange}
                        required
                      />

                      {/* BƯU CỤC TIẾP NHẬN GỬI */}
                      {senderHub ? (
                        <View style={styles.hubResolvedBanner}>
                          <View style={styles.hubResolvedBannerHeader}>
                            <Ionicons name="business" size={16} color={colors.primary} />
                            <Text style={styles.hubResolvedBannerTitle}>Bưu cục tiếp nhận lấy hàng</Text>
                          </View>
                          <Text style={styles.hubResolvedBannerName}>
                            [{senderHub.code}] {senderHub.name}
                          </Text>
                          <Text style={styles.hubResolvedBannerAddress}>
                            Khu vực: {senderHub.province} {senderHub.addressDetail ? `• ${senderHub.addressDetail}` : ''}
                          </Text>
                        </View>
                      ) : null}

                      {/* GPS MAP LINK BUTTON */}
                      <TouchableOpacity
                        style={styles.gpsMapLinkBtn}
                        onPress={() => setShowSenderMapModal(true)}
                      >
                        <Ionicons name="map-outline" size={15} color={colors.primary} />
                        <Text style={styles.gpsMapLinkBtnText}>Hoặc chọn nhanh vị trí trên bản đồ GPS</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </>
              )}
            </View>

            {/* RECEIVER CARD */}
            <View style={styles.card}>
              <View style={styles.cardTitleRow}>
                <Ionicons name="location" size={20} color={colors.primary} />
                <Text style={styles.cardTitle}>Thông tin người nhận</Text>
              </View>

              <InputField
                label="Họ và tên người nhận"
                placeholder="Nhập tên người nhận"
                value={receiverName}
                onChangeText={setReceiverName}
                required
              />
              <InputField
                label="Số điện thoại người nhận"
                placeholder="09xxxxxxxx"
                keyboardType="phone-pad"
                value={receiverPhone}
                onChangeText={setReceiverPhone}
                required
              />

              {/* TỈNH / THÀNH PHỐ NHẬN (Chuẩn 100% Form Admin & Merchant) */}
              <Text style={styles.fieldLabel}>Tỉnh / Thành phố nhận *</Text>
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.formPickerSelectBtn}
                onPress={() => setShowReceiverProvincePicker(true)}
              >
                <Text style={[styles.formPickerSelectText, !receiverProvince && styles.formPickerPlaceholder]}>
                  {receiverProvince?.name || 'Chọn Tỉnh / Thành phố nhận (34 Tỉnh/TP khả dụng)'}
                </Text>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </TouchableOpacity>

              {/* PHƯỜNG / XÃ & BƯU CỤC PHÁT (Chuẩn 100% Form Admin & Merchant) */}
              <Text style={styles.fieldLabel}>Phường / Xã & Bưu cục phát *</Text>
              <TouchableOpacity
                activeOpacity={0.7}
                style={[styles.formPickerSelectBtn, !receiverProvince && styles.formPickerSelectBtnDisabled]}
                disabled={!receiverProvince}
                onPress={() => {
                  if (receiverProvince) setShowReceiverWardPicker(true);
                }}
              >
                <Text style={[styles.formPickerSelectText, !receiverWard && styles.formPickerPlaceholder]}>
                  {receiverWard
                    ? `${receiverWard.wardName || receiverWard.name} - ${receiverHub?.name || 'Bưu cục phụ trách'} (${receiverHub?.code || ''})`
                    : receiverProvince
                    ? 'Chọn Phường / Xã & Bưu cục phát'
                    : 'Vui lòng chọn Tỉnh / Thành trước'}
                </Text>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </TouchableOpacity>

              {/* ĐỊA CHỈ CHI TIẾT NGƯỜI NHẬN */}
              <InputField
                label="Địa chỉ chi tiết người nhận (Số nhà, tên đường, tòa nhà...) *"
                placeholder="Ví dụ: 123 Nguyễn Trãi, Tòa nhà Landmark 81..."
                value={receiverDetailAddress}
                onChangeText={handleReceiverDetailAddressChange}
                required
              />

              {/* BƯU CỤC PHÁT TIẾP NHẬN */}
              {receiverHub ? (
                <View style={styles.hubResolvedBanner}>
                  <View style={styles.hubResolvedBannerHeader}>
                    <Ionicons name="business" size={16} color={colors.primary} />
                    <Text style={styles.hubResolvedBannerTitle}>Bưu cục phát tiếp nhận</Text>
                  </View>
                  <Text style={styles.hubResolvedBannerName}>
                    [{receiverHub.code}] {receiverHub.name}
                  </Text>
                  <Text style={styles.hubResolvedBannerAddress}>
                    Khu vực: {receiverHub.province} {receiverHub.addressDetail ? `• ${receiverHub.addressDetail}` : ''}
                  </Text>
                </View>
              ) : null}

              {/* GPS MAP LINK BUTTON */}
              <TouchableOpacity
                style={styles.gpsMapLinkBtn}
                onPress={() => setShowReceiverMapModal(true)}
              >
                <Ionicons name="map-outline" size={15} color={colors.primary} />
                <Text style={styles.gpsMapLinkBtnText}>Hoặc chọn nhanh vị trí trên bản đồ GPS</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* STEP 2: THÔNG TIN HÀNG HÓA */}
        {step === 2 ? (
          <View style={styles.stepBlock}>
            <View style={styles.card}>
              <View style={styles.cardTitleRow}>
                <Ionicons name="cube" size={20} color={colors.primary} />
                <Text style={styles.cardTitle}>Thông tin bưu gửi</Text>
              </View>

              <InputField
                label="Tên hàng hóa"
                placeholder="Ví dụ: Quần áo, Điện thoại, Sách..."
                value={itemName}
                onChangeText={setItemName}
                required
              />

              <InputField
                label="Khối lượng (kg)"
                placeholder="0.5"
                keyboardType="decimal-pad"
                value={weightKg}
                onChangeText={setWeightKg}
                required
              />

              <Text style={styles.fieldGroupLabel}>Kích thước (Dài x Rộng x Cao cm)</Text>
              <View style={styles.rowThreeCols}>
                <View style={styles.col}>
                  <InputField
                    placeholder="Dài"
                    keyboardType="number-pad"
                    value={lengthCm}
                    onChangeText={setLengthCm}
                  />
                </View>
                <View style={styles.col}>
                  <InputField
                    placeholder="Rộng"
                    keyboardType="number-pad"
                    value={widthCm}
                    onChangeText={setWidthCm}
                  />
                </View>
                <View style={styles.col}>
                  <InputField
                    placeholder="Cao"
                    keyboardType="number-pad"
                    value={heightCm}
                    onChangeText={setHeightCm}
                  />
                </View>
              </View>

              <InputField
                label="Giá trị hàng hóa (VNĐ)"
                placeholder="500.000"
                keyboardType="number-pad"
                value={declaredValue}
                onChangeText={setDeclaredValue}
              />

              <TouchableOpacity
                activeOpacity={0.8}
                style={styles.checkboxRow}
                onPress={() => setHasCod(!hasCod)}
              >
                <View style={[styles.checkbox, hasCod && styles.checkboxActive]}>
                  {hasCod ? <Ionicons name="checkmark" size={14} color={colors.surface} /> : null}
                </View>
                <Text style={styles.checkboxLabel}>Thu hộ tiền COD</Text>
              </TouchableOpacity>

              {hasCod ? (
                <InputField
                  label="Số tiền thu hộ COD (VNĐ)"
                  placeholder="500.000"
                  keyboardType="number-pad"
                  value={codAmount}
                  onChangeText={setCodAmount}
                  required
                />
              ) : null}
            </View>
          </View>
        ) : null}

        {/* STEP 3: DỊCH VỤ CƯỚC PHÍ & XÁC NHẬN */}
        {step === 3 ? (
          <View style={styles.stepBlock}>
            {/* SERVICE SELECTION */}
            <View style={styles.card}>
              <View style={styles.cardTitleRow}>
                <Ionicons name="pricetags" size={20} color={colors.primary} />
                <Text style={styles.cardTitle}>Chọn dịch vụ chuyển phát</Text>
              </View>

              {MOCK_SHIPPING_SERVICES.map((srv) => {
                const isSelected = serviceId === srv.id;
                return (
                  <TouchableOpacity
                    key={srv.id}
                    activeOpacity={0.8}
                    style={[styles.serviceCardOption, isSelected && styles.serviceCardOptionActive]}
                    onPress={() => setServiceId(srv.id)}
                  >
                    <View style={styles.serviceHeaderRow}>
                      <View style={styles.serviceTitleRow}>
                        <View style={[styles.radioCircle, isSelected && styles.radioCircleActive]}>
                          {isSelected ? <View style={styles.radioDot} /> : null}
                        </View>
                        <Text style={[styles.serviceName, isSelected && styles.serviceNameActive]}>
                          {srv.name}
                        </Text>
                      </View>
                      <Text style={styles.serviceFee}>
                        {isSelected ? (isCalculatingFee ? 'Đang tính...' : formatVnd(liveFee)) : formatVnd(srv.fee)}
                      </Text>
                    </View>
                    <Text style={styles.serviceEst}>{srv.estimatedHours}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* PAYER & PAYMENT METHOD SELECTION */}
            <View style={styles.card}>
              <View style={styles.cardTitleRow}>
                <Ionicons name="wallet-outline" size={20} color={colors.primary} />
                <Text style={styles.cardTitle}>Bên thanh toán cước vận chuyển</Text>
              </View>

              <View style={styles.payerOptionRow}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  style={[styles.payerCard, payerType === 'SENDER' && styles.payerCardActive]}
                  onPress={() => setPayerType('SENDER')}
                >
                  <View style={styles.payerHeaderRow}>
                    <Text style={[styles.payerTitle, payerType === 'SENDER' && styles.payerTitleActive]}>
                      Người gửi trả
                    </Text>
                    <View style={[styles.radioCircle, payerType === 'SENDER' && styles.radioCircleActive]}>
                      {payerType === 'SENDER' ? <View style={styles.radioDot} /> : null}
                    </View>
                  </View>
                  <Text style={styles.payerDesc}>Freeship cho người nhận</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  style={[styles.payerCard, payerType === 'RECEIVER' && styles.payerCardActive]}
                  onPress={() => setPayerType('RECEIVER')}
                >
                  <View style={styles.payerHeaderRow}>
                    <Text style={[styles.payerTitle, payerType === 'RECEIVER' && styles.payerTitleActive]}>
                      Người nhận trả
                    </Text>
                    <View style={[styles.radioCircle, payerType === 'RECEIVER' && styles.radioCircleActive]}>
                      {payerType === 'RECEIVER' ? <View style={styles.radioDot} /> : null}
                    </View>
                  </View>
                  <Text style={styles.payerDesc}>Bưu tá thu cước khi giao</Text>
                </TouchableOpacity>
              </View>

              {payerType === 'SENDER' ? (
                <View style={styles.payMethodBox}>
                  <Text style={styles.payMethodTitle}>Hình thức người gửi thanh toán cước:</Text>
                  <View style={styles.payMethodRow}>
                    <TouchableOpacity
                      activeOpacity={0.8}
                      style={[
                        styles.payMethodChip,
                        shippingPaymentMethod === 'VIETQR' && styles.payMethodChipActive,
                      ]}
                      onPress={() => setShippingPaymentMethod('VIETQR')}
                    >
                      <Ionicons
                        name="qr-code-outline"
                        size={16}
                        color={shippingPaymentMethod === 'VIETQR' ? '#FFFFFF' : colors.primary}
                      />
                      <Text
                        style={[
                          styles.payMethodChipText,
                          shippingPaymentMethod === 'VIETQR' && styles.payMethodChipTextActive,
                        ]}
                      >
                        Quét VietQR ngay
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      style={[
                        styles.payMethodChip,
                        shippingPaymentMethod === 'CASH' && styles.payMethodChipActive,
                      ]}
                      onPress={() => setShippingPaymentMethod('CASH')}
                    >
                      <Ionicons
                        name="cash-outline"
                        size={16}
                        color={shippingPaymentMethod === 'CASH' ? '#FFFFFF' : colors.primary}
                      />
                      <Text
                        style={[
                          styles.payMethodChipText,
                          shippingPaymentMethod === 'CASH' && styles.payMethodChipTextActive,
                        ]}
                      >
                        Tiền mặt khi gửi
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.payMethodHint}>
                    {shippingPaymentMethod === 'VIETQR'
                      ? 'Chỉ cần quét mã VietQR để chuyển khoản tự động. Nếu thoát trước khi thanh toán, đơn sẽ lưu ở trạng thái Chờ thanh toán (chưa tạo vận hành).'
                      : 'Thanh toán tiền mặt trực tiếp cho bưu tá lúc đến lấy hàng hoặc tại bưu cục.'}
                  </Text>
                </View>
              ) : (
                <View style={styles.receiverPayNotice}>
                  <Ionicons name="information-circle-outline" size={16} color="#B45309" />
                  <Text style={styles.receiverPayNoticeText}>
                    Khi giao hàng, bưu tá sẽ thu từ người nhận tổng cộng{' '}
                    {formatVnd((hasCod ? Number(codAmount) || 0 : 0) + liveFee)} (COD + Cước vận chuyển).
                  </Text>
                </View>
              )}
            </View>

            {/* EXTRA SERVICES & NOTES */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Ghi chú & Dịch vụ cộng thêm</Text>

              <InputField
                label="Ghi chú giao hàng"
                placeholder="Ví dụ: Giao giờ hành chính..."
                value={notes}
                onChangeText={setNotes}
              />

              <TouchableOpacity
                activeOpacity={0.8}
                style={styles.checkboxRow}
                onPress={() => setExtraCheckGoods(!extraCheckGoods)}
              >
                <View style={[styles.checkbox, extraCheckGoods && styles.checkboxActive]}>
                  {extraCheckGoods ? <Ionicons name="checkmark" size={14} color={colors.surface} /> : null}
                </View>
                <Text style={styles.checkboxLabel}>Cho người nhận đồng kiểm (xem hàng)</Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.8}
                style={styles.checkboxRow}
                onPress={() => setExtraInsurance(!extraInsurance)}
              >
                <View style={[styles.checkbox, extraInsurance && styles.checkboxActive]}>
                  {extraInsurance ? <Ionicons name="checkmark" size={14} color={colors.surface} /> : null}
                </View>
                <Text style={styles.checkboxLabel}>Bảo hiểm & khai giá an toàn</Text>
              </TouchableOpacity>
            </View>

            {/* SUMMARY REVIEW */}
            {(() => {
              const actW = Number(weightKg) || 0.5;
              const volW = Number(((Number(lengthCm || 10) * Number(widthCm || 10) * Number(heightCm || 10)) / 6000).toFixed(2));
              const chargeW = Math.max(actW, volW);
              const isVolApplied = volW > actW;

              return (
                <View style={styles.summaryCard}>
                  <Text style={styles.summaryTitle}>Tổng quan chi phí bưu gửi</Text>

                  {/* Khối so sánh trọng lượng IATA V/6000 */}
                  <View style={styles.weightCompareBox}>
                    <View style={styles.weightCompareRow}>
                      <Text style={styles.weightCompareLabel}>Cân thực: <Text style={styles.boldText}>{actW.toFixed(2)} kg</Text></Text>
                      <Text style={styles.weightCompareLabel}>Thể tích (V/6000): <Text style={styles.boldText}>{volW.toFixed(2)} kg</Text></Text>
                    </View>
                    <View style={styles.weightChargeRow}>
                      <Text style={styles.weightChargeLabel}>Khối lượng tính cước:</Text>
                      <Text style={styles.weightChargeVal}>
                        {chargeW.toFixed(2)} kg {isVolApplied ? '(Theo thể tích)' : '(Theo cân nặng)'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>Hình thức gửi hàng:</Text>
                    <Text style={styles.summaryVal}>
                      {pickupMethod === 'PICKUP' ? 'Lấy hàng tại nhà' : 'Gửi tại bưu cục'}
                    </Text>
                  </View>

                  {/* Chi tiết từng khoản cước nếu có breakdown từ API */}
                  {liveQuote?.breakdown && liveQuote.breakdown.length > 0 ? (
                    <View style={styles.breakdownList}>
                      {liveQuote.breakdown.map((item, idx) => (
                        <View key={idx} style={styles.summaryRow}>
                          <Text style={styles.breakdownItemLabel}>{item.label}:</Text>
                          <Text style={styles.breakdownItemVal}>{formatVnd(item.amount)}</Text>
                        </View>
                      ))}
                    </View>
                  ) : (
                    <View style={styles.summaryRow}>
                      <Text style={styles.summaryLabel}>Cước vận chuyển:</Text>
                      <Text style={styles.summaryVal}>{formatVnd(liveFee)}</Text>
                    </View>
                  )}

                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>Thu hộ COD:</Text>
                    <Text style={styles.summaryVal}>
                      {hasCod ? formatVnd(Number(codAmount) || 0) : '0đ'}
                    </Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>Bên trả cước:</Text>
                    <Text style={styles.summaryVal}>
                      {payerType === 'SENDER'
                        ? shippingPaymentMethod === 'VIETQR'
                          ? 'Người gửi (VietQR)'
                          : 'Người gửi (Tiền mặt)'
                        : 'Người nhận trả khi nhận'}
                    </Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>Người nhận trả khi giao:</Text>
                    <Text style={[styles.summaryVal, { color: '#047857' }]}>
                      {(() => {
                        const codVal = hasCod ? Number(codAmount) || 0 : 0;
                        const totalReceiver = codVal + (payerType === 'RECEIVER' ? liveFee : 0);
                        return totalReceiver > 0 ? formatVnd(totalReceiver) : '0đ (Không thu tiền)';
                      })()}
                    </Text>
                  </View>
                  <View style={styles.divider} />
                  <View style={styles.summaryRowTotal}>
                    <Text style={styles.summaryLabelTotal}>
                      {payerType === 'SENDER' ? 'NGƯỜI GỬI THANH TOÁN:' : 'NGƯỜI GỬI CẦN TRẢ:'}
                    </Text>
                    <Text style={styles.summaryValTotal}>
                      {isCalculatingFee
                        ? 'Đang tính...'
                        : payerType === 'SENDER'
                          ? formatVnd(liveFee)
                          : '0đ'}
                    </Text>
                  </View>

                  {/* Nút thuyết minh công thức tính cước */}
                  <TouchableOpacity
                    activeOpacity={0.7}
                    style={styles.formulaHelpBtn}
                    onPress={() => setShowFormulaHelp(!showFormulaHelp)}
                  >
                    <Ionicons name="information-circle-outline" size={16} color={colors.primary} />
                    <Text style={styles.formulaHelpBtnText}>
                      {showFormulaHelp ? 'Đóng thuyết minh cước' : 'Chi tiết công thức chiết tính'}
                    </Text>
                    <Ionicons name={showFormulaHelp ? 'chevron-up' : 'chevron-down'} size={14} color={colors.primary} />
                  </TouchableOpacity>

                  {showFormulaHelp ? (
                    <View style={styles.formulaHelpBox}>
                      <Text style={styles.formulaHelpTitle}>Quy chuẩn chiết tính cước bưu chính:</Text>
                      <Text style={styles.formulaHelpText}>
                        1. Khối lượng IATA: max(Cân thực tế, (Dài × Rộng × Cao)/6000){'\n'}
                        2. Cơ chế nấc: Cước cơ sở (0.5kg đầu) + Nấc 0.5kg vượt + Phụ phí tuyến vùng miền{'\n'}
                        3. Bảo mật: Người nhận chỉ thấy số tiền COD cần thanh toán, biểu phí dịch vụ của người gửi được bảo mật.
                      </Text>
                    </View>
                  ) : null}
                </View>
              );
            })()}
          </View>
        ) : null}

        {/* BUTTON FOOTER */}
        <View style={styles.footerRow}>
          {step > 1 ? (
            <TouchableOpacity style={styles.backStepBtn} onPress={handlePrevStep}>
              <Text style={styles.backStepBtnText}>Quay lại</Text>
            </TouchableOpacity>
          ) : null}

          <View style={styles.nextStepBtnCol}>
            <PrimaryButton
              title={step === 3 ? 'Xác nhận tạo đơn' : 'Tiếp tục'}
              onPress={handleNextStep}
              loading={submitting}
              size="lg"
            />
          </View>
        </View>
      </ScrollView>

      {/* STANDARD LOCATION PICKER MODALS (100% DATABASE HUB ADMIN) */}
      <StandardLocationPickerModal
        visible={showReceiverProvincePicker}
        type="PROVINCE"
        selectedProvince={receiverProvince}
        onSelectProvince={handleSelectReceiverProvince}
        onClose={() => setShowReceiverProvincePicker(false)}
        accessToken={session?.accessToken}
      />

      <StandardLocationPickerModal
        visible={showReceiverWardPicker}
        type="WARD_HUB"
        selectedProvince={receiverProvince}
        selectedWard={receiverWard}
        selectedHubCode={receiverHub?.code}
        onSelectWardAndHub={handleSelectReceiverWardAndHub}
        onClose={() => setShowReceiverWardPicker(false)}
        accessToken={session?.accessToken}
      />

      <LocationPickerMapModal
        visible={showReceiverMapModal}
        onClose={() => setShowReceiverMapModal(false)}
        onConfirmLocation={handleConfirmReceiverFromMap}
        accessToken={session?.accessToken}
      />

      <StandardLocationPickerModal
        visible={showSenderProvincePicker}
        type="PROVINCE"
        selectedProvince={senderProvince}
        onSelectProvince={handleSelectSenderProvince}
        onClose={() => setShowSenderProvincePicker(false)}
        accessToken={session?.accessToken}
      />

      <StandardLocationPickerModal
        visible={showSenderWardPicker}
        type="WARD_HUB"
        selectedProvince={senderProvince}
        selectedWard={senderWard}
        selectedHubCode={senderHub?.code}
        onSelectWardAndHub={handleSelectSenderWardAndHub}
        onClose={() => setShowSenderWardPicker(false)}
        accessToken={session?.accessToken}
      />

      <LocationPickerMapModal
        visible={showSenderMapModal}
        onClose={() => setShowSenderMapModal(false)}
        onConfirmLocation={handleConfirmSenderFromMap}
        accessToken={session?.accessToken}
      />

      {/* SAVED ADDRESS PICKER MODAL */}
      <SavedAddressPickerModal
        visible={showSavedAddressPickerModal}
        onClose={() => setShowSavedAddressPickerModal(false)}
        onSelectAddress={(picked) => {
          setSenderName(picked.name);
          setSenderPhone(picked.phone);
          const matchedHub = findHubForAddress(allHubs, picked.province || '', picked.ward || '', picked.district || '');
          const fallbackHub = resolveHubForAddress(picked.province || '', picked.ward || '', picked.district || '');
          const resolvedHubCode = matchedHub?.code || picked.hubCode || fallbackHub.hubCode;
          const resolvedHubName = matchedHub?.name || picked.hubName || fallbackHub.hubName;

          setSenderAddress({
            province: picked.province || '',
            district: picked.district || '',
            ward: picked.ward || '',
            addressDetail: picked.addressDetail || '',
            composedAddress: picked.composedAddress || '',
            hubCode: resolvedHubCode,
            hubName: resolvedHubName,
            latitude: picked.latitude,
            longitude: picked.longitude,
          });
        }}
        onManageAddresses={() => navigation.navigate('AddressManagement')}
      />

      <AppModal
        visible={modalConfig.visible}
        variant={modalConfig.variant}
        title={modalConfig.title}
        message={modalConfig.message}
        onConfirm={() => {
          setModalConfig((prev) => ({ ...prev, visible: false }));
          if (modalConfig.onConfirm) {
            modalConfig.onConfirm();
          }
        }}
      />
      {/* DROP-OFF HUB PICKER MODAL */}
      <Modal
        visible={showHubPickerModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowHubPickerModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.hubModalOverlay}
        >
          <View style={styles.hubModalContent}>
            <View style={styles.hubModalHeader}>
              <View>
                <Text style={styles.hubModalTitle}>Chọn Bưu Cục Gửi Hàng</Text>
                <Text style={styles.hubModalSubtitle}>
                  Chọn điểm bưu cục thuận tiện ({allHubs.length} bưu cục)
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setShowHubPickerModal(false)}
                style={styles.hubModalCloseBtn}
              >
                <Ionicons name="close" size={22} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <View style={styles.hubSearchContainer}>
              <Ionicons name="search" size={18} color={colors.textMuted} style={styles.hubSearchIcon} />
              <TextInput
                style={styles.hubSearchInput}
                placeholder="Tìm tên bưu cục, mã Hub, Tỉnh/Thành..."
                placeholderTextColor={colors.textMuted}
                value={hubSearchQuery}
                onChangeText={setHubSearchQuery}
              />
              {hubSearchQuery ? (
                <TouchableOpacity onPress={() => setHubSearchQuery('')}>
                  <Ionicons name="close-circle" size={18} color={colors.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>

            <ScrollView style={styles.hubListScroll} keyboardShouldPersistTaps="handled">
              {filteredHubs.map((hub) => {
                const isSelected = selectedDropOffHub?.code === hub.code;
                return (
                  <TouchableOpacity
                    key={hub.code}
                    activeOpacity={0.8}
                    style={[styles.hubItemCard, isSelected && styles.hubItemCardSelected]}
                    onPress={() => handleChooseDropOffHub(hub)}
                  >
                    <View style={styles.hubItemLeft}>
                      <View style={[styles.hubIconBox, isSelected && styles.hubIconBoxSelected]}>
                        <Ionicons
                          name="business"
                          size={20}
                          color={isSelected ? colors.surface : colors.primary}
                        />
                      </View>
                      <View style={styles.hubItemInfo}>
                        <Text style={[styles.hubItemName, isSelected && styles.hubItemNameSelected]}>
                          {hub.name}
                        </Text>
                        <Text style={styles.hubItemAddress}>
                          {hub.addressDetail || hub.province}
                        </Text>
                        <View style={styles.hubBadgeRow}>
                          <View style={styles.hubCodeBadge}>
                            <Text style={styles.hubCodeBadgeText}>{hub.code}</Text>
                          </View>
                          <Text style={styles.hubProvinceText}>{hub.province}</Text>
                        </View>
                      </View>
                    </View>
                    <Ionicons
                      name={isSelected ? 'checkmark-circle' : 'chevron-forward'}
                      size={20}
                      color={isSelected ? colors.primary : colors.textMuted}
                    />
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    padding: spacing.lg,
    paddingBottom: 220,
  },
  stepBlock: {
    gap: spacing.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    ...shadows.sm,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    marginLeft: 8,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 6,
    marginTop: spacing.xs,
  },
  addressBoxSelect: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.primaryLight,
    borderRadius: 14,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: 'rgba(29, 78, 216, 0.2)',
    marginBottom: spacing.md,
  },
  addressBoxUnselected: {
    backgroundColor: colors.background,
    borderColor: colors.border,
  },
  addressPlaceholderText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.primary,
  },
  addressBoxTextCol: {
    flex: 1,
    marginRight: spacing.sm,
  },
  addressComposedText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  addressHubText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
    marginTop: 4,
  },
  formPickerSelectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: 13,
    marginBottom: spacing.sm,
  },
  formPickerSelectBtnDisabled: {
    backgroundColor: '#f1f5f9',
    opacity: 0.7,
  },
  formPickerSelectText: {
    fontSize: 14,
    color: colors.textPrimary,
    fontWeight: '600',
    flex: 1,
    marginRight: 8,
  },
  formPickerPlaceholder: {
    color: colors.textMuted,
    fontWeight: '400',
  },
  hubResolvedBanner: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 12,
    padding: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  hubResolvedBannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  hubResolvedBannerTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textPrimary,
    flex: 1,
  },
  hubKhopBadge: {
    backgroundColor: colors.successLight,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  hubKhopBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.success,
  },
  hubResolvedBannerName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.primary,
  },
  hubResolvedBannerAddress: {
    fontSize: 11.5,
    color: colors.textSecondary,
    marginTop: 2,
  },
  gpsMapLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    alignSelf: 'flex-start',
    marginTop: 2,
    marginBottom: spacing.xs,
  },
  gpsMapLinkBtnText: {
    fontSize: 12.5,
    color: colors.primary,
    fontWeight: '600',
  },
  rowThreeCols: {
    flexDirection: 'row',
    gap: 8,
  },
  col: {
    flex: 1,
  },
  fieldGroupLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 6,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: spacing.xs,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  checkboxActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  checkboxLabel: {
    fontSize: 13,
    color: colors.textPrimary,
  },
  serviceCardOption: {
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 12,
    padding: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: colors.surface,
  },
  serviceCardOptionActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  serviceHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  serviceTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  radioCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  radioCircleActive: {
    borderColor: colors.primary,
  },
  radioDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary,
  },
  serviceName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  serviceNameActive: {
    color: colors.primary,
    fontWeight: '700',
  },
  serviceFee: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.primary,
  },
  serviceEst: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 4,
    marginLeft: 26,
  },
  summaryCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    ...shadows.sm,
  },
  summaryTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  summaryLabel: {
    fontSize: 13,
    color: colors.textMuted,
  },
  summaryVal: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  divider: {
    height: 1,
    backgroundColor: colors.borderSubtle,
    marginVertical: spacing.md,
  },
  summaryRowTotal: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryLabelTotal: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  summaryValTotal: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.primary,
  },
  weightCompareBox: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: spacing.md,
    gap: 6,
  },
  weightCompareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  weightCompareLabel: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  boldText: {
    fontWeight: '700',
    color: colors.textPrimary,
  },
  weightChargeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
  },
  weightChargeLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  weightChargeVal: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.primary,
  },
  breakdownList: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    padding: 8,
    marginBottom: 8,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
  },
  breakdownItemLabel: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  breakdownItemVal: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  formulaHelpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    marginTop: 10,
  },
  formulaHelpBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  formulaHelpBox: {
    backgroundColor: '#f1f5f9',
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  formulaHelpTitle: {
    fontSize: 11.5,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  formulaHelpText: {
    fontSize: 11,
    color: colors.textSecondary,
    lineHeight: 16,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.xl,
    gap: 12,
  },
  backStepBtn: {
    paddingHorizontal: spacing.lg,
    paddingVertical: 12,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
  },
  backStepBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  nextStepBtnCol: {
    flex: 1,
  },
  senderModeGroup: {
    flexDirection: 'column',
    gap: 8,
    marginBottom: spacing.md,
  },
  senderModePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderSubtle,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    gap: 8,
  },
  senderModePillActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  senderModeText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  senderModeTextActive: {
    color: colors.primary,
    fontWeight: '800',
  },
  modeSection: {
    gap: spacing.xs,
  },
  pickSavedBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.primaryLight,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    marginBottom: spacing.xs,
  },
  pickSavedBtnText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
    marginLeft: 6,
  },
  methodChoiceRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: spacing.xs,
  },
  methodChoiceBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: colors.borderSubtle,
    borderRadius: 14,
    padding: spacing.md,
    backgroundColor: colors.surface,
  },
  methodChoiceBtnActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  methodChoiceIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  methodChoiceIconCircleActive: {
    backgroundColor: colors.primary,
  },
  methodChoiceTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 4,
  },
  methodChoiceTitleActive: {
    color: colors.primary,
  },
  methodChoiceDesc: {
    fontSize: 11,
    color: colors.textMuted,
    lineHeight: 15,
  },
  hubModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  hubModalContent: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: spacing.lg,
    maxHeight: '80%',
  },
  hubModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  hubModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  hubModalSubtitle: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  hubModalCloseBtn: {
    padding: 6,
  },
  hubSearchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    paddingHorizontal: spacing.md,
    paddingVertical: Platform.OS === 'ios' ? 10 : 6,
    marginBottom: spacing.md,
  },
  hubSearchIcon: {
    marginRight: 8,
  },
  hubSearchInput: {
    flex: 1,
    fontSize: 13.5,
    color: colors.textPrimary,
  },
  hubListScroll: {
    maxHeight: 380,
  },
  hubItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.md,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    marginBottom: 10,
  },
  hubItemCardSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  hubItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  hubIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  hubIconBoxSelected: {
    backgroundColor: colors.primary,
  },
  hubItemInfo: {
    flex: 1,
  },
  hubItemName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 2,
  },
  hubItemNameSelected: {
    color: colors.primary,
  },
  hubItemAddress: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: 4,
  },
  hubBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  hubCodeBadge: {
    backgroundColor: colors.borderSubtle,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  hubCodeBadgeText: {
    fontSize: 10.5,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontWeight: '700',
    color: colors.textSecondary,
  },
  hubProvinceText: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.textMuted,
  },
  payerOptionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  payerCard: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: colors.borderSubtle,
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#F8FAFC',
  },
  payerCardActive: {
    borderColor: colors.primary,
    backgroundColor: '#EFF6FF',
  },
  payerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  payerTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  payerTitleActive: {
    color: colors.primary,
  },
  payerDesc: {
    fontSize: 11,
    color: colors.textMuted,
  },
  payMethodBox: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  payMethodTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1E40AF',
  },
  payMethodRow: {
    flexDirection: 'row',
    gap: 8,
  },
  payMethodChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#93C5FD',
    backgroundColor: '#FFFFFF',
  },
  payMethodChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  payMethodChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  payMethodChipTextActive: {
    color: '#FFFFFF',
  },
  payMethodHint: {
    fontSize: 11,
    color: '#1E40AF',
    lineHeight: 16,
  },
  receiverPayNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 10,
  },
  receiverPayNoticeText: {
    flex: 1,
    fontSize: 11.5,
    color: '#92400E',
    lineHeight: 17,
    fontWeight: '600',
  },
});
