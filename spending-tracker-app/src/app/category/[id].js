// Add, rename, recolour or delete a category. id = "new" to add one.
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { api } from '../../lib/api';
import { CATEGORY_COLORS, ordered, space, useColors, useStyles } from '../../lib/theme';
import { confirm, notify } from '../../lib/confirm';
import { Button, CategoryBubble, Chip, ErrorState, Field, Loading, SectionTitle } from '../../components/ui';

// Emoji choices, grouped loosely: food, getting around, home & bills, fun, health, people, money, other.
const ICONS = [
  '🛒', '🍔', '🍕', '🌮', '🍣', '🥗', '☕', '🧋', '🍺', '🍷', '🍩', '🥡',
  '⛽', '🚗', '🚌', '🚇', '🚲', '🚕', '✈️', '🅿️', '🛞', '🧳',
  '💡', '🏠', '🔑', '📱', '💻', '📶', '🔌', '🧺', '🛋️', '🔧',
  '🔁', '🎬', '🎮', '🎵', '🎟️', '📺', '🎉', '🎨', '📸', '⚽',
  '💊', '🏥', '🏋️', '🧘', '💇', '🦷', '🧴', '👓',
  '🛍️', '👕', '👟', '💄', '🎁', '🐶', '🐱', '👶', '📚', '🎓', '✏️',
  '💰', '💵', '💳', '🏦', '📈', '🧾', '🙏', '❤️', '🏷️', '📦', '⭐', '❓',
];

// Quick names to pick from. Tapping one fills in the name and a matching emoji.
const NAME_IDEAS = [
  ['Groceries', '🛒'], ['Eating out', '🍔'], ['Coffee', '☕'], ['Gas', '⛽'], ['Transit', '🚌'], ['Car', '🚗'],
  ['Rent', '🏠'], ['Bills', '💡'], ['Phone & internet', '📱'], ['Subscriptions', '🔁'], ['Shopping', '🛍️'],
  ['Clothes', '👕'], ['Entertainment', '🎬'], ['Gaming', '🎮'], ['Going out', '🍺'], ['Health', '💊'],
  ['Fitness', '🏋️'], ['Personal care', '💇'], ['School', '📚'], ['Travel', '✈️'], ['Gifts', '🎁'],
  ['Pets', '🐶'], ['Savings', '💰'], ['Other', '📦'],
];

// Keep just the first emoji someone types (emoji can be several characters long).
function firstEmoji(text) {
  const t = (text || '').trim();
  if (!t) return '';
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const first = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)[Symbol.iterator]().next().value;
    return first ? first.segment : t;
  }
  return Array.from(t).slice(0, 2).join('');
}

