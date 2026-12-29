// Upload a file from your bank. You see everything in it before anything is saved.
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api } from '../lib/api';
import { useLoad } from '../lib/useLoad';
import { pickStatement } from '../lib/pickFile';
import { space, useColors, useStyles } from '../lib/theme';
import { EXCLUDED_REASONS, dayLabel, money, shortDate } from '../lib/format';
import { confirm, notify } from '../lib/confirm';
import { Button, Card, CategoryBubble, SectionTitle } from '../components/ui';

const PAGE = 60; // long statements show in pieces so scrolling stays smooth

export default function ImportStatement() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const router = useRouter();
  const [file, setFile] = useState(null);
  const [flip, setFlip] = useState(false);
  const [preview, setPreview] = useState(null);
  const [changed, setChanged] = useState({}); // rows you ticked or unticked yourself
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState(null);
  const [done, setDone] = useState(null);
  const history = useLoad(() => api.imports(), []);

  // Duplicates start unticked, everything else starts ticked.
  const picked = r => changed[r.index] ?? !r.duplicate;
  const chosen = (preview?.rows || []).filter(picked);
  const counted = chosen.filter(r => !r.excluded_reason);
  const total = counted.reduce((s, r) => s + r.amount, 0);
  const duplicates = (preview?.rows || []).filter(r => r.duplicate).length;

  async function look(f, flipped) {
    const p = await api.previewImport({ ...f, flip: flipped });
    setFile(f); setFlip(flipped); setPreview(p); setChanged({}); setShown(PAGE);
  }

  async function choose() {
    setBusy('pick');
    try {
      const f = await pickStatement();
      if (!f) return;
      setDone(null);
      await look(f, false);
    } catch (e) {
      notify("Couldn't read that file", e.message);
    } finally {
      setBusy(null);
    }
  }

  async function swap() {
    setBusy('flip');
    try { await look(file, !flip); } catch (e) { notify('Something went wrong', e.message); } finally { setBusy(null); }
  }

  async function save() {
    setBusy('save');
    try {
      const r = await api.importFile({
        ...file, flip,
        skip: preview.rows.filter(x => !picked(x)).map(x => x.index),
        include: preview.rows.filter(x => x.duplicate && picked(x)).map(x => x.index),
      });
      setDone(r.added); setPreview(null); setFile(null);
      history.reload();
    } catch (e) {
      notify("Couldn't add these", e.message);
    } finally {
      setBusy(null);
    }
  }

  async function undo(i) {
    if (!(await confirm('Undo this upload?', `This removes the ${i.count} transactions added from ${i.filename}, including any changes you made to them.`, { okText: 'Undo', destructive: true }))) return;
    try { await api.undoImport(i.id); setDone(null); history.reload(); } catch (e) { notify("Couldn't undo", e.message); }
  }

  if (preview) {
    return (
      <View style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.page}>
          <Card>
            <Text style={styles.kicker} numberOfLines={1}>{file.filename}</Text>
            <Text style={styles.total}>{money(total, counted[0]?.currency)}</Text>
            <Text style={styles.muted}>
              of spending in {counted.length} {counted.length === 1 ? 'transaction' : 'transactions'}
              {duplicates ? ` · ${duplicates} already in the app` : ''}
            </Text>
          </Card>
          {preview.warnings.map(w => (
            <Card key={w} style={styles.warning}><Text style={styles.warningText}>{w}</Text></Card>
          ))}
          <Text style={styles.hint}>
            Check that purchases show as plain amounts and money coming in shows with a green +. If it's backwards, swap them.
          </Text>
          <Button title="Swap money in and out" icon="swap-vertical" kind="secondary" onPress={swap} loading={busy === 'flip'} style={{ marginBottom: space.lg }} />

          <Card style={{ paddingVertical: 0, paddingHorizontal: 0, overflow: 'hidden' }}>
            {preview.rows.slice(0, shown).map((r, i) => {
              const on = picked(r);
              return (
                <Pressable
                  key={r.index}
                  onPress={() => setChanged(c => ({ ...c, [r.index]: !on }))}
                  style={({ pressed }) => [styles.row, i > 0 && styles.border, pressed && { backgroundColor: colors.pressed }]}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${r.label}, ${money(r.amount, r.currency)}`}
                >
                  <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.primary : colors.faint} />
                  <View style={[{ marginLeft: space.md }, !on && { opacity: 0.4 }]}>
                    <CategoryBubble icon={r.category?.icon} color={r.category?.color} size={34} />
                  </View>
                  <View style={[styles.middle, !on && { opacity: 0.5 }]}>
                    <Text style={styles.label} numberOfLines={1}>{r.label}</Text>
                    <Text style={styles.sub} numberOfLines={2}>
                      {dayLabel(r.date)} · {r.duplicate || (r.excluded_reason ? `Not counted: ${lower(EXCLUDED_REASONS[r.excluded_reason])}` : r.category?.name)}
                    </Text>
                  </View>
                  <Text style={[styles.amount, r.amount < 0 && { color: colors.green }, (!on || r.excluded_reason) && { color: colors.faint }]}>
                    {money(r.amount, r.currency)}
                  </Text>
                </Pressable>
              );
            })}
          </Card>
          {preview.rows.length > shown ? (
            <Button title={`Show more (${preview.rows.length - shown} left)`} kind="ghost" onPress={() => setShown(s => s + PAGE)} />
          ) : null}
        </ScrollView>
        <View style={styles.footer}>
          <Button title="Cancel" kind="secondary" onPress={() => { setPreview(null); setFile(null); }} style={{ flex: 1 }} />
          <Button title={chosen.length ? `Add ${chosen.length}` : 'Nothing new'} icon="checkmark" onPress={save} disabled={!chosen.length} loading={busy === 'save'} style={{ flex: 2 }} />
        </View>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      {done !== null ? (
        <Card style={styles.saved}>
          <Text style={styles.savedText}>Added {done} {done === 1 ? 'transaction' : 'transactions'}.</Text>
          <View style={styles.buttons}>
            <Button title="See them" onPress={() => router.navigate('/transactions')} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : null}

      <Card>
        <Text style={styles.title}>Works with almost any bank</Text>
        <Step n={1} styles={styles}>Sign in on your bank's website, on a computer or in Safari.</Step>
        <Step n={2} styles={styles}>Open the account and look for Download or Export.</Step>
        <Step n={3} styles={styles}>Pick CSV, OFX or QFX (sometimes called “spreadsheet”, “Quicken” or “Money”). PDF doesn't work yet.</Step>
        <Step n={4} styles={styles}>Come back here and choose the file.</Step>
        <Button title="Choose a file" icon="document-text-outline" onPress={choose} loading={busy === 'pick'} style={{ marginTop: space.md }} />
      </Card>
      <Text style={styles.hint}>
        You'll see everything before it's saved. Uploading dates you've already added is fine: repeats are left out.
      </Text>

      {history.data?.length ? (
        <>
          <SectionTitle>Uploaded before</SectionTitle>
          <Card style={{ paddingVertical: space.xs }}>
            {history.data.map((i, n) => (
              <View key={i.id} style={[styles.pastRow, n > 0 && styles.border]}>
                <View style={{ flex: 1, marginRight: space.md }}>
                  <Text style={styles.label} numberOfLines={1}>{i.filename}</Text>
                  <Text style={styles.sub}>{shortDate(i.first_date)} to {shortDate(i.last_date)} · {i.count} transactions</Text>
                </View>
                <Pressable onPress={() => undo(i)} hitSlop={10} accessibilityLabel={`Undo ${i.filename}`}>
                  <Text style={styles.undo}>Undo</Text>
                </Pressable>
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </ScrollView>
  );
}

const lower = s => (s ? s[0].toLowerCase() + s.slice(1) : 'transfer');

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
  title: { fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: space.sm },
  kicker: { fontSize: 14, color: colors.muted, fontWeight: '500' },
  total: { fontSize: 32, fontWeight: '800', color: colors.text, marginVertical: 2, fontVariant: ['tabular-nums'] },
  muted: { fontSize: 14, color: colors.muted },
  hint: { fontSize: 13, color: colors.muted, lineHeight: 18, marginBottom: space.md, marginHorizontal: space.xs },
  step: { flexDirection: 'row', marginTop: space.sm },
  stepNumber: { width: 22, fontSize: 15, fontWeight: '700', color: colors.primary },
  stepText: { flex: 1, fontSize: 15, color: colors.text, lineHeight: 21 },
  warning: { backgroundColor: colors.amberSoft, borderColor: colors.amberBorder },
  warningText: { color: colors.amberText, fontSize: 14, lineHeight: 19 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: space.md },
  border: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  middle: { flex: 1, marginHorizontal: space.md },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  sub: { fontSize: 13, color: colors.muted, marginTop: 1 },
  amount: { fontSize: 15, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  footer: { flexDirection: 'row', gap: space.sm, padding: space.lg, paddingBottom: 30, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.bg },
  saved: { backgroundColor: colors.greenSoft, borderColor: colors.greenBorder },
  savedText: { color: colors.greenText, fontSize: 16, fontWeight: '600' },
  buttons: { flexDirection: 'row', marginTop: space.md },
  pastRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md },
  undo: { color: colors.red, fontWeight: '600', fontSize: 15 },
});
