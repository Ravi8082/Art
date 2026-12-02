export function validateRedisUrl(value: string, production = process.env.NODE_ENV === 'production') {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('REDIS_URL must be a valid Redis URL')
  }
  if (!['redis:', 'rediss:'].includes(url.protocol)) {
    throw new Error('REDIS_URL must use the redis:// or rediss:// protocol')
  }
  if (!production) return

  const loopbackHosts = ['localhost', '127.0.0.1', '[::1]']
  if (url.protocol !== 'rediss:' && !(url.protocol === 'redis:' && loopbackHosts.includes(url.hostname.toLowerCase()))) {
    throw new Error('Production REDIS_URL must use TLS unless Redis is bound to loopback')
  }
  if (!url.password) throw new Error('Production REDIS_URL must include Redis authentication')
}
