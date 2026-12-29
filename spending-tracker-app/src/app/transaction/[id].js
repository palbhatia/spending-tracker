// Fix a transaction: rename it, change its category, mark it as not spending, add a note.
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { api, txCache } from '../../lib/api';
import { space, useColors, useStyles } from '../../lib/theme';
import { EXCLUDED_REASONS, ORIGINS, dayLabel, money } from '../../lib/format';
import { confirm, notify } from '../../lib/confirm';
import { Button, Card, CategoryBubble, ErrorState, Field, Loading, SectionTitle } from '../../components/ui';
import CategoryPicker from '../../components/CategoryPicker';

export default function TransactionDetail() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const [tx, setTx] = useState(txCache.get(Number(id)) || null);
  const [categories, setCategories] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  // Form state
  const [label, setLabel] = useState('');
  const [categoryId, setCategoryId] = useState(null);
  const [remember, setRemember] = useState(true);
  const [counts, setCounts] = useState(true);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const cats = await api.categories();
        setCategories(cats);
        let t = txCache.get(Number(id));
        if (!t) {
          const all = await api.transactions({ include_excluded: true });
          all.forEach(x => txCache.set(x.id, x));
          t = txCache.get(Number(id));
        }
        if (!t) throw new Error('Transaction not found');
        setTx(t);
      } catch (e) { setError(e.message); }
    })();
  }, [id]);

  useEffect(() => {
    if (!tx) return;
    setLabel(tx.label || '');
    setCategoryId(tx.category?.id ?? null);
    setCounts(!tx.excluded);
    setNote(tx.note || '');
    setAmount(String(tx.amount));
    setDate(tx.date);
  }, [tx]);

  if (error) return <ErrorState message={error} />;
  if (!tx || !categories) return <Loading />;

  const isManual = tx.source === 'manual' && tx.origin !== 'statement'; // you can edit or delete these; statement lines stay as the bank wrote them
  const typedIn = isManual && !tx.origin;           // you entered it by hand, so it always counts
  const categoryChanged = categoryId !== (tx.category?.id ?? null);

  async function save() {
    const changes = {};
    if (label.trim() !== (tx.label || '')) changes.label = label.trim(); // empty = back to automatic name
    if (categoryChanged) { changes.category_id = categoryId; changes.remember_merchant = remember; }
    if (counts === tx.excluded) changes.excluded = !counts;
    if (note !== (tx.note || '')) changes.note = note;
    if (isManual) {
      if (amount !== String(tx.amount)) {
        if (!Number.isFinite(Number(amount))) return notify('Check the amount', 'Enter a number like 12.50');
        changes.amount = Number(amount);
      }
      if (date !== tx.date) changes.date = date;
      if (changes.label !== undefined && changes.label) changes.description = changes.label;
    }
    if (Object.keys(changes).length === 0) return router.back();
    setSaving(true);
    try {
      const updated = await api.updateTransaction(tx.id, changes);
      txCache.set(updated.id, updated);
      router.back();
    } catch (e) {
      notify("Couldn't save", e.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!(await confirm('Delete this expense?', `${tx.label} · ${money(tx.amount, tx.currency)}`, { okText: 'Delete', destructive: true }))) return;
    try {
      await api.deleteTransaction(tx.id);
      txCache.delete(tx.id);
      router.back();
    } catch (e) { notify("Couldn't delete", e.message); }
  }

  const selectedCat = categories.find(c => c.id === categoryId);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: tx.label }} />
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
        <View style={styles.hero}>
          <CategoryBubble icon={selectedCat?.icon} color={selectedCat?.color} size={56} />
          <Text style={[styles.amount, tx.amount < 0 && { color: colors.green }]}>{money(tx.amount, tx.currency)}</Text>
          <Text style={styles.meta}>
            {dayLabel(tx.date)}
            {tx.account ? ` · ${tx.account.name}${tx.account.mask ? ` ••${tx.account.mask}` : ''}` : tx.source === 'manual' ? ` · ${ORIGINS[tx.origin] || (tx.payment_method === 'cash' ? 'Cash' : 'Added by you')}` : ''}
            {tx.pending ? ' · Pending' : ''}
          </Text>
          {tx.description && tx.description !== tx.label ? <Text style={styles.bankText}>Bank says: {tx.description}</Text> : null}
        </View>

        {tx.needs_review ? (
          <Card style={styles.reviewNote}>
            <Text style={styles.reviewText}>{tx.source === 'manual' ? "The app wasn't sure where this goes." : "The bank wasn't sure about this one."} Is {tx.category?.name} right?</Text>
          </Card>
        ) : null}

        <Field
          label="Where was it?"
          value={label}
          onChangeText={setLabel}
          placeholder="e.g. No Frills"
          hint={isManual ? null : 'Leave empty to use the automatic name.'}
          returnKeyType="done"
        />

        {isManual ? (
          <View style={{ flexDirection: 'row', gap: space.md }}>
            <View style={{ flex: 1 }}>
              <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Date" value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" autoCapitalize="none" />
            </View>
          </View>
        ) : null}

        <SectionTitle>Category</SectionTitle>
        <CategoryPicker categories={categories} value={categoryId} onChange={setCategoryId} />

        {categoryChanged && !typedIn ? (
          <Card style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchTitle}>Always use {selectedCat?.name} for {tx.label}</Text>
              <Text style={styles.switchSub}>Past and future {tx.label} charges move too.</Text>
            </View>
            <Switch value={remember} onValueChange={setRemember} />
          </Card>
        ) : null}

        {!typedIn ? (
          <Card style={[styles.switchRow, { marginTop: space.md }]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchTitle}>Count as spending</Text>
              <Text style={styles.switchSub}>
                {counts ? 'Included in your monthly totals.' : (EXCLUDED_REASONS[tx.excluded ? tx.excluded_reason : 'user'] || 'Left out of your totals.')}
              </Text>
            </View>
            <Switch value={counts} onValueChange={setCounts} />
          </Card>
        ) : null}

        <SectionTitle>Note</SectionTitle>
        <Field value={note} onChangeText={setNote} placeholder="Add a note (optional)" multiline style={[{ minHeight: 70, textAlignVertical: 'top' }]} />

        <Button title="Save" onPress={save} loading={saving} />
        {isManual ? <Button title="Delete expense" kind="danger" icon="trash-outline" onPress={remove} style={{ marginTop: space.md }} /> : null}
        <Pressable onPress={() => router.back()} style={{ padding: space.lg, alignItems: 'center' }}>
          <Text style={{ color: colors.muted, fontSize: 15 }}>Cancel</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const makeStyles = colors => StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 40 },
  hero: { alignItems: 'center', marginBottom: space.xl, marginTop: space.sm },
  amount: { fontSize: 34, fontWeight: '800', color: colors.text, marginTop: space.md, fontVariant: ['tabular-nums'] },
  meta: { fontSize: 14, color: colors.muted, marginTop: 4, textAlign: 'center' },
  bankText: { fontSize: 12, color: colors.faint, marginTop: 4, textAlign: 'center' },
  reviewNote: { backgroundColor: colors.amberSoft, borderColor: colors.amberBorder },
  reviewText: { color: colors.amberText, fontSize: 14, fontWeight: '500' },
  switchRow: { flexDirection: 'row', alignItems: 'center', marginTop: space.sm, marginBottom: 0 },
  switchTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  switchSub: { fontSize: 13, color: colors.muted, marginTop: 2, marginRight: space.sm },
});
