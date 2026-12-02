import { createClient } from 'redis'
import { validateRedisUrl } from './redis-config.js'

const redisUrl = process.env.REDIS_URL?.trim()
if (process.env.NODE_ENV === 'production' && !redisUrl) {
  throw new Error('REDIS_URL must be configured in production')
}

if (redisUrl) validateRedisUrl(redisUrl)

function boundedInteger(value: string | undefined, fallback: number, label: string) {
  if (value === undefined || value.trim() === '') return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 100 || parsed > 60_000) {
    throw new Error(`${label} must be an integer between 100 and 60000`)
  }
  return parsed
}

export const redisClient = redisUrl
  ? createClient({
      url: redisUrl,
      socket: {
        connectTimeout: boundedInteger(process.env.REDIS_CONNECT_TIMEOUT_MS, 5_000, 'REDIS_CONNECT_TIMEOUT_MS'),
        reconnectStrategy: (retries) => Math.min(250 * 2 ** Math.min(retries, 5), 8_000),
      },
    })
  : null

redisClient?.on('error', (error) => {
  console.error('[redis] Client error', { name: error.name })
})

let connectionAttempt: Promise<void> | null = null

export async function connectRedis() {
  if (!redisClient) return false
  if (redisClient.isReady) return true
  if (connectionAttempt) {
    await connectionAttempt
    return redisClient.isReady
  }

  connectionAttempt = (async () => {
    if (!redisClient.isOpen) await redisClient.connect()
    await redisClient.ping()
  })()
  try {
    await connectionAttempt
    return redisClient.isReady
  } finally {
    connectionAttempt = null
  }
}

export async function closeRedis() {
  if (redisClient?.isOpen) await redisClient.quit()
}
