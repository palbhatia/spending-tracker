// Dashboard: how much you spent this month, by category, and where.
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../../lib/api';
import { useLoad } from '../../lib/useLoad';
import { radius, space, useColors, useStyles } from '../../lib/theme';
import { currentMonth, money, percentChange } from '../../lib/format';
import { Card, CategoryBubble, ErrorState, Loading, MonthSwitcher, SectionTitle } from '../../components/ui';

export default function Dashboard() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const router = useRouter();
  const [month, setMonth] = useState(currentMonth());
  const [open, setOpen] = useState({}); // which category cards are expanded
  const { data, error, loading, refreshing, refresh, reload } = useLoad(() => api.summary(month), [month]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;

  const currency = data.currencies?.[0] || 'CAD';
  // Categories stay in the order you set in Settings (drag to reorder), not by amount.
  const categories = data.categories;
  const spent = categories.filter(c => c.total > 0);
  const positiveTotal = spent.reduce((s, c) => s + Math.max(c.total, 0), 0);
  const change = percentChange(data.total_spent, data.last_month_total);

  const openTransactions = params => router.navigate({ pathname: '/transactions', params: { month, ...params } });

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.muted} />}
    >
      <MonthSwitcher month={month} onChange={setMonth} />

      <Card>
        <Text style={styles.kicker}>Spent this month</Text>
        <Text style={styles.total}>{money(data.total_spent, currency)}</Text>
        {data.last_month_total > 0 ? (
          // Tap to see which categories went up or down
          <Pressable
            onPress={() => router.push({ pathname: '/compare', params: { month } })}
            style={({ pressed }) => [styles.compareRow, pressed && { opacity: 0.6 }]}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)} percent from last month. See what changed.`}
          >
            {change !== 0 ? (
              <Ionicons name={change > 0 ? 'arrow-up' : 'arrow-down'} size={14} color={change > 0 ? colors.red : colors.green} />
            ) : null}
            <Text style={[styles.compare, { color: change > 0 ? colors.red : change < 0 ? colors.green : colors.muted }]}>
              {change === 0 ? 'Same' : `${Math.abs(change)}%`}
            </Text>
            <Text style={styles.compareMuted}>{change === 0 ? ' as last month' : ' from last month'}</Text>
            <Ionicons name="chevron-forward" size={14} color={colors.faint} style={{ marginLeft: 2 }} />
          </Pressable>
        ) : (
          <Text style={styles.compareMuted}>Nothing to compare with last month yet</Text>
        )}

        {positiveTotal > 0 ? (
          <View style={styles.bar}>
            {spent.filter(c => c.total > 0).map(c => (
              <View key={c.id} style={{ flex: c.total / positiveTotal, backgroundColor: c.color }} />
            ))}
          </View>
        ) : null}
      </Card>

      {data.needs_review_count > 0 ? (
        <Card style={styles.review} onPress={() => openTransactions({ review: '1' })}>
          <Ionicons name="help-circle" size={22} color={colors.amber} />
          <Text style={styles.reviewText}>
            {data.needs_review_count} transaction{data.needs_review_count === 1 ? '' : 's'} to double-check
          </Text>
          <Ionicons name="chevron-forward" size={18} color={colors.amber} />
        </Card>
      ) : null}

      <SectionTitle right={
        <Pressable onPress={() => router.navigate('/settings')} hitSlop={10}>
          <Text style={styles.link}>Edit</Text>
        </Pressable>
      }>Categories</SectionTitle>

      {categories.map(c => {
        const isOpen = !!open[c.id];
        const share = positiveTotal > 0 ? Math.max(c.total, 0) / positiveTotal : 0;
        return (
          <Card key={c.id} style={{ paddingVertical: space.md }}>
            <Pressable onPress={() => setOpen(o => ({ ...o, [c.id]: !o[c.id] }))} style={styles.catRow}>
              <CategoryBubble icon={c.icon} color={c.color} />
              <View style={styles.catMiddle}>
                <Text style={styles.catName} numberOfLines={1}>{c.name}</Text>
                <Text style={styles.catSub} numberOfLines={1}>
                  {c.count === 0 ? 'No spending yet' : `${c.count} transaction${c.count === 1 ? '' : 's'} · ${Math.round(share * 100)}%`}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.catTotal, c.count === 0 && { color: colors.faint }]}>{money(c.total, currency)}</Text>
              </View>
              <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.faint} style={{ marginLeft: 6 }} />
            </Pressable>

            <View style={styles.track}>
              <View style={[styles.fill, { width: `${share * 100}%`, backgroundColor: c.color }]} />
            </View>

            {isOpen ? (
              <View style={styles.places}>
                {c.places.map(p => (
                  <View key={p.name} style={styles.placeRow}>
                    <Text style={styles.placeName} numberOfLines={1}>{p.name}</Text>
                    {p.count > 1 ? <Text style={styles.placeCount}>×{p.count}</Text> : null}
                    <Text style={[styles.placeTotal, p.total < 0 && { color: colors.green }]}>{money(p.total, currency)}</Text>
                  </View>
                ))}
                {c.places.length === 0 ? <Text style={[styles.catSub, { paddingVertical: space.sm }]}>Nothing spent here this month.</Text> : null}
                <View style={styles.links}>
                  <Pressable onPress={() => router.push(`/category/${c.id}`)} style={styles.seeAll} hitSlop={6}>
                    <Ionicons name="create-outline" size={16} color={colors.primary} />
                    <Text style={[styles.seeAllText, { marginLeft: 4 }]}>Edit category</Text>
                  </Pressable>
                  {c.count > 0 ? (
                    <Pressable onPress={() => openTransactions({ category: String(c.id) })} style={styles.seeAll} hitSlop={6}>
                      <Text style={styles.seeAllText}>
                        {c.more_places > 0 ? `See all (${c.more_places} more)` : 'See transactions'}
                      </Text>
                      <Ionicons name="chevron-forward" size={16} color={colors.primary} />
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : null}
          </Card>
        );
      })}
    </ScrollView>
  );
}

const makeStyles = colors => StyleSheet.create({
  page: { padding: space.lg, paddingTop: space.xs, paddingBottom: 40 },
  kicker: { fontSize: 14, color: colors.muted, fontWeight: '500' },
  total: { fontSize: 38, fontWeight: '800', color: colors.text, marginTop: 2, fontVariant: ['tabular-nums'] },
  compareRow: { flexDirection: 'row', alignItems: 'center', marginTop: 4, alignSelf: 'flex-start' },
  compare: { fontSize: 14, fontWeight: '700', marginLeft: 2 },
  compareMuted: { fontSize: 14, color: colors.muted },
  bar: { flexDirection: 'row', height: 10, borderRadius: radius.pill, overflow: 'hidden', marginTop: space.lg, backgroundColor: colors.border, gap: 2 },
  review: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.amberSoft, borderColor: colors.amberBorder, paddingVertical: space.md },
  reviewText: { flex: 1, marginLeft: space.sm, fontSize: 15, fontWeight: '600', color: colors.amberText },
  catRow: { flexDirection: 'row', alignItems: 'center' },
  catMiddle: { flex: 1, marginLeft: space.md, marginRight: space.sm },
  catName: { fontSize: 16, fontWeight: '600', color: colors.text },
  catSub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  catTotal: { fontSize: 16, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  track: { height: 4, backgroundColor: colors.track, borderRadius: radius.pill, marginTop: space.md, overflow: 'hidden' },
  fill: { height: 4, borderRadius: radius.pill },
  places: { marginTop: space.sm },
  placeRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  placeName: { flex: 1, fontSize: 15, color: colors.text },
  placeCount: { fontSize: 13, color: colors.faint, marginRight: space.sm },
  placeTotal: { fontSize: 15, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  seeAll: { flexDirection: 'row', alignItems: 'center', paddingTop: space.md },
  seeAllText: { color: colors.primary, fontWeight: '600', fontSize: 14, marginRight: 2 },
  links: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { color: colors.primary, fontWeight: '600', fontSize: 15 },
});
