export function isAndroidExpoGo(platform: string, appOwnership: string | null | undefined) {
  return platform === 'android' && appOwnership === 'expo';
}
