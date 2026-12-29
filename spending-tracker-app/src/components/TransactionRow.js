// One line in the transactions list.
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CategoryBubble } from './ui';
import { space, useColors, useStyles } from '../lib/theme';
import { ORIGINS, money } from '../lib/format';

export default function TransactionRow({ tx, onPress }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const refund = tx.amount < 0;
  const where = tx.source === 'manual' && !tx.account
    ? (ORIGINS[tx.origin] ? ORIGINS[tx.origin] : tx.payment_method === 'cash' ? 'Cash' : tx.payment_method === 'card' ? 'Card' : 'Added by you')
    : tx.account ? `${tx.account.name}${tx.account.mask ? ` ••${tx.account.mask}` : ''}` : null;
  const sub = [tx.category?.name, where].filter(Boolean).join(' · ');

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.pressed }]}>
      <CategoryBubble icon={tx.category?.icon} color={tx.category?.color} size={40} />
      <View style={styles.middle}>
        <Text style={[styles.label, tx.excluded && styles.dim]} numberOfLines={1}>{tx.label}</Text>
        <View style={styles.subRow}>
          {tx.needs_review ? <View style={styles.tagAmber}><Text style={styles.tagAmberText}>Check</Text></View> : null}
          {tx.pending ? <View style={styles.tagGrey}><Text style={styles.tagGreyText}>Pending</Text></View> : null}
          {tx.excluded ? <View style={styles.tagGrey}><Text style={styles.tagGreyText}>Not spending</Text></View> : null}
          <Text style={styles.sub} numberOfLines={1}>{sub}</Text>
        </View>
      </View>
      <Text style={[styles.amount, refund && { color: colors.green }, tx.excluded && styles.dim]}>
        {money(tx.amount, tx.currency)}
      </Text>
    </Pressable>
  );
}

const makeStyles = colors => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: space.lg, backgroundColor: colors.card },
  middle: { flex: 1, marginHorizontal: space.md },
  label: { fontSize: 16, fontWeight: '600', color: colors.text },
  subRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  sub: { fontSize: 13, color: colors.muted, flexShrink: 1 },
  amount: { fontSize: 16, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  dim: { color: colors.faint },
  tagAmber: { backgroundColor: colors.amberSoft, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, marginRight: 6 },
  tagAmberText: { fontSize: 11, fontWeight: '700', color: colors.amber },
  tagGrey: { backgroundColor: colors.track, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, marginRight: 6 },
  tagGreyText: { fontSize: 11, fontWeight: '600', color: colors.muted },
});
