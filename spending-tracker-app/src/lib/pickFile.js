// Lets you pick a statement file, and returns its contents ready to send to the server.
// Loaded only when used: an older build of the app without the file picker keeps working otherwise.
import { Platform } from 'react-native';

export async function pickStatement() {
  let DocumentPicker, File;
  try {
    DocumentPicker = require('expo-document-picker');
    if (Platform.OS !== 'web') File = require('expo-file-system').File;
  } catch {
    throw new Error('This copy of the app was built before statement upload was added. Build it again with: npx expo run:ios');
  }
  const picked = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
  if (picked.canceled) return null;
  const file = picked.assets[0];
  if (file.size > 10 * 1024 * 1024) throw new Error('That file is too big. Try a shorter date range.');
  let base64;
  if (Platform.OS === 'web') base64 = file.base64 || file.uri;
  else base64 = await new File(file.uri).base64();
  return { filename: file.name, content_base64: base64.replace(/^data:[^,]*,/, '') };
}
