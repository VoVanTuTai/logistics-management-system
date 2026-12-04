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
}

export function ClaimTicketForm({ defaults = {}, disabled, onSubmit, onCancel }: {
  defaults?: ClaimFormDefaults;
  disabled: boolean;
  onSubmit: (data: ClaimTicketData) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [shipmentCode, setShipmentCode] = useState(defaults.trackingCode || '');
  const [customerName, setCustomerName] = useState(defaults.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(defaults.customerPhone || '');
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
        shipmentCode: shipmentCode.trim().toUpperCase(), customerName: customerName.trim(),
        customerPhone: customerPhone.trim(), category: defaults.category || 'DAMAGE_COMPLAINT',
        description: description.trim(), images: imageUrl.trim() ? [{ url: imageUrl.trim(), type: 'IMAGE' }] : [],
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
      <Text style={styles.heading}>Phiếu khiếu nại</Text>
      <Text style={styles.hint}>Bưu cục tiếp nhận: {defaults.assignedHubName || 'Bưu cục phát của vận đơn'}</Text>
      {[
        { label: 'Mã vận đơn', value: shipmentCode, change: setShipmentCode },
        { label: 'Họ tên liên hệ', value: customerName, change: setCustomerName },
        { label: 'Số điện thoại', value: customerPhone, change: setCustomerPhone },
        { label: 'Mô tả sự cố', value: description, change: setDescription },
        { label: 'Liên kết ảnh bằng chứng (không bắt buộc)', value: imageUrl, change: setImageUrl },
      ].map((field) => (
        <View key={field.label}>
          <Text style={styles.label}>{field.label}</Text>
          <TextInput accessibilityLabel={field.label} style={styles.input} value={field.value}
            onChangeText={field.change} editable={!busy} multiline={field.label === 'Mô tả sự cố'}
            keyboardType={field.label === 'Số điện thoại' ? 'phone-pad' : 'default'} />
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
  hint: { marginTop: 4, color: '#64748B', fontSize: 12 },
  label: { marginTop: 10, marginBottom: 4, color: '#334155', fontSize: 12 },
  input: { padding: 9, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 6, color: '#0F172A', fontSize: 13 },
  error: { color: '#B91C1C', marginTop: 8, fontSize: 12 },
  success: { color: '#166534', marginTop: 10, fontSize: 13 },
  button: { marginTop: 12, padding: 12, backgroundColor: '#1D4ED8', borderRadius: 8, alignItems: 'center' },
  buttonText: { color: '#FFF', fontWeight: '600' },
  cancel: { padding: 10, textAlign: 'center', color: '#475569' },
});
