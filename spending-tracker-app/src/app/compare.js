// This month vs last month: which categories went up and which went down.
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../lib/api';
import { useLoad } from '../lib/useLoad';
import { space, useColors, useStyles } from '../lib/theme';
import { currentMonth, monthLabel, money, percentChange, shiftMonth } from '../lib/format';
import { Card, CategoryBubble, ErrorState, Loading, SectionTitle } from '../components/ui';

export default function Compare() {
  const colors = useColors();
  const styles = useStyles(makeStyles);
  const router = useRouter();
  const { month = currentMonth() } = useLocalSearchParams();
  const { data, error, loading, reload } = useLoad(() => api.summary(month), [month]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;

  const currency = data.currencies?.[0] || 'CAD';
  const thisName = monthLabel(month).split(' ')[0];
  const lastName = monthLabel(shiftMonth(month, -1)).split(' ')[0];
  const change = percentChange(data.total_spent, data.last_month_total);
  const diff = data.total_spent - data.last_month_total;

  const rows = data.categories
    .filter(c => c.total || c.last_month_total)
    .map(c => ({ ...c, diff: c.total - c.last_month_total, pct: percentChange(c.total, c.last_month_total) }))
    .sort((a, b) => b.diff - a.diff);
  const up = rows.filter(r => r.diff > 0.005);
  const down = rows.filter(r => r.diff < -0.005);
  const same = rows.filter(r => Math.abs(r.diff) <= 0.005);

  const Row = ({ r }) => {
    const isUp = r.diff > 0;
    const tone = Math.abs(r.diff) <= 0.005 ? colors.muted : isUp ? colors.red : colors.green;
    return (
      <Card onPress={() => router.navigate({ pathname: '/transactions', params: { month, category: String(r.id) } })} style={styles.row}>
        <CategoryBubble icon={r.icon} color={r.color} size={38} />
        <View style={styles.middle}>
          <Text style={styles.name} numberOfLines={1}>{r.name}</Text>
          <Text style={styles.sub} numberOfLines={2}>
            {thisName.slice(0, 3)} {money(r.total, currency)} · {lastName.slice(0, 3)} {money(r.last_month_total, currency)}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[styles.diff, { color: tone }]}>
            {Math.abs(r.diff) <= 0.005 ? 'Same' : `${isUp ? '+' : '−'}${money(Math.abs(r.diff), currency)}`}
          </Text>
          <Text style={[styles.pct, { color: tone }]}>
            {r.last_month_total === 0 ? 'new' : r.pct === null || Math.abs(r.diff) <= 0.005 ? '' : `${isUp ? '↑' : '↓'} ${Math.abs(r.pct)}%`}
          </Text>
        </View>
      </Card>
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.page} contentInsetAdjustmentBehavior="automatic">
      <Stack.Screen options={{ title: `${thisName} vs ${lastName}` }} />
      <Card>
        <Text style={styles.kicker}>{thisName} so far</Text>
        <Text style={styles.total}>{money(data.total_spent, currency)}</Text>
        {data.last_month_total > 0 ? (
          <View style={styles.summaryRow}>
            <Ionicons name={diff > 0 ? 'arrow-up' : 'arrow-down'} size={15} color={diff > 0 ? colors.red : colors.green} />
            <Text style={[styles.summaryText, { color: diff > 0 ? colors.red : colors.green }]}>
              {money(Math.abs(diff), currency)} {diff > 0 ? 'more' : 'less'} than {lastName} ({Math.abs(change)}%)
            </Text>
          </View>
        ) : (
          <Text style={styles.sub}>No spending in {lastName} to compare with.</Text>
        )}
        <Text style={[styles.sub, { marginTop: space.xs }]}>{lastName} total: {money(data.last_month_total, currency)}</Text>
      </Card>

      {up.length > 0 ? <SectionTitle>Went up</SectionTitle> : null}
      {up.map(r => <Row key={r.id} r={r} />)}

      {down.length > 0 ? <SectionTitle>Went down</SectionTitle> : null}
      {[...down].reverse().map(r => <Row key={r.id} r={r} />)}

      {same.length > 0 ? <SectionTitle>No change</SectionTitle> : null}
      {same.map(r => <Row key={r.id} r={r} />)}

      <Text style={styles.footnote}>
        Tap a category to see its transactions. If {thisName} isn't over yet, it's compared with all of {lastName}.
      </Text>
    </ScrollView>
  );
}

const makeStyles = colors => StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 40 },
  kicker: { fontSize: 14, color: colors.muted, fontWeight: '500' },
  total: { fontSize: 34, fontWeight: '800', color: colors.text, marginTop: 2, fontVariant: ['tabular-nums'] },
  summaryRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  summaryText: { fontSize: 15, fontWeight: '600', marginLeft: 4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md },
  middle: { flex: 1, marginHorizontal: space.md },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  sub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  diff: { fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pct: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  footnote: { fontSize: 13, color: colors.muted, textAlign: 'center', marginTop: space.md, lineHeight: 19 },
});
