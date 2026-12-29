// Add, change or stop a repeating bill. id = "new" to add one.
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { api } from '../../lib/api';
import { space, useColors, useStyles } from '../../lib/theme';
import { today } from '../../lib/format';
import { confirm, notify } from '../../lib/confirm';
import { Button, Chip, ErrorState, Field, Loading, SectionTitle } from '../../components/ui';
import CategoryPicker from '../../components/CategoryPicker';

const IDEAS = ['Rent', 'Phone', 'Internet', 'Hydro', 'Car payment', 'Insurance', 'Gym', 'Tuition'];
const REPEATS = [['weekly', 'Every week'], ['biweekly', 'Every 2 weeks'], ['monthly', 'Every month'], ['yearly', 'Every year']];

export default function BillEditor() {
  useColors(); const styles = useStyles(makeStyles);
  const { id } = useLocalSearchParams();
  const isNew = id === 'new';
  const router = useRouter();
  const [categories, setCategories] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ name: '', amount: '', frequency: 'monthly', next_date: today(), category_id: null });
  const [saving, setSaving] = useState(false);
  const set = changes => setForm(f => ({ ...f, ...changes }));

  useEffect(() => {
    Promise.all([api.categories(), isNew ? [] : api.bills()]).then(([cats, bills]) => {
      if (!isNew) {
        const b = bills.find(x => String(x.id) === String(id));
        if (!b) return setError('Bill not found');
        setForm({ ...b, amount: String(b.amount) });
      }
      setCategories(cats);
    }).catch(e => setError(e.message));
  }, [id, isNew]);

  if (error) return <ErrorState message={error} />;
  if (!categories) return <Loading />;

  const amount = Number(form.amount.replace(',', '.'));
  const canSave = form.name.trim() && amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(form.next_date);

  async function save() {
    setSaving(true);
    const bill = { name: form.name.trim(), amount, frequency: form.frequency, next_date: form.next_date, category_id: form.category_id };
    try {
      if (isNew) await api.addBill(bill); else await api.updateBill(id, bill);
      router.back();
    } catch (e) {
      notify("Couldn't save", e.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!(await confirm(`Stop ${form.name}?`, 'It won’t be added any more. The ones already in your transactions stay.', { okText: 'Stop it', destructive: true }))) return;
    try { await api.deleteBill(id); router.back(); } catch (e) { notify("Couldn't stop it", e.message); }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: isNew ? 'New repeating bill' : form.name || 'Repeating bill' }} />
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <Text style={styles.hint}>For payments a card tap can't catch, like rent. The app adds it on the day, every time.</Text>
        <Field label="What is it?" value={form.name} onChangeText={name => set({ name })} placeholder="e.g. Rent" maxLength={60} returnKeyType="done" />
        {isNew ? (
          <View style={styles.wrap}>
            {IDEAS.map(n => <Chip key={n} label={n} selected={form.name === n} onPress={() => set({ name: n })} />)}
          </View>
        ) : null}
        <Field label="Amount" value={form.amount} onChangeText={t => set({ amount: t.replace(/[^0-9.,]/g, '') })} placeholder="0.00" keyboardType="decimal-pad" />

        <SectionTitle>How often</SectionTitle>
        <View style={styles.wrap}>
          {REPEATS.map(([key, label]) => <Chip key={key} label={label} selected={form.frequency === key} onPress={() => set({ frequency: key })} />)}
        </View>
        <Field
          label={isNew ? 'First payment' : 'Next payment'}
          value={form.next_date}
          onChangeText={next_date => set({ next_date })}
          placeholder="YYYY-MM-DD"
          autoCapitalize="none"
          hint={isNew ? 'Year-month-day. If it’s in the past, the app also adds the ones since then.' : 'Year-month-day'}
        />

        <SectionTitle>Category</SectionTitle>
        <CategoryPicker categories={categories} value={form.category_id} onChange={category_id => set({ category_id })} allowAuto />

        <Button title={isNew ? 'Add bill' : 'Save'} icon="checkmark" onPress={save} disabled={!canSave} loading={saving} style={{ marginTop: space.lg }} />
        {!isNew ? <Button title="Stop this bill" kind="danger" icon="trash-outline" onPress={remove} style={{ marginTop: space.md }} /> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const makeStyles = colors => StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 40 },
  hint: { fontSize: 14, color: colors.muted, lineHeight: 20, marginBottom: space.lg },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: space.md },
});
