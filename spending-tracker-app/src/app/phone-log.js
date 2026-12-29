// How to make your iPhone log purchases by itself, using Apple's free Shortcuts app.
import { useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api, apiBase } from '../lib/api';
import { useLoad } from '../lib/useLoad';
import { space, useColors, useStyles } from '../lib/theme';
import { confirm, notify } from '../lib/confirm';
import { Button, Card, Chip, ErrorState, Loading, SectionTitle } from '../components/ui';

const WAYS = {
  tap: {
    label: 'Tap to pay', icon: '📱',
    about: 'Logs a purchase each time you tap your iPhone to pay with Apple Pay. Start with this one.',
    trigger: ['Choose “Wallet” (it reads “When I tap a Wallet Card or Pass”), then pick the cards you use.'],
    fields: [['amount', 'Shortcut Input, then Amount'], ['merchant', 'Shortcut Input, then Merchant']],
  },
  notification: {
    label: 'Notifications', icon: '🔔',
    about: 'Needs iOS 27. Can also catch online and physical card purchases, but only if Wallet or your bank app sends you a notification for each one.',
    trigger: ['Choose “Notification”, then pick Wallet, your bank’s app, or both.'],
    fields: [['title', 'Notification, then Title'], ['text', 'Notification, then Body']],
  },
};
const OUTCOME = { added: ['✅', 'Added'], duplicate: ['↩️', 'Already had it'], skipped: ['⏭️', 'Skipped'] };

export default function PhoneLog() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const [way, setWay] = useState('tap');
  const { data, error, loading, refreshing, refresh, reload, setData } = useLoad(() => api.phoneLog(), []);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;

  // Once the server is online, its public address is used. Until then, your Mac's address on the Wi-Fi.
  const address = process.env.EXPO_PUBLIC_API_URL || !data.url ? apiBase() + data.path : data.url;
  const w = WAYS[way];

  async function copy() {
    try {
      const Clipboard = require('expo-clipboard');
      await Clipboard.setStringAsync(address);
      notify('Copied', 'Paste it into the Shortcut on your iPhone.');
    } catch {
      notify('Copy it by hand', 'Press and hold the address to select it.');
    }
  }

  async function newAddress() {
    if (!(await confirm('Make a new address?', 'The old one stops working, so you’ll need to paste the new one into your Shortcuts.', { okText: 'Make new', destructive: true }))) return;
    try { setData(await api.resetPhoneLog()); } catch (e) { notify('Something went wrong', e.message); }
  }

  return (
    <ScrollView contentContainerStyle={styles.page} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.muted} />}>
      <Text style={styles.intro}>
        Works with any bank, with no bank login. You set it up once in Apple's free Shortcuts app on your iPhone.
      </Text>

      <Card>
        <Text style={styles.title}>Your private address</Text>
        <Text style={styles.address} selectable>{address}</Text>
        <Button title="Copy address" icon="copy-outline" onPress={copy} style={{ marginTop: space.md }} />
        <Text style={styles.hint}>
          Test it first: open this address in Safari on your iPhone. It should say “It works!”.{'\n\n'}
          For now this only works while your Mac is on, the backend is running, and your iPhone is on the same Wi-Fi. Purchases made away from home won't be logged until the server is online.
        </Text>
      </Card>

      <SectionTitle>Set up the Shortcut</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {Object.entries(WAYS).map(([k, v]) => <Chip key={k} label={v.label} icon={v.icon} selected={way === k} onPress={() => setWay(k)} />)}
      </View>
      <Card>
        <Text style={styles.muted}>{w.about}</Text>
        {[
          'On your iPhone, open Shortcuts and start a new automation (tap +, then Automation).',
          ...w.trigger,
          'If it asks, choose “Run Immediately” so it never waits for you.',
          'Add the action “Get Contents of URL” and paste your private address as the URL.',
          'Open that action’s options. Set Method to POST and Request Body to JSON.',
        ].map((s, i) => <Step key={s} n={i + 1} styles={styles}>{s}</Step>)}
        <Step n={6} styles={styles}>Add these two Text fields. Type the name on the left, and pick the value on the right from the variables:</Step>
        {w.fields.map(([name, value]) => (
          <View key={name} style={styles.field}>
            <Text style={styles.fieldName}>{name}</Text>
            <Text style={styles.fieldValue}>{value}</Text>
          </View>
        ))}
        <Step n={7} styles={styles}>Save it and make sure the automation is turned on. Your next purchase should appear below.</Step>
      </Card>
      <Text style={styles.listHint}>
        Apple changes these screens often, so the wording may be a little different. You can use both ways: a purchase reported twice is only counted once.
      </Text>

      <SectionTitle right={<Pressable onPress={reload} hitSlop={10}><Text style={styles.link}>Refresh</Text></Pressable>}>What your phone sent</SectionTitle>
      <Card style={{ paddingVertical: space.sm }}>
        {data.recent.length === 0 ? <Text style={[styles.muted, { paddingVertical: space.sm }]}>Nothing yet.</Text> : data.recent.map((r, i) => (
          <View key={r.id} style={[styles.logRow, i > 0 && styles.border]}>
            <Text style={{ fontSize: 16, marginRight: space.sm }}>{OUTCOME[r.outcome]?.[0]}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.logText}>{OUTCOME[r.outcome]?.[1]}: {r.detail}</Text>
              <Text style={styles.muted}>{when(r.created_ms)}</Text>
            </View>
          </View>
        ))}
      </Card>

      <Pressable onPress={newAddress} hitSlop={8} style={{ padding: space.md, alignItems: 'center' }}>
        <Text style={[styles.link, { color: colors.muted }]}>Make a new address</Text>
      </Pressable>
      {Platform.OS === 'android' ? <Text style={styles.listHint}>Shortcuts is only on iPhone. Logging from Android notifications is coming later.</Text> : null}
    </ScrollView>
  );
}

const when = ms => new Date(ms).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Step({ n, children, styles }) {
  return (
    <View style={styles.step}>
      <Text style={styles.stepNumber}>{n}</Text>
      <Text style={styles.stepText}>{children}</Text>
    </View>
  );
}

const makeStyles = colors => StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 40 },
  intro: { fontSize: 15, color: colors.text, lineHeight: 21, marginBottom: space.lg, marginHorizontal: space.xs },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  address: { fontSize: 15, color: colors.primary, marginTop: space.sm, lineHeight: 21 },
  hint: { fontSize: 13, color: colors.muted, marginTop: space.md, lineHeight: 18 },
  listHint: { fontSize: 13, color: colors.muted, marginBottom: space.md, marginHorizontal: space.xs, lineHeight: 18 },
  muted: { fontSize: 14, color: colors.muted, lineHeight: 19 },
  link: { color: colors.primary, fontWeight: '600', fontSize: 15 },
  step: { flexDirection: 'row', marginTop: space.md },
  stepNumber: { width: 22, fontSize: 15, fontWeight: '700', color: colors.primary },
  stepText: { flex: 1, fontSize: 15, color: colors.text, lineHeight: 21 },
  field: { flexDirection: 'row', alignItems: 'center', marginLeft: 22, marginTop: space.sm, backgroundColor: colors.bg, borderRadius: 10, padding: space.md },
  fieldName: { width: 86, fontSize: 15, fontWeight: '700', color: colors.text },
  fieldValue: { flex: 1, fontSize: 14, color: colors.muted },
  logRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.sm },
  logText: { fontSize: 15, color: colors.text },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
