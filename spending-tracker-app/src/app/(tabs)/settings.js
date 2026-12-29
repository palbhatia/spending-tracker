// Settings: your categories, connected bank, and the server connection.
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api, apiBase } from '../../lib/api';
import { useLoad } from '../../lib/useLoad';
import { ACCENTS, THEMES, palettes, ordered, space, useColors, useStyles, useTheme } from '../../lib/theme';
import { notify } from '../../lib/confirm';
import { useProfile } from '../../lib/profile';
import { bankConnectAvailability, connectBank } from '../../lib/plaidLink';
import { Button, Card, CategoryBubble, Chip, SectionTitle } from '../../components/ui';
import DraggableList from '../../components/DraggableList';

export default function Settings() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const router = useRouter();
  const { mode, setMode, accent, setAccent } = useTheme();
  const [busy, setBusy] = useState(null);
  const [dragging, setDragging] = useState(false);
  const { profileId, setProfileId } = useProfile();
  const [nameEdit, setNameEdit] = useState(null); // { mode: 'add' | 'rename', value }
  const { data, error, refreshing, refresh, reload, setData } = useLoad(async () => {
    const [categories, accounts, health, profiles] = await Promise.all([
      api.categories(), api.accounts(), api.health(), api.profiles(),
    ]);
    return { categories, accounts, health, profiles };
  }, [profileId]);
  const realBanks = data?.health?.plaid_env === 'production';
  const currentProfile = data?.profiles?.find(p => p.id === profileId);

  async function saveName() {
    const value = (nameEdit?.value || '').trim();
    if (!value) return setNameEdit(null);
    try {
      if (nameEdit.mode === 'add') {
        const p = await api.addProfile(value);
        setProfileId(p.id); // switch to the new person
      } else {
        await api.renameProfile(profileId, value);
      }
      setNameEdit(null);
      reload();
    } catch (e) {
      notify("Couldn't save", e.message);
    }
  }

  async function connect() {
    const can = bankConnectAvailability();
    if (!can.ok) return notify('Not available here', can.reason);
    setBusy('link');
    try {
      const r = await connectBank();
      if (r) notify('Bank connected', `${r.institution || 'Your bank'} is connected. ${r.sync?.added ?? 0} transactions pulled in.`);
      reload();
    } catch (e) {
      notify("Couldn't connect the bank", e.message);
    } finally {
      setBusy(null);
    }
  }

  async function run(kind) {
    setBusy(kind);
    try {
      if (kind === 'connect') {
        const r = await api.sandboxConnect();
        notify('Test bank connected', `Pulled in ${r.sync?.added ?? 0} transactions from ${r.institution}.`);
      } else {
        const r = await api.sync();
        const added = r.results.reduce((s, x) => s + (x.added || 0), 0);
        const removed = r.results.reduce((s, x) => s + (x.removed || 0), 0);
        notify('Up to date', r.results.length ? `${added} new, ${removed} removed.` : 'No bank connected yet.');
      }
      reload();
    } catch (e) {
      notify('Something went wrong', e.message);
    } finally {
      setBusy(null);
    }
  }

  // Save the new order. Only categories whose position changed are updated.
  async function saveOrder(next) {
    const withOrder = next.map((c, i) => ({ ...c, sort_order: i }));
    setData(d => ({ ...d, categories: withOrder }));
    try {
      await Promise.all(next.map((c, i) => (c.sort_order !== i ? api.updateCategory(c.id, { sort_order: i }) : null)));
    } catch (e) {
      notify("Couldn't save the new order", e.message);
      reload();
    }
  }

  const banks = groupBy(data?.accounts || [], a => a.institution_name || 'Bank');

  return (
    <ScrollView scrollEnabled={!dragging} contentContainerStyle={styles.page} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.muted} />}>
      <SectionTitle>Profile</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {(data?.profiles || []).map(p => (
            <Chip key={p.id} label={p.name} icon="👤" selected={p.id === profileId} onPress={() => { setNameEdit(null); setProfileId(p.id); }} />
          ))}
          <Chip label="Add person" icon="➕" onPress={() => setNameEdit({ mode: 'add', value: '' })} />
        </View>
        {nameEdit ? (
          <View style={styles.nameRow}>
            <TextInput
              value={nameEdit.value}
              onChangeText={v => setNameEdit(n => ({ ...n, value: v }))}
              placeholder={nameEdit.mode === 'add' ? "Their name, e.g. Sam" : 'Your name'}
              placeholderTextColor={colors.faint}
              keyboardAppearance={colors.scheme}
              style={styles.nameInput}
              autoFocus
              maxLength={40}
              onSubmitEditing={saveName}
              returnKeyType="done"
            />
            <Button title="Save" onPress={saveName} style={{ paddingHorizontal: space.lg }} />
            <Button title="Cancel" kind="ghost" onPress={() => setNameEdit(null)} style={{ paddingHorizontal: space.sm }} />
          </View>
        ) : (
          <Pressable onPress={() => setNameEdit({ mode: 'rename', value: currentProfile?.name || '' })} hitSlop={8} style={{ alignSelf: 'flex-start' }}>
            <Text style={styles.linkSmall}>Rename “{currentProfile?.name || 'Me'}”</Text>
          </Pressable>
        )}
        <Text style={styles.hint}>
          Each person has their own banks, categories and totals. Switch here before connecting someone's bank.
        </Text>
      </Card>

      <SectionTitle right={
        <Pressable onPress={() => router.push('/category/new')} hitSlop={10}>
          <Text style={styles.link}>+ Add</Text>
        </Pressable>
      }>Categories</SectionTitle>
      <Card style={{ paddingVertical: space.xs, paddingHorizontal: 0 }}>
        {data ? (
          <DraggableList
            data={ordered(data.categories)}
            keyExtractor={c => String(c.id)}
            rowHeight={ROW}
            onDragChange={setDragging}
            onReorder={saveOrder}
            renderItem={({ item: c, active, isLast, dragHandleProps }) => (
              <View style={[styles.catRow, !isLast && !active && styles.border, active && styles.catRowActive]}>
                <Pressable
                  onPress={() => router.push(`/category/${c.id}`)}
                  style={({ pressed }) => [styles.catTap, pressed && { opacity: 0.6 }]}
                  accessibilityLabel={`Edit ${c.name}`}
                >
                  <CategoryBubble icon={c.icon} color={c.color} size={34} />
                  <Text style={styles.catName} numberOfLines={1}>{c.name}</Text>
                  {c.is_fallback ? <Text style={styles.badge}>catch-all</Text> : null}
                  <Ionicons name="create-outline" size={18} color={colors.faint} />
                </Pressable>
                <View {...dragHandleProps} style={styles.handle} accessibilityLabel={`Drag to move ${c.name}`}>
                  <Ionicons name="reorder-three" size={26} color={active ? colors.primary : colors.faint} />
                </View>
              </View>
            )}
          />
        ) : !error ? <Text style={[styles.muted, { padding: space.lg }]}>Loading…</Text> : null}
      </Card>
      <Text style={styles.listHint}>Drag ≡ to change the order on your dashboard. Tap a category to rename it or change its emoji.</Text>

      <SectionTitle>Add spending from any bank</SectionTitle>
      <Card style={{ paddingVertical: 0, paddingHorizontal: 0, overflow: 'hidden' }}>
        {[
          ['document-text-outline', 'Upload a statement', 'A CSV, OFX or QFX file from your bank', '/import'],
          ['phone-portrait-outline', 'Log purchases by phone', 'Your iPhone adds them as you pay', '/phone-log'],
          ['repeat-outline', 'Repeating bills', 'Rent, phone, car payment and more', '/subscriptions'],
        ].map(([icon, title, sub, to], i) => (
          <Pressable key={to} onPress={() => router.navigate(to)} style={({ pressed }) => [styles.way, i > 0 && styles.wayBorder, pressed && { opacity: 0.6 }]} accessibilityRole="button">
            <Ionicons name={icon} size={22} color={colors.primary} />
            <View style={{ flex: 1, marginHorizontal: space.md }}>
              <Text style={styles.bank}>{title}</Text>
              <Text style={styles.muted}>{sub}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.faint} />
          </Pressable>
        ))}
      </Card>

      <SectionTitle>Bank accounts</SectionTitle>
      <Card>
        {data?.health ? (
          <View style={[styles.modeBadge, { backgroundColor: realBanks ? colors.greenSoft : colors.amberSoft }]}>
            <Text style={[styles.modeText, { color: realBanks ? colors.greenText : colors.amberText }]}>
              {realBanks ? '● Real banks' : '● Test mode: fake bank data'}
            </Text>
          </View>
        ) : null}
        {Object.keys(banks).length === 0 ? (
          <Text style={styles.muted}>No bank connected yet.</Text>
        ) : Object.entries(banks).map(([bank, accts]) => (
          <View key={bank} style={{ marginBottom: space.sm }}>
            <Text style={styles.bank}>{bank}</Text>
            {accts.map(a => (
              <Text key={a.account_id} style={styles.muted}>
                {a.name}{a.mask ? ` ••${a.mask}` : ''} · {a.type === 'depository' ? 'chequing/savings' : a.type}
                {['depository', 'credit'].includes(a.type) ? '' : ' (not counted)'}
              </Text>
            ))}
          </View>
        ))}
        <Button title="Connect a bank" icon="link" onPress={connect} loading={busy === 'link'} style={{ marginTop: space.md }} />
        <View style={styles.buttons}>
          <Button title="Sync now" icon="refresh" kind="secondary" style={{ flex: 1 }} loading={busy === 'sync'} onPress={() => run('sync')} />
          {!realBanks ? (
            <Button title="Test bank" icon="flask-outline" kind="secondary" style={{ flex: 1 }} loading={busy === 'connect'} onPress={() => run('connect')} />
          ) : null}
        </View>
        <Text style={styles.hint}>
          {realBanks
            ? 'If your bank won’t connect (RBC doesn’t right now), use the options above instead.\n\nOnly connect real accounts: your Plaid Trial plan allows 10 bank connections in total, and removing one doesn’t free up a spot.'
            : 'Test mode only shows fake banks. In the bank screen, log in with user_good / pass_good. “Test bank” skips the screen.'}
          {bankConnectAvailability().ok ? '' : `\n\n${bankConnectAvailability().reason}`}
        </Text>
      </Card>

      <SectionTitle>Appearance</SectionTitle>
      <Card>
        <Text style={styles.subhead}>Background</Text>
        <View style={styles.themeGrid}>
          {THEMES.map(t => {
            const p = t.key === 'system' ? null : palettes[t.key];
            const selected = mode === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setMode(t.key)}
                style={[styles.themeTile, selected && { borderColor: colors.primary }]}
                accessibilityLabel={`${t.label} theme`}
                accessibilityState={{ selected }}
              >
                <View style={[styles.themePreview, p ? { backgroundColor: p.bg, borderColor: p.border } : styles.splitPreview]}>
                  {p ? (
                    <View style={[styles.themeCard, { backgroundColor: p.card }]}>
                      <View style={[styles.themeLine, { backgroundColor: p.text, width: '70%' }]} />
                      <View style={[styles.themeLine, { backgroundColor: colors.primary, width: '45%' }]} />
                    </View>
                  ) : (
                    <>
                      <View style={{ flex: 1, backgroundColor: palettes.light.bg }} />
                      <View style={{ flex: 1, backgroundColor: palettes.dark.bg }} />
                    </>
                  )}
                </View>
                <Text style={[styles.themeLabel, selected && { color: colors.primary, fontWeight: '700' }]} numberOfLines={1}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.subhead, { marginTop: space.lg }]}>Accent colour</Text>
        <View style={styles.accentRow}>
          <Pressable onPress={() => setAccent(null)} style={[styles.accentDot, styles.accentDefault, !accent && styles.accentOn]} accessibilityLabel="Default accent colour">
            <Text style={{ fontSize: 11, fontWeight: '700', color: colors.muted }}>Auto</Text>
          </Pressable>
          {ACCENTS.map(a => (
            <Pressable key={a} onPress={() => setAccent(a)} style={[styles.accentDot, { backgroundColor: a }, accent === a && styles.accentOn]} accessibilityLabel={`Accent colour ${a}`} />
          ))}
        </View>
        <Text style={styles.hint}>The accent colour is used for buttons, links and the selected tab. “Match phone” switches between light and dark with your phone.</Text>
      </Card>

      <SectionTitle>Server</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Ionicons
            name={error ? 'close-circle' : 'checkmark-circle'}
            size={20}
            color={error ? colors.red : colors.green}
          />
          <Text style={[styles.bank, { marginLeft: 6 }]}>{error ? 'Not connected' : 'Connected'}</Text>
        </View>
        <Text style={styles.muted} selectable>{apiBase()}</Text>
        {error ? <Text style={[styles.hint, { color: colors.red }]}>{error}</Text> : null}
      </Card>
    </ScrollView>
  );
}

