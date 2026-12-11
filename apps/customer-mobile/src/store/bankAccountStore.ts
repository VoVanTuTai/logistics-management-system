import AsyncStorage from '@react-native-async-storage/async-storage';
import { customerApiClient } from '../services/api/client';
import { authStore } from './authStore';

export interface CustomerBankAccount {
  bankName: string;
  bankCode: string;
  accountNumber: string;
  accountHolder: string;
  updatedAt: string;
}

const STORAGE_PREFIX = 'NEXUS_CUSTOMER_BANK_ACCOUNT_V1';

function resolveStorageKey(): string {
  const user = authStore.getUser();
  const userId = user?.id || user?.username;
  if (userId) {
    return `${STORAGE_PREFIX}_${userId}`;
  }
  return `${STORAGE_PREFIX}_GUEST`;
}

async function syncBankAccountToBackend(
  account: Omit<CustomerBankAccount, 'updatedAt'> | null,
): Promise<void> {
  const token = authStore.getAccessToken();
  const user = authStore.getUser();
  const userId = user?.id || user?.username;
  if (!token || !userId) return;

  try {
    await customerApiClient.request(
      `/customer/masterdata/customer-profiles/by-user-id/${encodeURIComponent(userId)}`,
      {
        method: 'PUT',
        accessToken: token,
        body: {
          userId,
          fullName: user?.displayName || account?.accountHolder || userId,
          phone: user?.phone || user?.username || null,
          bankName: account?.bankName ?? null,
          bankCode: account?.bankCode ?? null,
          bankAccountNumber: account?.accountNumber ?? null,
          bankAccountHolder: account?.accountHolder ?? null,
        },
      },
    );
  } catch {
    // Non-blocking: local AsyncStorage remains source of truth offline
  }
}

export const POPULAR_BANKS = [
  { code: 'VCB', name: 'Vietcombank', fullName: 'Ngân hàng TMCP Ngoại thương Việt Nam' },
  { code: 'MB', name: 'MBBank', fullName: 'Ngân hàng TMCP Quân đội' },
  { code: 'TCB', name: 'Techcombank', fullName: 'Ngân hàng TMCP Kỹ thương Việt Nam' },
  { code: 'ACB', name: 'ACB', fullName: 'Ngân hàng TMCP Á Châu' },
  { code: 'VPB', name: 'VPBank', fullName: 'Ngân hàng TMCP Việt Nam Thịnh Vượng' },
  { code: 'BIDV', name: 'BIDV', fullName: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam' },
  { code: 'CTG', name: 'VietinBank', fullName: 'Ngân hàng TMCP Công thương Việt Nam' },
  { code: 'TPB', name: 'TPBank', fullName: 'Ngân hàng TMCP Tiên Phong' },
  { code: 'STB', name: 'Sacombank', fullName: 'Ngân hàng TMCP Sài Gòn Thương Tín' },
  { code: 'HDB', name: 'HDBank', fullName: 'Ngân hàng TMCP Phát triển TP.HCM' },
  { code: 'VIB', name: 'VIB', fullName: 'Ngân hàng TMCP Quốc tế Việt Nam' },
  { code: 'SHB', name: 'SHB', fullName: 'Ngân hàng TMCP Sài Gòn - Hà Nội' },
];

export const bankAccountStore = {
  getBankAccount: async (): Promise<CustomerBankAccount | null> => {
    const key = resolveStorageKey();
    const token = authStore.getAccessToken();
    const user = authStore.getUser();
    const userId = user?.id || user?.username;

    if (token && userId) {
      try {
        const profile = await customerApiClient.request<any>(
          `/customer/masterdata/customer-profiles/by-user-id/${encodeURIComponent(userId)}`,
          { method: 'GET', accessToken: token },
        );
        if (profile?.bankAccountNumber) {
          const remoteAccount: CustomerBankAccount = {
            bankName: profile.bankName || '',
            bankCode: profile.bankCode || 'MB',
            accountNumber: profile.bankAccountNumber,
            accountHolder: profile.bankAccountHolder || profile.fullName || '',
            updatedAt: profile.updatedAt || new Date().toISOString(),
          };
          await AsyncStorage.setItem(key, JSON.stringify(remoteAccount));
          return remoteAccount;
        }
      } catch {
        // Fallback to local AsyncStorage cache
      }
    }

    try {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  saveBankAccount: async (
    data: Omit<CustomerBankAccount, 'updatedAt'>,
  ): Promise<CustomerBankAccount> => {
    const key = resolveStorageKey();
    const account: CustomerBankAccount = {
      ...data,
      accountNumber: data.accountNumber.trim().replace(/\s/g, ''),
      accountHolder: data.accountHolder.trim().toUpperCase(),
      updatedAt: new Date().toISOString(),
    };
    await AsyncStorage.setItem(key, JSON.stringify(account));
    await syncBankAccountToBackend(account);
    return account;
  },

  deleteBankAccount: async (): Promise<void> => {
    const key = resolveStorageKey();
    await AsyncStorage.removeItem(key);
    await syncBankAccountToBackend(null);
  },
};
