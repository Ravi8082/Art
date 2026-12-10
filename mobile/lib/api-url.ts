export function defaultApiUrlForPlatform(platform: string) {
  return platform === 'android'
    ? 'http://10.0.2.2:4000/api'
    : 'http://localhost:4000/api';
}
