// Runs by itself after every "npm install".
// While building the iPhone app, Expo gives one of its tools only 5 seconds to scan the app's files.
// On some Macs that isn't enough and the build stops with "ExpoModulesMacros scan-modules timed out".
// This raises the limit to 3 minutes. If a newer Expo changes that file, this does nothing.
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'node_modules', 'expo-modules-autolinking', 'build', 'platforms', 'apple', 'moduleScanner.js');
try {
  const before = fs.readFileSync(file, 'utf8');
  const after = before.replace(/timeout: 5000\b/, 'timeout: 180000');
  if (after !== before) fs.writeFileSync(file, after);
} catch {
  // Not installed, or moved in a newer version: nothing to fix.
}
