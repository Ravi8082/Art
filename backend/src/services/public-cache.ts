import crypto from 'node:crypto'
import { redisClient } from './redis.js'

const versionKey = 'haat:public-cache:v1:version'
const cachePrefix = 'haat:public-cache:v1'
const lockPrefix = 'haat:public-cache:v1:lock'
const memoryEntries = new Map<string, { value: string; expiresAt: number }>()
const memoryLocks = new Map<string, { token: string; expiresAt: number }>()
let memoryVersion = '0'
let lastRedisAvailability = false

function redisAvailable() {
  const available = Boolean(redisClient?.isReady)
  if (available !== lastRedisAvailability) {
    memoryEntries.clear()
    memoryLocks.clear()
    lastRedisAvailability = available
  }
  return available
}

function pruneMemoryEntries() {
  const now = Date.now()
  for (const [key, entry] of memoryEntries) {
    if (entry.expiresAt <= now) memoryEntries.delete(key)
  }
  for (const [key, lock] of memoryLocks) {
    if (lock.expiresAt <= now) memoryLocks.delete(key)
  }
}

export const publicCacheBackend = {
  isAvailable() {
    redisAvailable()
    return true
  },
  async getVersion() {
    return redisAvailable() ? await redisClient!.get(versionKey) ?? '0' : memoryVersion
  },
  async get(key: string) {
    if (redisAvailable()) return redisClient!.get(key)
    const entry = memoryEntries.get(key)
    if (!entry || entry.expiresAt <= Date.now()) {
      memoryEntries.delete(key)
      return null
    }
    return entry.value
  },
  async set(key: string, value: string, ttlSeconds: number) {
    if (redisAvailable()) {
      await redisClient!.set(key, value, { EX: ttlSeconds })
      return
    }
    pruneMemoryEntries()
    memoryEntries.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 })
  },
  async acquire(key: string, token: string, ttlSeconds: number) {
    if (redisAvailable()) return await redisClient!.set(key, token, { NX: true, EX: ttlSeconds }) === 'OK'
    pruneMemoryEntries()
    if (memoryLocks.has(key)) return false
    memoryLocks.set(key, { token, expiresAt: Date.now() + ttlSeconds * 1000 })
    return true
  },
  async release(key: string, token: string) {
    if (redisAvailable()) {
      await redisClient!.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        { keys: [key], arguments: [token] },
      )
      return
    }
    if (memoryLocks.get(key)?.token === token) memoryLocks.delete(key)
  },
  key(version: string, url: string) {
    const digest = crypto.createHash('sha256').update(url).digest('hex')
    return `${cachePrefix}:${version}:${digest}`
  },
  lockKey(version: string, url: string) {
    const digest = crypto.createHash('sha256').update(url).digest('hex')
    return `${lockPrefix}:${version}:${digest}`
  },
  async invalidate() {
    if (redisAvailable()) {
      await redisClient!.incr(versionKey)
      return
    }
    memoryVersion = String(Number(memoryVersion) + 1)
    memoryEntries.clear()
    memoryLocks.clear()
  },
}

export async function invalidatePublicCache() {
  try {
    await publicCacheBackend.invalidate()
  } catch (error) {
    console.error('[cache] Public cache invalidation failed', {
      error: error instanceof Error ? error.message : 'unknown',
    })
  }
}
