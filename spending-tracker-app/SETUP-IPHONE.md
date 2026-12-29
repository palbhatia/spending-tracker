# Put the app on your iPhone with Xcode (free)

This builds your own copy of the app onto your iPhone, which can open Plaid's bank-connect screen
(Expo Go can't). It uses a free Apple ID, so the app stops opening after **7 days**. When that happens,
plug the phone in and run the build command again.

You only do Part 1 once. After that, Part 3 is the everyday routine.

---

## Part 1: One-time setup on your Mac

**1. Install Xcode**
- Open the **App Store** on your Mac, search **Xcode**, click **Get**. It's a big download (10+ GB), so
  plug in your laptop and give it time.
- Open Xcode once. Accept the licence, and if it offers to install **iOS** components, click Install.
- If the App Store says your macOS is too old for Xcode, stop and tell Claude.

**2. Point the command-line tools at Xcode** (in Terminal):

```bash
sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer
```

It asks for your Mac password. Nothing shows while you type; press Enter.

**3. Add your Apple ID to Xcode**
- Xcode → **Settings…** (Cmd + ,) → **Accounts** tab → **+** at the bottom left → **Apple Account** →
  sign in with your normal Apple ID. It shows up as "(Personal Team)". That's the free one.

**4. Get your iPhone ready**
- Plug the iPhone into the Mac with a cable. On the phone, tap **Trust** and enter your passcode.
- On the iPhone: **Settings → Privacy & Security → Developer Mode** → turn it **On** → the phone restarts
  → tap **Turn On** again. (If you don't see Developer Mode, open Xcode with the phone plugged in, wait a
  minute, then look again.)

---

## Part 2: Build the app onto your phone

Make sure you've copied the latest app files into `~/Documents/spending-tracker-app` and run
`npm install` there.

**1. Start the backend** in one Terminal window (leave it running):

```bash
cd ~/Documents/spending-tracker-backend
npm start
```

**2. Build** in a second Terminal window, with the phone plugged in and unlocked:

```bash
cd ~/Documents/spending-tracker-app
npx expo run:ios --device
```

- Pick your iPhone from the list (arrow keys + Enter).
- If it asks to install **CocoaPods**, say yes.
- The first build takes 5–20 minutes. Later builds are faster.

**3. If it stops with a "signing" or "development team" error**
- Run `open ios/SpendingTracker.xcworkspace` to open the project in Xcode.
- In the left sidebar click **SpendingTracker** (blue icon) → under TARGETS click **SpendingTracker** →
  **Signing & Capabilities** tab → tick **Automatically manage signing** → **Team**: pick
  *Your Name (Personal Team)*.
- If it says the bundle identifier isn't available, change `ca.kolmyndunn.spendingtracker` in
  `app.json` (both places) to something else unique, e.g. `ca.kolmyndunn.spending2`, delete the `ios`
  folder, and build again.
- Close Xcode and run `npx expo run:ios --device` again.

**4. First time the app opens on the phone**
- If the iPhone says **Untrusted Developer**: Settings → General → **VPN & Device Management** → tap your
  Apple ID → **Trust**.
- If it asks to **find devices on your local network**, tap **Allow** (that's how it reaches your Mac).

---

## Part 3: Everyday use

1. Start the backend (`npm start` in `spending-tracker-backend`).
2. In `spending-tracker-app`, run `npx expo start` and open **Spending Tracker** on your phone
   (not Expo Go). It connects to your Mac by itself.
3. Phone and Mac must be on the **same Wi-Fi**. Campus Wi-Fi usually blocks this, so use home Wi-Fi or
   connect your Mac to your phone's **Personal Hotspot**.

You only need to rebuild (`npx expo run:ios --device`) when the 7 days run out or Claude adds a new
native package. Normal changes just reload.

---

## Part 4: Connect banks

**Try it with fake banks first (test mode)**
- Settings → **Connect a bank** → Plaid's screen opens → pick any bank → log in with
  `user_good` / `pass_good`. If that works, the real thing will too.

**Then switch to real banks** (after Plaid approves your Trial plan)
1. Stop the backend (Ctrl + C). Open its `.env` (`open -e .env` in the backend folder) and change:
   ```
   PLAID_ENV=production
   PLAID_SECRET=your_Production_secret_from_the_Keys_page
   ```
2. Start the backend again. It now uses a separate database, so none of the fake data comes along.
3. In the app, Settings should say **● Real banks**. Tap **Connect a bank** and log in to your bank.
4. **For your friend:** Settings → Profile → **Add person** → type their name. Their profile is selected
   automatically. Hand them the phone so they can tap **Connect a bank** and log in themselves. Switch back
   to your own profile afterwards.

Your Trial plan allows **10 bank connections in total**, and removing one doesn't free up a spot, so only
connect the real accounts you want to track.
