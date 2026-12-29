// Talks to the backend server running on your Mac.
import Constants from 'expo-constants';
import { Platform } from 'react-native';

// Where the backend is:
// 1. EXPO_PUBLIC_API_URL if you set one (e.g. once the server is online)
// 2. In a web browser: the same computer, port 8080
// 3. On your phone in Expo Go: your Mac's address on Wi-Fi (Expo already knows it), port 8080
export function apiBase() {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return `${window.location.protocol}//${window.location.hostname}:8080`;
  }
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:8080` : 'http://localhost:8080';
}

// Which person's data to show (see Settings → Profile). Set by ProfileProvider.
let currentProfile = 1;
export const setApiProfile = id => { currentProfile = id; txCache.clear(); };

async function request(method, path, body) {
  let res;
  try {
    const headers = { 'X-Profile': String(currentProfile) };
    if (body) headers['Content-Type'] = 'application/json';
    res = await fetch(apiBase() + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Can't reach the server at ${apiBase()}. Is it running (npm start) and is your phone on the same Wi-Fi?`);
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw new Error(data?.error || `Server error (${res.status})`);
  return data;
}

const qs = params => {
  const parts = Object.entries(params || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v === true ? '1' : v)}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

export const api = {
  health: () => request('GET', '/health'),
  summary: month => request('GET', `/api/summary${qs({ month })}`),
  transactions: params => request('GET', `/api/transactions${qs(params)}`),
  updateTransaction: (id, changes) => request('PATCH', `/api/transactions/${id}`, changes),
  addTransaction: tx => request('POST', '/api/transactions', tx),
  deleteTransaction: id => request('DELETE', `/api/transactions/${id}`),
  categories: () => request('GET', '/api/categories'),
  addCategory: c => request('POST', '/api/categories', c),
  updateCategory: (id, c) => request('PATCH', `/api/categories/${id}`, c),
  deleteCategory: (id, moveTo) => request('DELETE', `/api/categories/${id}${qs({ move_to: moveTo })}`),
  subscriptions: () => request('GET', '/api/subscriptions'),
  confirmSubscription: id => request('POST', `/api/subscriptions/${id}/confirm`, {}),
  dismissSubscription: id => request('POST', `/api/subscriptions/${id}/dismiss`),
  accounts: () => request('GET', '/api/accounts'),
  sandboxConnect: () => request('POST', '/api/plaid/sandbox-connect', {}),
  linkToken: () => request('POST', '/api/plaid/link-token'),
  exchangeToken: (publicToken, institutionName) =>
    request('POST', '/api/plaid/exchange', { public_token: publicToken, institution_name: institutionName }),
  previewImport: file => request('POST', '/api/imports/preview', file),
  importFile: file => request('POST', '/api/imports', file),
  imports: () => request('GET', '/api/imports'),
  undoImport: id => request('DELETE', `/api/imports/${id}`),
  bills: () => request('GET', '/api/bills'),
  addBill: b => request('POST', '/api/bills', b),
  updateBill: (id, b) => request('PATCH', `/api/bills/${id}`, b),
  deleteBill: id => request('DELETE', `/api/bills/${id}`),
  phoneLog: () => request('GET', '/api/phone-log'),
  resetPhoneLog: () => request('POST', '/api/phone-log/reset'),
  testPhoneLog: path => request('GET', path),
  profiles: () => request('GET', '/api/profiles'),
  addProfile: name => request('POST', '/api/profiles', { name }),
  renameProfile: (id, name) => request('PATCH', `/api/profiles/${id}`, { name }),
  sync: () => request('POST', '/api/sync'),
};

// The transaction list keeps what it loaded here, so the detail screen opens instantly.
export const txCache = new Map();
