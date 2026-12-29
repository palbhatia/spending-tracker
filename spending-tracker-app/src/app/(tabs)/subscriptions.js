// Repeating bills you set up, plus recurring charges the app found. Confirm the real ones, dismiss the rest.
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../../lib/api';
import { useLoad } from '../../lib/useLoad';
import { space, useColors, useStyles } from '../../lib/theme';
import { money, shortDate } from '../../lib/format';
import { notify } from '../../lib/confirm';
import { Button, Card, Empty, ErrorState, Loading, SectionTitle } from '../../components/ui';

const PER_MONTH = { weekly: 52 / 12, biweekly: 26 / 12, monthly: 1, yearly: 1 / 12 };
const FREQ = { weekly: 'every week', biweekly: 'every 2 weeks', monthly: 'every month', yearly: 'every year' };

export default function Subscriptions() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const router = useRouter();
  const { data: loaded, error, loading, refreshing, refresh, reload, setData } = useLoad(async () => {
    const [subs, bills] = await Promise.all([api.subscriptions(), api.bills()]);
    return { subs, bills };
  }, []);
  const data = loaded?.subs, bills = loaded?.bills;
  const [busy, setBusy] = useState(null);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;

  const confirmed = data.filter(s => s.status === 'confirmed');
  const suggested = data.filter(s => s.status === 'suggested')
    .sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === 'high' ? -1 : 1));
  const monthly = [...confirmed, ...bills].reduce((s, x) => s + x.amount * (PER_MONTH[x.frequency] || 1), 0);
  const currency = data[0]?.currency || 'CAD';

  async function act(sub, action) {
    setBusy(`${sub.id}-${action}`);
    try {
      if (action === 'confirm') await api.confirmSubscription(sub.id);
      else await api.dismissSubscription(sub.id);
      const subs = await api.subscriptions();
      setData(d => ({ ...d, subs }));
    } catch (e) {
      notify('Something went wrong', e.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.muted} />}>
      <Card>
        <Text style={styles.kicker}>Confirmed recurring</Text>
        <Text style={styles.total}>{money(monthly, currency)}<Text style={styles.per}> / month</Text></Text>
        <Text style={styles.muted}>
          {confirmed.length + bills.length} confirmed · {suggested.length} waiting for you to check
        </Text>
      </Card>

      <SectionTitle right={
        <Pressable onPress={() => router.push('/bill/new')} hitSlop={10}><Text style={styles.link}>+ Add</Text></Pressable>
      }>Repeating bills</SectionTitle>
      <Card style={{ paddingVertical: space.sm }}>
        {bills.length === 0 ? (
          <Text style={[styles.muted, { marginVertical: space.sm }]}>
            Add bills your card doesn't show, like rent. The app adds them to your spending on the day.
          </Text>
        ) : bills.map((b, i) => (
          <Pressable key={b.id} onPress={() => router.push(`/bill/${b.id}`)} style={({ pressed }) => [styles.confirmedRow, i < bills.length - 1 && styles.border, pressed && { opacity: 0.6 }]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{b.name}</Text>
              <Text style={styles.muted}>{FREQ[b.frequency]} · next {shortDate(b.next_date)}</Text>
            </View>
            <Text style={styles.amount}>{money(b.amount)}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.faint} style={{ marginLeft: 4 }} />
          </Pressable>
        ))}
      </Card>

      {suggested.length > 0 ? <SectionTitle>Is this recurring?</SectionTitle> : null}
      {suggested.map(s => (
        <Card key={s.id}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{s.name}</Text>
              <Text style={styles.muted}>
                {money(s.amount, s.currency)} {FREQ[s.frequency] || s.frequency} · seen {s.occurrences} times
              </Text>
              <Text style={styles.muted}>Next expected {shortDate(s.next_date)}</Text>
            </View>
            {s.confidence === 'high' ? <Text style={styles.likely}>Likely</Text> : <Text style={styles.maybe}>Maybe</Text>}
          </View>
          <View style={styles.buttons}>
            <Button title="Yes" icon="checkmark" style={{ flex: 1 }} loading={busy === `${s.id}-confirm`} onPress={() => act(s, 'confirm')} />
            <Button title="No" kind="secondary" style={{ flex: 1 }} loading={busy === `${s.id}-dismiss`} onPress={() => act(s, 'dismiss')} />
          </View>
        </Card>
      ))}

      {confirmed.length > 0 ? <SectionTitle>Confirmed</SectionTitle> : null}
      {confirmed.length > 0 ? (
        <Card style={{ paddingVertical: space.sm }}>
          {confirmed.map((s, i) => (
            <View key={s.id} style={[styles.confirmedRow, i < confirmed.length - 1 && styles.border]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>{s.name}</Text>
                <Text style={styles.muted}>{FREQ[s.frequency] || s.frequency} · next {shortDate(s.next_date)}</Text>
              </View>
              <Text style={styles.amount}>{money(s.amount, s.currency)}</Text>
            </View>
          ))}
        </Card>
      ) : null}

      {data.length === 0 && bills.length === 0 ? (
        <Empty icon="repeat-outline" title="Nothing recurring yet" message="Once a charge repeats a couple of times, it shows up here." />
      ) : null}
    </ScrollView>
  );
}

const makeStyles = colors => StyleSheet.create({
  page: { padding: space.lg, paddingTop: space.xs, paddingBottom: 40 },
  link: { color: colors.primary, fontWeight: '600', fontSize: 15 },
  kicker: { fontSize: 14, color: colors.muted, fontWeight: '500' },
  total: { fontSize: 32, fontWeight: '800', color: colors.text, marginVertical: 2, fontVariant: ['tabular-nums'] },
  per: { fontSize: 16, fontWeight: '500', color: colors.muted },
  muted: { fontSize: 14, color: colors.muted, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  likely: { fontSize: 12, fontWeight: '700', color: colors.green, backgroundColor: colors.greenSoft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, overflow: 'hidden' },
  maybe: { fontSize: 12, fontWeight: '700', color: colors.amber, backgroundColor: colors.amberSoft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, overflow: 'hidden' },
  buttons: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
  confirmedRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md },
  border: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  amount: { fontSize: 16, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
});
