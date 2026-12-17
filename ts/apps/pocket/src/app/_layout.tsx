import { Stack, type ErrorBoundaryProps } from 'expo-router';
import { flasherText } from '@nhgw/host';
import { nativeChromeColor } from '@nhgw/ui-tokens';

import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { onboardingDone, subscribeOnboarding } from '../host/firstRun';
import { AppProviders } from '../ui/AppProviders';
import { OnboardingScreen } from '../ui/screens/OnboardingScreen';
import { useI18n } from '../ui/i18n';
import { useTheme } from '../ui/theme';

export const unstable_settings = {
  anchor: '(tabs)',
};

function RootStack() {
  const theme = useTheme();
  const { t, locale } = useI18n();
  return (
    <Stack
      screenOptions={{
        freezeOnBlur: true,
        headerStyle: { backgroundColor: nativeChromeColor(theme.colors) },
        headerTintColor: theme.colors.accent,
        headerTitleStyle: { color: theme.colors.text },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: theme.colors.bg },
        animation: theme.reduceMotion ? 'none' : 'default',
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false, title: t('appShortName') }} />
      <Stack.Screen name="device/[uid]" options={{ title: t('deviceTitle') }} />
      <Stack.Screen name="live/[uid]" options={{ title: t('liveTitle') }} />
      <Stack.Screen name="pins/[uid]" options={{ title: t('ioTitle') }} />
      <Stack.Screen name="magcal/[uid]" options={{ title: t('magCalTitle') }} />
      <Stack.Screen name="recording/[...id]" options={{ title: t('recordingTitle') }} />
      <Stack.Screen name="analysis/[...id]" options={{ title: t('analysisTitle') }} />
      <Stack.Screen name="flash" options={{ title: flasherText(locale, 'title') }} />
    </Stack>
  );
}

/** The app, with the first-run guide over it until finished or skipped. */
function Root() {
  const [guide, setGuide] = useState(false);
  useEffect(() => {
    void onboardingDone().then((done) => setGuide(!done));
    return subscribeOnboarding((done) => setGuide(!done));
  }, []);
  return (
    <View style={{ flex: 1 }}>
      <RootStack />
      {guide ? <OnboardingScreen onDone={() => setGuide(false)} /> : null}
    </View>
  );
}

/**
 * A render error anywhere below (expo-router's per-route boundary): a
 * message and Retry instead of the app closing.
 */
export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <AppProviders>
      <RootError retry={retry} />
    </AppProviders>
  );
}

function RootError({ retry }: { retry: () => Promise<void> }) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, backgroundColor: theme.colors.bg }}>
      <Text style={{ color: theme.colors.text, fontSize: 17, textAlign: 'center' }}>{t('appError')}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => void retry()}
        style={({ pressed }) => ({ paddingHorizontal: 20, paddingVertical: 10, borderRadius: theme.radius.md, backgroundColor: theme.colors.accent, opacity: pressed ? 0.7 : 1 })}
      >
        <Text style={{ color: theme.colors.onAccent, fontSize: 16, fontWeight: '600' }}>{t('retry')}</Text>
      </Pressable>
    </View>
  );
}

export default function RootLayout() {
  return (
    <AppProviders>
      <Root />
    </AppProviders>
  );
}
