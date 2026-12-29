// Every transaction for a month, with filters. Tap one to fix it.
import { useEffect, useMemo, useState } from 'react';
import { RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { api, txCache } from '../../lib/api';
import { useLoad } from '../../lib/useLoad';
import { ordered, space, useColors, useStyles } from '../../lib/theme';
import { currentMonth, dayLabel, money } from '../../lib/format';
import { Chip, ChipRow, Empty, ErrorState, Loading, MonthSwitcher } from '../../components/ui';
import TransactionRow from '../../components/TransactionRow';

export default function Transactions() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const router = useRouter();
  const params = useLocalSearchParams();
  const [month, setMonth] = useState(params.month || currentMonth());
  const [categoryId, setCategoryId] = useState(params.category ? Number(params.category) : null);
  const [review, setReview] = useState(params.review === '1');
  const [showExcluded, setShowExcluded] = useState(false);

  // When the dashboard sends us here with a filter, apply it.
  useEffect(() => {
    if (params.month) setMonth(params.month);
    setCategoryId(params.category ? Number(params.category) : null);
    setReview(params.review === '1');
  }, [params.month, params.category, params.review]);

  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const [txs, categories] = await Promise.all([
      api.transactions({ month, category_id: categoryId, needs_review: review, include_excluded: showExcluded }),
      api.categories(),
    ]);
    txs.forEach(t => txCache.set(t.id, t));
    return { txs, categories };
  }, [month, categoryId, review, showExcluded]);

  const sections = useMemo(() => {
    const byDay = new Map();
    for (const t of data?.txs || []) {
      if (!byDay.has(t.date)) byDay.set(t.date, []);
      byDay.get(t.date).push(t);
    }
    return [...byDay.entries()].map(([date, items]) => ({
      title: dayLabel(date),
      total: items.filter(t => !t.excluded).reduce((s, t) => s + t.amount, 0),
      currency: items[0]?.currency,
      data: items,
    }));
  }, [data]);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;

  const filters = (
    <View style={styles.filters}>
      <MonthSwitcher month={month} onChange={setMonth} />
      <ChipRow>
        <Chip label="All" selected={!categoryId && !review} onPress={() => { setCategoryId(null); setReview(false); }} />
        <Chip label="To check" icon="❓" color={colors.amber} selected={review} onPress={() => setReview(r => !r)} />
        {ordered(data.categories).map(c => (
          <Chip
            key={c.id}
            label={c.name}
            icon={c.icon}
            color={c.color}
            selected={categoryId === c.id}
            onPress={() => setCategoryId(id => (id === c.id ? null : c.id))}
          />
        ))}
        <Chip label="Show transfers" icon="↔️" selected={showExcluded} onPress={() => setShowExcluded(s => !s)} />
      </ChipRow>
    </View>
  );

  return (
    <SectionList
      sections={sections}
      keyExtractor={t => String(t.id)}
      ListHeaderComponent={filters}
      stickySectionHeadersEnabled={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.muted} />}
      renderSectionHeader={({ section }) => (
        <View style={styles.dayRow}>
          <Text style={styles.day}>{section.title}</Text>
          <Text style={styles.dayTotal}>{money(section.total, section.currency)}</Text>
        </View>
      )}
      renderItem={({ item, index, section }) => (
        <View style={[
          index === 0 && styles.firstRow,
          index === section.data.length - 1 && styles.lastRow,
          { marginHorizontal: space.lg, overflow: 'hidden' },
        ]}>
          <TransactionRow tx={item} onPress={() => router.push(`/transaction/${item.id}`)} />
          {index < section.data.length - 1 ? <View style={styles.sep} /> : null}
        </View>
      )}
      ListEmptyComponent={
        <Empty
          title={review ? 'All checked' : 'No transactions'}
          message={review ? 'Nothing left to double-check this month.' : 'Nothing here for this month and filter.'}
        />
      }
      contentContainerStyle={{ paddingBottom: 40 }}
    />
  );
}

const makeStyles = colors => StyleSheet.create({
  filters: { paddingHorizontal: space.lg, paddingTop: space.xs },
  dayRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: space.lg + 4, paddingTop: space.lg, paddingBottom: 6 },
  day: { fontSize: 13, fontWeight: '600', color: colors.muted },
  dayTotal: { fontSize: 13, color: colors.muted, fontVariant: ['tabular-nums'] },
  firstRow: { borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  lastRow: { borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 68 },
});
