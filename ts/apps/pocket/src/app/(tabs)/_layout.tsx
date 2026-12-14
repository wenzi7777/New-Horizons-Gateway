import { usePathname } from 'expo-router';
import { BottomTabBar, Tabs } from 'expo-router/js-tabs';
import { Film, Settings, Smartphone } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { nativeChromeColor } from '@nhgw/ui-tokens';

import { WiredDock, WiredQuickCard } from '../../ui/components/WiredDock';
import { useI18n } from '../../ui/i18n';
import { useTheme } from '../../ui/theme';

export default function TabLayout() {
  const theme = useTheme();
  const { t } = useI18n();
  // The tab bar's height: the idle wired marker floats just above it.
  const [barHeight, setBarHeight] = useState(0);
  // The wired quick card belongs to the Devices tab only.
  const onDevices = usePathname() === '/';
  return (
    <View style={{ flex: 1 }}>
      <Tabs
        // The wired (USB) device docks right above the tab bar, on every tab.
        tabBar={(props) => (
          <View onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}>
            <WiredDock />
            <BottomTabBar {...props} />
          </View>
        )}
        screenOptions={{
          freezeOnBlur: true,
          headerShown: false,
          tabBarActiveTintColor: theme.colors.accent,
          tabBarInactiveTintColor: theme.colors.textDim,
          tabBarStyle: {
            backgroundColor: nativeChromeColor(theme.colors),
            borderTopColor: theme.colors.line,
            borderTopWidth: StyleSheet.hairlineWidth,
          },
          tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
          sceneStyle: { backgroundColor: theme.colors.bg },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: t('tabDevices'),
            tabBarIcon: ({ color, size }) => <Smartphone color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="recordings"
          options={{
            title: t('tabRecordings'),
            tabBarIcon: ({ color, size }) => <Film color={color} size={size} />,
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: t('tabSettings'),
            tabBarIcon: ({ color, size }) => <Settings color={color} size={size} />,
          }}
        />
      </Tabs>
      {barHeight > 0 && onDevices ? <WiredQuickCard bottom={barHeight + 10} /> : null}
    </View>
  );
}
