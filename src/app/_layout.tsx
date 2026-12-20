import { type FontFamilyDefinition, useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, router, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback } from 'react';
import { useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppServicesProvider } from '@/bootstrap/app-services-provider';
import { DatabaseGate } from '@/core/db/database-gate';
import { SyncBadgeButton } from '@/features/sync-inspector/ui/sync-badge-button';
import { FONT_FAMILY, palettes } from '@/shared/theme';
import { Button, FatalErrorScreen } from '@/shared/ui';

const MULISH: FontFamilyDefinition[] = [
  {
    fontFamily: FONT_FAMILY,
    fontDefinitions: [
      { path: require('@expo-google-fonts/mulish/400Regular/Mulish_400Regular.ttf'), weight: 400, style: 'normal' },
      { path: require('@expo-google-fonts/mulish/600SemiBold/Mulish_600SemiBold.ttf'), weight: 600, style: 'normal' },
      { path: require('@expo-google-fonts/mulish/700Bold/Mulish_700Bold.ttf'), weight: 700, style: 'normal' },
      { path: require('@expo-google-fonts/mulish/800ExtraBold/Mulish_800ExtraBold.ttf'), weight: 800, style: 'normal' },
    ],
  },
];

// Keep the native splash visible until fonts are loaded and local migrations have run.
SplashScreen.preventAutoHideAsync();

/** A deep link opened from a cold start (e.g. `/join`) still has the trip list underneath it. */
export const unstable_settings = { anchor: 'index' };

const closeButton = () => <Button title="Cancel" variant="ghost" size="small" onPress={() => router.back()} />;

export default function RootLayout() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const colors = palettes[scheme];
  const navigationTheme = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const hideSplash = useCallback(() => {
    SplashScreen.hideAsync();
  }, []);
  // A font that fails to load falls back to the system font: never block the app on it.
  const [fontsLoaded, fontError] = useFonts(MULISH);
  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <ThemeProvider
        value={{
          ...navigationTheme,
          colors: {
            ...navigationTheme.colors,
            primary: colors.accent,
            background: colors.background,
            card: colors.background,
            text: colors.textPrimary,
            border: colors.border,
          },
        }}
      >
        <StatusBar style="auto" />
        <DatabaseGate
          onSettled={hideSplash}
          renderError={(error) => <FatalErrorScreen title="Database upgrade failed" message={error.message} />}
        >
          <AppServicesProvider>
            <Stack
              screenOptions={{
                headerBackButtonDisplayMode: 'minimal',
                headerShadowVisible: false,
                headerStyle: { backgroundColor: colors.background },
                headerTintColor: colors.textPrimary,
                headerTitleStyle: { fontFamily: FONT_FAMILY, fontWeight: '800' },
                headerLargeTitleStyle: { fontFamily: FONT_FAMILY, fontWeight: '800' },
                headerRight: () => <SyncBadgeButton />,
                contentStyle: { backgroundColor: colors.background },
              }}
            >
              <Stack.Screen name="index" options={{ title: 'Trips', headerLargeTitleEnabled: true }} />
              <Stack.Screen name="trips/[tripId]/index" options={{ title: '', headerTitle: () => null }} />
              <Stack.Screen
                name="trips/new"
                options={{ title: 'New trip', presentation: 'modal', headerLeft: closeButton, headerRight: () => null }}
              />
              <Stack.Screen
                name="trips/[tripId]/expenses/new"
                options={{ title: 'Add expense', presentation: 'modal', headerLeft: closeButton }}
              />
              <Stack.Screen
                name="trips/[tripId]/expenses/[expenseId]"
                options={{ title: 'Edit expense', presentation: 'modal', headerLeft: closeButton }}
              />
              <Stack.Screen
                name="trips/[tripId]/settle"
                options={{ title: 'Record a payment', presentation: 'modal', headerLeft: closeButton }}
              />
              <Stack.Screen name="join" options={{ title: 'Join trip', headerRight: () => null }} />
              <Stack.Screen
                name="sync-inspector"
                options={{
                  presentation: 'formSheet',
                  sheetAllowedDetents: [0.75, 1],
                  sheetGrabberVisible: true,
                  headerShown: false,
                }}
              />
            </Stack>
          </AppServicesProvider>
        </DatabaseGate>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
