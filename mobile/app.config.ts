import type { ExpoConfig, ConfigContext } from 'expo/config';
import { withGradleProperties } from 'expo/config-plugins';
import appJson from './app.json';

export default ({ config }: ConfigContext): ExpoConfig => {
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();
  const iosBundleIdentifier = process.env.EXPO_IOS_BUNDLE_IDENTIFIER?.trim();
  const baseConfig = appJson.expo as ExpoConfig;
  const apiUrl = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  const databaseLogoUrl = apiUrl
    ? `${apiUrl}/homepage/media/logo?v=${Date.now()}`
    : undefined;
  const expoConfig: ExpoConfig = {
    ...baseConfig,
    ...config,
    platforms: ['android', 'ios', 'web'],
    ...(databaseLogoUrl ? { icon: databaseLogoUrl } : {}),
    ios: {
      ...baseConfig.ios,
      ...config.ios,
      ...(iosBundleIdentifier ? { bundleIdentifier: iosBundleIdentifier } : {}),
    },
    android: {
      ...baseConfig.android,
      ...config.android,
      adaptiveIcon: {
        ...baseConfig.android?.adaptiveIcon,
        ...config.android?.adaptiveIcon,
        ...(databaseLogoUrl ? { foregroundImage: databaseLogoUrl } : {}),
      },
    },
    plugins: expoConfigPlugins(config.plugins ?? baseConfig.plugins, databaseLogoUrl),
    extra: {
      ...baseConfig.extra,
      ...config.extra,
      eas: {
        ...baseConfig.extra?.eas,
        ...config.extra?.eas,
        ...(projectId ? { projectId } : {}),
      },
    },
  };

  return withGradleProperties(expoConfig, (gradleConfig) => {
    const managedProperties = new Set([
      'expo.android.cmakeObjectPathMax',
      'android.cmakeVersion',
    ]);

    gradleConfig.modResults = gradleConfig.modResults.filter(
      (property) =>
        property.type !== 'property' || !managedProperties.has(property.key),
    );
    gradleConfig.modResults.push(
      {
        type: 'property',
        key: 'expo.android.cmakeObjectPathMax',
        value: '1024',
      },
      {
        type: 'property',
        key: 'android.cmakeVersion',
        value: '3.31.6',
      },
    );
    return gradleConfig;
  });
};

function expoConfigPlugins(plugins: ExpoConfig['plugins'], logoUrl?: string): ExpoConfig['plugins'] {
  if (!logoUrl) return plugins;
  return plugins?.map((plugin) => {
    if (Array.isArray(plugin) && plugin[0] === 'expo-splash-screen') {
      return [plugin[0], { ...plugin[1], image: logoUrl }];
    }
    return plugin;
  });
}