function groupBy(list, keyFn) {
  return list.reduce((acc, x) => { (acc[keyFn(x)] ||= []).push(x); return acc; }, {});
}

const ROW = 58;

const makeStyles = colors => StyleSheet.create({
  page: { padding: space.lg, paddingTop: 0, paddingBottom: 40 },
  link: { color: colors.primary, fontWeight: '600', fontSize: 15 },
  catRow: { flexDirection: 'row', alignItems: 'center', height: ROW, paddingLeft: space.lg, backgroundColor: colors.card },
  catRowActive: {
    borderRadius: 12, borderWidth: 1, borderColor: colors.primary, marginHorizontal: 4,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 },
  },
  catTap: { flex: 1, flexDirection: 'row', alignItems: 'center', height: '100%' },
  catName: { flex: 1, fontSize: 16, color: colors.text, marginLeft: space.md },
  handle: { width: 52, height: '100%', alignItems: 'center', justifyContent: 'center', cursor: 'grab' },
  listHint: { fontSize: 13, color: colors.muted, marginTop: -4, marginBottom: space.sm, marginHorizontal: space.xs, lineHeight: 18 },
  badge: { fontSize: 12, color: colors.muted, marginRight: space.sm },
  way: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.md, paddingHorizontal: space.lg },
  wayBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  border: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  bank: { fontSize: 15, fontWeight: '600', color: colors.text },
  muted: { fontSize: 14, color: colors.muted, marginTop: 2 },
  hint: { fontSize: 13, color: colors.muted, marginTop: space.md, lineHeight: 18 },
  buttons: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm },
  nameInput: {
    flex: 1, backgroundColor: colors.bg, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: space.md, paddingVertical: 11, fontSize: 16, color: colors.text, outlineStyle: 'none',
  },
  linkSmall: { color: colors.primary, fontWeight: '600', fontSize: 14, marginTop: space.xs },
  modeBadge: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, marginBottom: space.md },
  modeText: { fontSize: 13, fontWeight: '700' },
  subhead: { fontSize: 14, fontWeight: '600', color: colors.text, marginBottom: space.sm },
  themeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  themeTile: { width: 98, alignItems: 'center', padding: 6, borderRadius: 14, borderWidth: 2, borderColor: 'transparent' },
  themePreview: { width: 72, height: 52, borderRadius: 10, borderWidth: 1, padding: 6, justifyContent: 'center', overflow: 'hidden' },
  splitPreview: { flexDirection: 'row', padding: 0, borderColor: colors.border },
  themeCard: { borderRadius: 6, padding: 5, gap: 4 },
  themeLine: { height: 4, borderRadius: 2 },
  themeLabel: { fontSize: 12, color: colors.muted, marginTop: 4 },
  accentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  accentDot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  accentDefault: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  accentOn: { borderWidth: 3, borderColor: colors.text },
});