export default function CategoryEditor() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const { id } = useLocalSearchParams();
  const isNew = id === 'new';
  const router = useRouter();
  const [all, setAll] = useState(null);
  const [error, setError] = useState(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('🏷️');
  const [color, setColor] = useState(CATEGORY_COLORS[0]);
  const [moveTo, setMoveTo] = useState(null);
  const [customIcon, setCustomIcon] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.categories().then(cats => {
      setAll(cats);
      const c = cats.find(x => String(x.id) === String(id));
      if (c) { setName(c.name); setIcon(c.icon || '🏷️'); setColor(c.color || CATEGORY_COLORS[0]); }
      setMoveTo(cats.find(x => x.is_fallback)?.id ?? null);
    }).catch(e => setError(e.message));
  }, [id]);

  if (error) return <ErrorState message={error} />;
  if (!all) return <Loading />;
  const current = all.find(x => String(x.id) === String(id));
  if (!isNew && !current) return <ErrorState message="Category not found" />;

  async function save() {
    if (!name.trim()) return notify('Give it a name');
    setSaving(true);
    try {
      if (isNew) await api.addCategory({ name: name.trim(), icon, color });
      else await api.updateCategory(current.id, { name: name.trim(), icon, color });
      router.back();
    } catch (e) {
      notify("Couldn't save", e.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    const target = all.find(x => x.id === moveTo);
    const ok = await confirm(`Delete ${current.name}?`, `Its transactions will move to ${target?.name}.`, { okText: 'Delete', destructive: true });
    if (!ok) return;
    try {
      await api.deleteCategory(current.id, moveTo);
      router.back();
    } catch (e) {
      notify("Couldn't delete", e.message);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">
      <Stack.Screen options={{ title: isNew ? 'New category' : current.name }} />
      <View style={styles.preview}>
        <CategoryBubble icon={icon} color={color} size={64} />
        <Text style={styles.previewName}>{name || 'Category name'}</Text>
      </View>

      <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. Health" autoFocus={isNew} maxLength={30} />

      <Text style={styles.label}>Name ideas</Text>
      <View style={styles.ideas}>
        {NAME_IDEAS
          .filter(([n]) => !all.some(c => c.name.toLowerCase() === n.toLowerCase() && String(c.id) !== String(id)))
          .map(([n, e]) => (
            <Chip key={n} label={n} icon={e} color={color} selected={name === n} onPress={() => { setName(n); setIcon(e); setCustomIcon(''); }} />
          ))}
      </View>

      <SectionTitle>Emoji</SectionTitle>
      <View style={styles.customRow}>
        <Text style={styles.muted}>Type any emoji:</Text>
        <TextInput
          value={customIcon}
          onChangeText={t => { const e = firstEmoji(t); setCustomIcon(e); if (e) setIcon(e); }}
          placeholder="🙂"
          placeholderTextColor={colors.faint}
          keyboardAppearance={colors.scheme}
          style={[styles.customInput, customIcon && icon === customIcon && { borderColor: color }]}
          accessibilityLabel="Type your own emoji"
          autoCorrect={false}
        />
      </View>
      <View style={styles.grid}>
        {ICONS.map(i => (
          <Pressable key={i} onPress={() => { setIcon(i); setCustomIcon(''); }} style={[styles.iconBox, icon === i && { borderColor: color, backgroundColor: color + '22' }]} accessibilityLabel={`Emoji ${i}`}>
            <Text style={{ fontSize: 22 }}>{i}</Text>
          </Pressable>
        ))}
      </View>

      <SectionTitle>Colour</SectionTitle>
      <View style={styles.grid}>
        {CATEGORY_COLORS.map(c => (
          <Pressable key={c} onPress={() => setColor(c)} style={[styles.swatch, { backgroundColor: c }, color === c && styles.swatchOn]} accessibilityLabel={`Colour ${c}`} />
        ))}
      </View>

      <Button title={isNew ? 'Add category' : 'Save'} onPress={save} loading={saving} style={{ marginTop: space.lg }} />

      {!isNew && !current.is_fallback ? (
        <View style={{ marginTop: space.xl }}>
          <SectionTitle>Delete</SectionTitle>
          <Text style={styles.muted}>Move its transactions to:</Text>
          <View style={[styles.grid, { marginTop: space.sm }]}>
            {ordered(all).filter(x => x.id !== current.id).map(x => (
              <Chip key={x.id} label={x.name} icon={x.icon} color={x.color} selected={moveTo === x.id} onPress={() => setMoveTo(x.id)} />
            ))}
          </View>
          <Button title={`Delete ${current.name}`} kind="danger" icon="trash-outline" onPress={remove} />
        </View>
      ) : null}
      {!isNew && current.is_fallback ? (
        <Text style={[styles.muted, { marginTop: space.lg }]}>
          This is the catch-all category for anything that doesn't fit elsewhere, so it can be renamed but not deleted.
        </Text>
      ) : null}
    </ScrollView>
  );
}

const makeStyles = colors => StyleSheet.create({
  page: { padding: space.lg, paddingBottom: 48 },
  preview: { alignItems: 'center', marginBottom: space.xl },
  previewName: { fontSize: 20, fontWeight: '700', color: colors.text, marginTop: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.sm },
  iconBox: { width: 46, height: 46, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent', backgroundColor: colors.card },
  swatch: { width: 38, height: 38, borderRadius: 19 },
  swatchOn: { borderWidth: 3, borderColor: colors.text },
  muted: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  label: { fontSize: 14, fontWeight: '600', color: colors.text, marginTop: -space.sm, marginBottom: space.sm },
  ideas: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: space.sm },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md },
  customInput: {
    width: 64, height: 46, borderRadius: 12, borderWidth: 2, borderColor: colors.border, backgroundColor: colors.card,
    fontSize: 24, textAlign: 'center', color: colors.text, outlineStyle: 'none',
  },
});
