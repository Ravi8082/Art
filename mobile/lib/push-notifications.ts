import Constants from 'expo-constants';
import { isRunningInExpoGo } from 'expo';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { api } from '@/lib/api';
import { isAndroidExpoGo } from '@/lib/push-runtime';
export { notificationRoute } from '@/lib/push-notification-route';

const installationIdKey = 'haat-of-art.installation-id';
const pushEnabledKey = 'haat-of-art.push-enabled';
const backgroundTaskName = 'haat-of-art-push-background';

if (!TaskManager.isTaskDefined(backgroundTaskName)) {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(backgroundTaskName, async ({ error, data }) => {
    if (error) {
      console.error('[mobile] Background notification task failed', error.message);
      return Notifications.BackgroundNotificationTaskResult.Failed;
    }
    return data
      ? Notifications.BackgroundNotificationTaskResult.NewData
      : Notifications.BackgroundNotificationTaskResult.NoData;
  });
}

async function installationId() {
  let value = await SecureStore.getItemAsync(installationIdKey);
  if (!value) {
    const Crypto = await import('expo-crypto');
    value = Crypto.randomUUID();
    await SecureStore.setItemAsync(installationIdKey, value);
  }
  return value;
}

export async function getPushInstallationId() {
  return installationId();
}

function expoProjectId() {
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== 'string' || !projectId.trim()) {
    throw new Error('Expo project ID is missing. Set EXPO_PUBLIC_EAS_PROJECT_ID before building the app.');
  }
  return projectId;
}

export async function registerPushDevice(userId: string, requestPermission: boolean) {
  if (Platform.OS === 'web') throw new Error('Push notifications are available in the Android and iOS app.');
  if (isAndroidExpoGo(Platform.OS, isRunningInExpoGo())) {
    throw new Error('Remote push notifications require an Android development build. Expo Go supports local reminders only.');
  }
  if (!requestPermission && (await SecureStore.getItemAsync(pushEnabledKey)) !== 'true') return false;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'General',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#C77A5A',
    });
  }

  let permissions = await Notifications.getPermissionsAsync();
  if (!permissions.granted && requestPermission) {
    expoProjectId();
    permissions = await Notifications.requestPermissionsAsync();
  }
  if (!permissions.granted) {
    if (requestPermission) throw new Error('Notification permission was not granted.');
    if ((await SecureStore.getItemAsync(pushEnabledKey)) === 'true') await unregisterPushDevice();
    return false;
  }

  const projectId = expoProjectId();
  const token = await Notifications.getExpoPushTokenAsync({ projectId });
  await api.post('/notifications/devices', {
    installationId: await installationId(),
    expoPushToken: token.data,
    platform: Platform.OS,
  });
  if (!(await TaskManager.isTaskRegisteredAsync(backgroundTaskName))) {
    await Notifications.registerTaskAsync(backgroundTaskName);
  }
  await SecureStore.setItemAsync(pushEnabledKey, 'true');
  return true;
}

export async function unregisterPushDevice() {
  if (Platform.OS === 'web') return;
  const id = await SecureStore.getItemAsync(installationIdKey);
  if (id) await api.delete(`/notifications/devices/${encodeURIComponent(id)}`);
  await SecureStore.setItemAsync(pushEnabledKey, 'false');
}

export async function markPushDeviceUnregisteredLocally() {
  await SecureStore.setItemAsync(pushEnabledKey, 'false');
}
