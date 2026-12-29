// Log a cash (or any other) expense by hand.
import { useCallback, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../../lib/api';
import { radius, space, useColors, useStyles } from '../../lib/theme';
import { money, today, yesterday, dayLabel } from '../../lib/format';
import { notify } from '../../lib/confirm';
import { Button, Card, Chip, Field, SectionTitle } from '../../components/ui';
import CategoryPicker from '../../components/CategoryPicker';

const METHODS = [
  { key: 'cash', label: 'Cash', icon: '💵' },
  { key: 'card', label: 'Card', icon: '💳' },
  { key: 'other', label: 'Other', icon: '🔹' },
];

export default function AddExpense() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const router = useRouter();
  const [categories, setCategories] = useState([]);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState(null); // null = let the app pick
  const [method, setMethod] = useState('cash');
  const [date, setDate] = useState(today());
  const [customDate, setCustomDate] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);
  const scroller = useRef(null);

  useFocusEffect(useCallback(() => {
    api.categories().then(setCategories).catch(() => {});
  }, []));

  const amountNumber = Number(amount.replace(',', '.'));
  const canSave = amount && Number.isFinite(amountNumber) && amountNumber !== 0 && description.trim() && /^\d{4}-\d{2}-\d{2}$/.test(date);

  async function save() {
    if (!canSave) return;
    setSaving(true);
    try {
      const tx = await api.addTransaction({
        amount: amountNumber,
        description: description.trim(),
        category_id: categoryId ?? undefined,
        payment_method: method,
        date,
        note: note.trim() || undefined,
      });
      setSaved(tx);
      scroller.current?.scrollTo({ y: 0, animated: true }); // so you see the "Saved" message
      setAmount(''); setDescription(''); setCategoryId(null); setNote(''); setDate(today()); setCustomDate(false);
    } catch (e) {
      notify("Couldn't save", e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroller} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        {saved ? (
          <Card style={styles.saved}>
            <Ionicons name="checkmark-circle" size={22} color={colors.green} />
            <Text style={styles.savedText}>
              Saved {money(saved.amount, saved.currency)} at {saved.label} → {saved.category?.icon} {saved.category?.name}
            </Text>
          </Card>
        ) : null}

        <Pressable onPress={() => router.push('/import')} style={({ pressed }) => [styles.upload, pressed && { opacity: 0.6 }]} accessibilityRole="button">
          <Ionicons name="document-text-outline" size={18} color={colors.primary} />
          <Text style={styles.uploadText}>Upload a statement instead</Text>
        </Pressable>

        <View style={styles.amountBox}>
          <Text style={styles.dollar}>$</Text>
          <TextInput
            value={amount}
            onChangeText={t => { setAmount(t.replace(/[^0-9.,-]/g, '')); setSaved(null); }}
            placeholder="0.00"
            placeholderTextColor={colors.faint}
            keyboardAppearance={colors.scheme}
            keyboardType="decimal-pad"
            style={styles.amountInput}
            accessibilityLabel="Amount"
          />
        </View>

        <Field
          label="What was it?"
          value={description}
          onChangeText={t => { setDescription(t); setSaved(null); }}
          placeholder="e.g. No Frills, coffee, haircut"
          returnKeyType="done"
        />

        <SectionTitle>Category</SectionTitle>
        <CategoryPicker categories={categories} value={categoryId} onChange={setCategoryId} allowAuto />
        <Text style={styles.hint}>
          {categoryId == null ? '“Auto” sorts known places for you (No Frills → Grocery). Anything else goes to Other.' : ' '}
        </Text>

        <SectionTitle>Paid with</SectionTitle>
        <View style={styles.wrap}>
          {METHODS.map(m => (
            <Chip key={m.key} label={m.label} icon={m.icon} selected={method === m.key} onPress={() => setMethod(m.key)} />
          ))}
        </View>

        <SectionTitle>When</SectionTitle>
        <View style={styles.wrap}>
          <Chip label="Today" selected={!customDate && date === today()} onPress={() => { setCustomDate(false); setDate(today()); }} />
          <Chip label="Yesterday" selected={!customDate && date === yesterday()} onPress={() => { setCustomDate(false); setDate(yesterday()); }} />
          <Chip label={customDate ? dayLabelSafe(date) : 'Other day'} icon="📅" selected={customDate} onPress={() => setCustomDate(true)} />
        </View>
        {customDate ? (
          <Field value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" autoCapitalize="none" hint="Type the date as year-month-day, e.g. 2026-11-20" />
        ) : null}

        <Field label="Note" value={note} onChangeText={setNote} placeholder="Optional" />

        <Button title="Save expense" icon="checkmark" onPress={save} disabled={!canSave} loading={saving} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function dayLabelSafe(d) {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? dayLabel(d) : 'Other day';
}

const makeStyles = colors => StyleSheet.create({
  page: { padding: space.lg, paddingTop: space.xs, paddingBottom: 40 },
  upload: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: space.sm, marginBottom: space.sm },
  uploadText: { color: colors.primary, fontWeight: '600', fontSize: 15, marginLeft: 6 },
  amountBox: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card,
    borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, paddingVertical: space.lg, marginBottom: space.lg,
  },
  dollar: { fontSize: 36, fontWeight: '700', color: colors.muted, marginRight: 4 },
  amountInput: { fontSize: 44, fontWeight: '800', color: colors.text, width: 190, textAlign: 'left', fontVariant: ['tabular-nums'], padding: 0, outlineStyle: 'none' },
  hint: { fontSize: 13, color: colors.muted, marginBottom: space.sm, lineHeight: 18 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: space.sm },
  saved: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.greenSoft, borderColor: colors.greenBorder },
  savedText: { flex: 1, marginLeft: space.sm, color: colors.greenText, fontSize: 15, fontWeight: '500' },
});
