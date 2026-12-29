// The app's outer frame: the tabs, plus screens that open on top of them.
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ThemeProvider, useColors } from '../lib/theme';
import { ProfileProvider } from '../lib/profile';

export default function RootLayout() {
  return (
    <ThemeProvider>
      <ProfileProvider>
        <AppStack />
      </ProfileProvider>
    </ThemeProvider>
  );
}

function AppStack() {
  const colors = useColors();
  return (
    <>
      <StatusBar style={colors.scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerTintColor: colors.primary,
          headerTitleStyle: { color: colors.text },
          headerStyle: { backgroundColor: colors.bg }, // keeps the header solid on newer iPhones
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="transaction/[id]" options={{ title: 'Transaction', presentation: 'modal' }} />
        <Stack.Screen name="category/[id]" options={{ title: 'Category' }} />
        <Stack.Screen name="compare" options={{ title: 'Compared with last month' }} />
      </Stack>
    </>
  );
}
