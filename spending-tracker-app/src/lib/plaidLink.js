// Opens Plaid's bank-connect screen and saves the new connection on the server.
// Only works in the app you build with Xcode (Expo Go and the browser can't run Plaid's native code).
import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { api } from './api';

export function bankConnectAvailability() {
  if (Platform.OS === 'web') {
    return { ok: false, reason: 'Connecting a real bank works in the phone app you build with Xcode, not in the browser.' };
  }
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
    return { ok: false, reason: "Expo Go can't open Plaid's bank screen. Open the Spending Tracker app you built with Xcode instead." };
  }
  return { ok: true };
}

// Resolves with the server's result after connecting, or null if the person closed Plaid.
export async function connectBank() {
  // Loaded only here, so the browser and Expo Go never try to load Plaid's native code.
  const { createPlaidLinkSession } = require('react-native-plaid-link-sdk');
  const { link_token } = await api.linkToken();
  return new Promise((resolve, reject) => {
    createPlaidLinkSession({
      token: link_token,
      onSuccess: async success => {
        try {
          resolve(await api.exchangeToken(success.publicToken, success.metadata?.institution?.name));
        } catch (e) {
          reject(e);
        }
      },
      onExit: exit => {
        if (exit?.error) reject(new Error(exit.error.displayMessage || exit.error.errorMessage || 'The bank connection didn’t finish.'));
        else resolve(null);
      },
      onEvent: () => {},
    })
      .then(session => session.open())
      .catch(reject);
  });
}
