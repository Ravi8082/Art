export function isAndroidExpoGo(platform: string, runningInExpoGo: boolean) {
  return platform === 'android' && runningInExpoGo;
}
