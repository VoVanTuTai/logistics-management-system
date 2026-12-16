import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

export interface ClaimTicketData {
  shipmentCode: string;
  customerName: string;
  customerPhone: string;
  category: string;
  description: string;
  images: { url: string; type: string }[];
}

export interface ClaimFormDefaults {
  trackingCode?: string;
  customerName?: string;
  customerPhone?: string;
  category?: string;
  defaultDescription?: string;
  assignedHubName?: string;
  routingReason?: string;
}

const CLAIM_CATEGORIES = [
  { value: 'DAMAGE_COMPLAINT', label: 'Hư hỏng / Bể vỡ' },
  { value: 'LOST_IN_TRANSIT', label: 'Thất lạc / Mất hàng' },
  { value: 'DELIVERY_EXPEDITE', label: 'Giục giao gấp' },
  { value: 'COD_DISCREPANCY', label: 'Sai tiền COD' },
  { value: 'COURIER_ATTITUDE', label: 'Thái độ shipper' },
  { value: 'GENERAL_INQUIRY', label: 'Khiếu nại khác' },
] as const;

export function ClaimTicketForm({ defaults = {}, disabled, onSubmit, onCancel }: {
  defaults?: ClaimFormDefaults;
  disabled: boolean;
  onSubmit: (data: ClaimTicketData) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [shipmentCode, setShipmentCode] = useState(defaults.trackingCode || '');
  const [customerName, setCustomerName] = useState(defaults.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(defaults.customerPhone || '');
  const [category, setCategory] = useState(defaults.category || 'DAMAGE_COMPLAINT');
  const [description, setDescription] = useState(defaults.defaultDescription || '');
  const [imageUrl, setImageUrl] = useState('');
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const busy = disabled || sending;

  const submit = async () => {
    if (busy) return;
    if (!shipmentCode.trim() || !customerName.trim() || !customerPhone.trim() || !description.trim()) {
      setError('Vui lòng điền mã vận đơn, họ tên, số điện thoại và mô tả sự cố.');
      return;
    }
    if (imageUrl.trim() && !/^https?:\/\//i.test(imageUrl.trim())) {
      setError('Liên kết ảnh cần bắt đầu bằng https:// hoặc http://.');
      return;
    }
    setError('');
    setSending(true);
    try {
      const saved = await onSubmit({
        shipmentCode: shipmentCode.trim().toUpperCase(),
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        category,
        description: description.trim(),
        images: imageUrl.trim() ? [{ url: imageUrl.trim(), type: 'IMAGE' }] : [],
      });
      if (saved) setSubmitted(true);
      else setError('Chưa gửi được phiếu tới OPS. Thông tin vẫn được giữ lại để thử lại.');
    } catch {
      setError('Chưa gửi được phiếu tới OPS. Vui lòng thử lại.');
    } finally {
      setSending(false);
    }
  };

  if (submitted) return <Text accessibilityRole="alert" style={styles.success}>Đã lưu phiếu khiếu nại và chuyển tới OPS. Mã phiếu được hiển thị trong hội thoại.</Text>;

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Biểu mẫu phiếu khiếu nại</Text>
      <Text style={styles.hint}>Bưu cục tiếp nhận: {defaults.assignedHubName || 'Tự động định tuyến theo mã vận đơn'}</Text>
      {!!defaults.routingReason && <Text style={styles.routingNote}>{defaults.routingReason}</Text>}

      <Text style={styles.label}>Loại khiếu nại</Text>
      <View style={styles.categoryWrap}>
        {CLAIM_CATEGORIES.map((item) => {
          const active = category === item.value;
          return (
            <TouchableOpacity
              key={item.value}
              accessibilityRole="button"
              style={[styles.categoryChip, active && styles.categoryChipActive]}
              onPress={() => setCategory(item.value)}
              disabled={busy}
            >
              <Text style={[styles.categoryChipText, active && styles.categoryChipTextActive]}>
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {[
        { label: 'Mã vận đơn *', placeholder: 'VD: 333123456789', value: shipmentCode, change: setShipmentCode },
        { label: 'Họ tên liên hệ *', placeholder: 'Nhập họ tên của bạn', value: customerName, change: setCustomerName },
        { label: 'Số điện thoại *', placeholder: '09xxxxxxxx', value: customerPhone, change: setCustomerPhone },
        { label: 'Mô tả sự cố *', placeholder: 'Mô tả tình trạng hàng hóa hoặc vấn đề cần xử lý...', value: description, change: setDescription },
        { label: 'Liên kết ảnh bằng chứng (không bắt buộc)', placeholder: 'https://...', value: imageUrl, change: setImageUrl },
      ].map((field) => (
        <View key={field.label}>
          <Text style={styles.label}>{field.label}</Text>
          <TextInput
            accessibilityLabel={field.label}
            style={[styles.input, field.label.startsWith('Mô tả') && styles.multilineInput]}
            placeholder={field.placeholder}
            placeholderTextColor="#94A3B8"
            value={field.value}
            onChangeText={field.change}
            editable={!busy}
            multiline={field.label.startsWith('Mô tả')}
            autoCapitalize={field.label.startsWith('Mã vận đơn') ? 'characters' : 'none'}
            keyboardType={field.label.startsWith('Số điện thoại') ? 'phone-pad' : 'default'}
          />
        </View>
      ))}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={submit} disabled={busy}>
        {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Gửi khiếu nại tới OPS</Text>}
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" onPress={onCancel} disabled={busy}><Text style={styles.cancel}>Đóng biểu mẫu</Text></TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 12, padding: 12, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 12, backgroundColor: '#FFF' },
  heading: { fontSize: 15, fontWeight: '700', color: '#1E3A8A' },
  hint: { marginTop: 4, color: '#475569', fontSize: 12, fontWeight: '500' },
  routingNote: { marginTop: 2, color: '#64748B', fontSize: 11 },
  categoryWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  categoryChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  categoryChipActive: {
    borderColor: '#1D4ED8',
    backgroundColor: '#EFF6FF',
  },
  categoryChipText: { fontSize: 11, color: '#475569', fontWeight: '500' },
  categoryChipTextActive: { color: '#1D4ED8', fontWeight: '700' },
  label: { marginTop: 10, marginBottom: 4, color: '#334155', fontSize: 12, fontWeight: '600' },
  input: { padding: 9, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 6, color: '#0F172A', fontSize: 13, backgroundColor: '#FFF' },
  multilineInput: { minHeight: 68, textAlignVertical: 'top' },
  error: { color: '#B91C1C', marginTop: 8, fontSize: 12 },
  success: { color: '#166534', marginTop: 10, fontSize: 13 },
  button: { marginTop: 12, padding: 12, backgroundColor: '#E11D48', borderRadius: 8, alignItems: 'center' },
  buttonText: { color: '#FFF', fontWeight: '700' },
  cancel: { padding: 10, textAlign: 'center', color: '#475569' },
});
