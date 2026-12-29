# Spending Tracker — Phone App

The iPhone + Android app for the spending tracker. It shows what the backend server works out:

- **Dashboard**: this month's total and how it compares with last month (tap "↑ 22% from last month"
  to see which categories went up or down), each category (tap it to see the places inside it)
- **Transactions**: everything for a month, filter by category or "To check", tap one to fix it
- **Fix a transaction**: rename where it was, change the category (and remember it for that place),
  mark it as not spending, add a note. Cash entries can also change amount/date or be deleted.
- **Add**: log a cash (or any) expense. "Auto" picks the category for known places.
- **Recurring**: confirm or dismiss subscriptions and bills the app found
- **Settings**: drag ≡ to put categories in any order (the dashboard follows it); tap one to rename it
  (with name ideas) or change its emoji (pick one or type any emoji) and colour; add or delete categories;
  switch between people (profiles); connect a bank; sync; pick a background (Match phone, Light, Dark,
  Midnight, Black, Sand, Mint) and your own accent colour

The app needs the backend running on your Mac (`npm start` in `spending-tracker-backend`).

---

## 1. Install

Unzip `spending-tracker-app.zip` into Documents, then in Terminal:

```bash
cd ~/Documents/spending-tracker-app
npm install
```

## 2. Try it on your Mac first (easiest)

Make sure the backend is running in another Terminal window, then:

```bash
cd ~/Documents/spending-tracker-app
npx expo start --web
```

Your browser opens the app. Make the window narrow (or use Chrome's phone view: View → Developer →
Developer Tools, then the phone icon) to see it at phone size. Press **Ctrl + C** to stop.

## 3. Run it on your phone

1. Install **Expo Go** from the App Store (iPhone) or Google Play (Android).
2. Put your phone and Mac on the **same Wi-Fi**.
3. With the backend running, start the app:

   ```bash
   cd ~/Documents/spending-tracker-app
   npx expo start
   ```

4. A QR code appears in Terminal.
   - **iPhone:** open the Camera app, point it at the QR code, tap the banner.
   - **Android:** open Expo Go and tap "Scan QR code".
5. If your Mac asks whether to allow **node** to accept incoming connections, click **Allow**.

The app finds your Mac's address by itself and talks to the backend on port 8080.

### If the phone can't connect

- **University / campus Wi-Fi often blocks phones from talking to laptops.** Use home Wi-Fi, or turn
  on your phone's **Personal Hotspot** and connect your Mac to it. That always works.
- Or run `npx expo start --tunnel` (this fixes loading the app, but the app still needs to reach the
  backend on your Mac, so the hotspot is the better fix).
- If Expo Go says the project is **incompatible**, update Expo Go from the app store. This app uses
  Expo SDK 58.
- Settings → **Server** shows the address the app is using and whether it can reach it.

---

## Banks that don't connect (like RBC)

Settings → **Add spending from any bank**:

- **Upload a statement:** a CSV, OFX or QFX file from your bank's website. You check everything before it's saved,
  repeats are left out, and you can undo an upload. PDF doesn't work yet.
- **Log purchases by phone:** Apple's Shortcuts app sends each purchase as you pay. The screen has the steps and
  your private address. Until the server is online, it only works on the same Wi-Fi as your Mac.
- **Repeating bills:** rent, phone and so on, added on the day they're due.

If the same purchase arrives twice (from your phone and then your bank), it's only counted once.

## Files

```
src/app/(tabs)/index.js          Dashboard
src/app/(tabs)/transactions.js   Transactions list
src/app/(tabs)/add.js            Add an expense
src/app/(tabs)/subscriptions.js  Recurring
src/app/(tabs)/settings.js       Settings
src/app/transaction/[id].js      Fix a transaction
src/app/import.js                Upload a statement
src/app/phone-log.js             Log purchases by phone
src/app/bill/[id].js             Add / edit a repeating bill
scripts/fix-expo-timeout.js      Keeps the iPhone build from timing out
src/app/category/[id].js         Add / edit a category
src/app/compare.js               This month vs last month
src/app/_layout.js               App frame (tabs + screens on top)
src/components/                  Reusable pieces (cards, chips, rows, the drag-to-reorder list)
src/lib/api.js                   Talks to the backend
src/lib/theme.js                 Colours and spacing
```

## Connecting real banks

Plaid's bank-connect screen only works in your own build of the app, not in Expo Go or the browser.
Follow **SETUP-IPHONE.md** to put it on your iPhone with Xcode (free).

## Not built yet (on purpose)

- **Login.** Profiles keep people's data apart for testing on your own Mac, but they aren't a login.
- **Publishing to the App Store / Google Play.** Comes after the server is online.
