// Grid of category chips to pick from.
import { View } from 'react-native';
import { Chip } from './ui';
import { ordered } from '../lib/theme';

export default function CategoryPicker({ categories, value, onChange, allowAuto = false }) {
  
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {allowAuto ? (
        <Chip label="Auto" icon="✨" selected={value == null} onPress={() => onChange(null)} />
      ) : null}
      {ordered(categories).map(c => (
        <Chip
          key={c.id}
          label={c.name}
          icon={c.icon}
          color={c.color}
          selected={value === c.id}
          onPress={() => onChange(c.id)}
        />
      ))}
    </View>
  );
}
