import crypto from 'node:crypto'
import { redisClient } from './redis.js'

const versionKey = 'haat:public-cache:v1:version'
const cachePrefix = 'haat:public-cache:v1'
const lockPrefix = 'haat:public-cache:v1:lock'

export const publicCacheBackend = {
  isAvailable() {
    return Boolean(redisClient?.isReady)
  },
  async getVersion() {
    return await redisClient!.get(versionKey) ?? '0'
  },
  async get(key: string) {
    return redisClient!.get(key)
  },
  async set(key: string, value: string, ttlSeconds: number) {
    await redisClient!.set(key, value, { EX: ttlSeconds })
  },
  async acquire(key: string, token: string, ttlSeconds: number) {
    return await redisClient!.set(key, token, { NX: true, EX: ttlSeconds }) === 'OK'
  },
  async release(key: string, token: string) {
    await redisClient!.eval(
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      { keys: [key], arguments: [token] },
    )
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
    if (!redisClient?.isReady) throw new Error('Redis is not ready')
    await redisClient.incr(versionKey)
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
