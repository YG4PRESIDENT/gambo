import { Pressable, StyleSheet, Text } from 'react-native';

export function ActionButton({ title, onPress, disabled = false, secondary = false }: {
  title: string; onPress(): void; disabled?: boolean; secondary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled }}
    disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.button, secondary && styles.secondary,
      disabled && styles.disabled, pressed && !disabled && styles.pressed]}>
    <Text style={[styles.text, secondary && styles.secondaryText, disabled && styles.disabledText]}>{title}</Text>
  </Pressable>;
}
const styles = StyleSheet.create({
  button: { minHeight: 48, paddingVertical: 13, paddingHorizontal: 18, borderRadius: 12, backgroundColor: '#163c2e', alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: '#edf2ec', borderWidth: 1, borderColor: '#d8e1d6' },
  disabled: { backgroundColor: '#e8ece6', borderColor: '#e0e5dd' }, pressed: { opacity: 0.8 },
  text: { color: '#fff', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  secondaryText: { color: '#163c2e' }, disabledText: { color: '#71796e' },
});
