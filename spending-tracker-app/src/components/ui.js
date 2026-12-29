// Reusable building blocks for every screen.
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { radius, space, tint, useColors, useStyles } from '../lib/theme';
import { monthLabel, shiftMonth, currentMonth } from '../lib/format';

export function Card({ children, style, onPress }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [styles.card, pressed && styles.pressed, style]}>
        {children}
      </Pressable>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionTitle({ children, right }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle}>{children}</Text>
      {right}
    </View>
  );
}

export function Button({ title, onPress, kind = 'primary', icon, disabled, loading, style }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const look = {
    primary: { bg: colors.primary, fg: colors.onPrimary },
    secondary: { bg: colors.primarySoft, fg: colors.primary },
    danger: { bg: colors.redSoft, fg: colors.red },
    ghost: { bg: 'transparent', fg: colors.primary },
  }[kind];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button, { backgroundColor: look.bg }, (disabled || loading) && { opacity: 0.5 }, pressed && styles.pressed, style,
      ]}
      accessibilityRole="button"
    >
      {loading ? <ActivityIndicator color={look.fg} /> : (
        <>
          {icon ? <Ionicons name={icon} size={18} color={look.fg} style={{ marginRight: 6 }} /> : null}
          <Text style={[styles.buttonText, { color: look.fg }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

export function Chip({ label, icon, selected, onPress, color }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const c = color || colors.primary;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected ? { backgroundColor: tint(c, colors), borderColor: c } : null,
        pressed && styles.pressed,
      ]}
    >
      {icon ? <Text style={styles.chipIcon}>{icon}</Text> : null}
      <Text style={[styles.chipText, selected && { color: colors.text, fontWeight: '600' }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

export function ChipRow({ children }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
      {children}
    </ScrollView>
  );
}

export function CategoryBubble({ icon, color, size = 40 }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  return (
    <View style={[styles.bubble, { width: size, height: size, borderRadius: size / 2, backgroundColor: tint(color, colors) }]}>
      <Text style={{ fontSize: size * 0.48 }}>{icon || '🏷️'}</Text>
    </View>
  );
}

export function MonthSwitcher({ month, onChange }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  const isCurrent = month >= currentMonth();
  return (
    <View style={styles.monthRow}>
      <Pressable onPress={() => onChange(shiftMonth(month, -1))} hitSlop={12} style={styles.monthArrow} accessibilityLabel="Previous month">
        <Ionicons name="chevron-back" size={22} color={colors.text} />
      </Pressable>
      <Text style={styles.monthText}>{monthLabel(month)}</Text>
      <Pressable
        onPress={() => !isCurrent && onChange(shiftMonth(month, 1))}
        hitSlop={12}
        style={[styles.monthArrow, isCurrent && { opacity: 0.25 }]}
        accessibilityLabel="Next month"
      >
        <Ionicons name="chevron-forward" size={22} color={colors.text} />
      </Pressable>
    </View>
  );
}

export function Field({ label, hint, style, ...inputProps }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  return (
    <View style={{ marginBottom: space.lg }}>
      {label ? <Text style={styles.fieldLabel}>{label}</Text> : null}
      <TextInput placeholderTextColor={colors.faint} keyboardAppearance={colors.scheme} style={[styles.input, style]} {...inputProps} />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Loading() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  return <View style={styles.center}><ActivityIndicator size="large" color={colors.primary} /></View>;
}

export function ErrorState({ message, onRetry }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  return (
    <View style={styles.center}>
      <Ionicons name="cloud-offline-outline" size={40} color={colors.faint} />
      <Text style={styles.errorText}>{message}</Text>
      {onRetry ? <Button title="Try again" kind="secondary" onPress={onRetry} style={{ marginTop: space.md }} /> : null}
    </View>
  );
}

export function Empty({ icon = 'receipt-outline', title, message, children }) {
  const colors = useColors(); const styles = useStyles(makeStyles);
  return (
    <View style={[styles.center, { paddingVertical: 48 }]}>
      <Ionicons name={icon} size={40} color={colors.faint} />
      <Text style={styles.emptyTitle}>{title}</Text>
      {message ? <Text style={styles.emptyText}>{message}</Text> : null}
      {children}
    </View>
  );
}

export function Divider() {
  const colors = useColors(); const styles = useStyles(makeStyles);
  return <View style={styles.divider} />;
}

const makeStyles = colors => StyleSheet.create({
  card: {
    backgroundColor: colors.card, borderRadius: radius.lg, padding: space.lg, marginBottom: space.md,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
  },
  pressed: { opacity: 0.7 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.md, marginBottom: space.sm },
  sectionTitle: { fontSize: 13, fontWeight: '600', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.6 },
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderRadius: radius.md,
    paddingVertical: 13, paddingHorizontal: space.lg, minHeight: 48,
  },
  buttonText: { fontSize: 16, fontWeight: '600' },
  chip: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, marginRight: space.sm, marginBottom: space.sm,
  },
  chipIcon: { fontSize: 15, marginRight: 5 },
  chipText: { fontSize: 14, color: colors.muted, maxWidth: 160 },
  chipRow: { paddingVertical: space.xs, paddingRight: space.lg },
  bubble: { alignItems: 'center', justifyContent: 'center' },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm },
  monthArrow: { padding: space.sm },
  monthText: { fontSize: 17, fontWeight: '600', color: colors.text },
  fieldLabel: { fontSize: 14, fontWeight: '600', color: colors.text, marginBottom: 6 },
  input: {
    backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: space.md, paddingVertical: 12, fontSize: 16, color: colors.text,
  },
  hint: { fontSize: 13, color: colors.muted, marginTop: 6 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  errorText: { color: colors.muted, textAlign: 'center', marginTop: space.md, fontSize: 15, lineHeight: 21 },
  emptyTitle: { fontSize: 17, fontWeight: '600', color: colors.text, marginTop: space.md },
  emptyText: { color: colors.muted, textAlign: 'center', marginTop: space.xs, fontSize: 15, lineHeight: 21 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: space.sm },
});
