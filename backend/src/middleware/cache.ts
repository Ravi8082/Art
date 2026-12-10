import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { publicCacheBackend } from '../services/public-cache.js'

export type PublicCacheBackend = {
  isAvailable: () => boolean
  getVersion: () => Promise<string>
  get: (key: string) => Promise<string | null>
  set: (key: string, value: string, ttlSeconds: number) => Promise<void>
  acquire: (key: string, token: string, ttlSeconds: number) => Promise<boolean>
  release: (key: string, token: string) => Promise<void>
  key: (version: string, url: string) => string
  lockKey: (version: string, url: string) => string
}

let hits = 0
let misses = 0
let bypasses = 0
let errors = 0

function privateRequest(req: Request) {
  return Boolean(req.get('authorization') || req.headers.cookie)
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export function createCachePublic(backend: PublicCacheBackend, maxTtlSeconds = 60) {
  return (ttlSeconds: number) => {
    const boundedTtl = Math.max(1, Math.min(Math.floor(ttlSeconds), maxTtlSeconds))
    return async (req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET') return next()
      if (privateRequest(req)) {
        bypasses += 1
        res.setHeader('Cache-Control', 'private, no-store')
        return next()
      }

      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate')
      if (!backend.isAvailable()) {
        bypasses += 1
        return next()
      }

      let lockKey: string | undefined
      let lockToken: string | undefined
      let lockHeld = false
      let cacheWrite: Promise<void> | undefined
      let released = false
      const releaseLock = () => {
        if (released || !lockHeld || !lockKey || !lockToken) return
        released = true
        void Promise.resolve(cacheWrite)
          .then(() => backend.release(lockKey!, lockToken!))
          .catch((error: unknown) => {
            errors += 1
            console.error('[cache] Cache lock release failed', {
              error: error instanceof Error ? error.message : 'unknown',
            })
          })
      }

      try {
        const version = await backend.getVersion()
        const key = backend.key(version, req.originalUrl)
        const cacheKeyLock = backend.lockKey(version, req.originalUrl)
        const sendCached = res.json.bind(res)
        const readCached = async () => {
          const value = await backend.get(key)
          if (value === null) return false
          try {
            sendCached(JSON.parse(value) as unknown)
            hits += 1
            return true
          } catch {
            errors += 1
            return false
          }
        }

        if (await readCached()) return
        misses += 1
        lockKey = cacheKeyLock
        lockToken = crypto.randomUUID()
        lockHeld = await backend.acquire(lockKey, lockToken, 10)

        if (lockHeld && await readCached()) {
          releaseLock()
          return
        }

        if (!lockHeld) {
          for (let attempt = 0; attempt < 4; attempt += 1) {
            await delay(35)
            if (await readCached()) return
          }
        }

        res.once('finish', releaseLock)
        res.once('close', releaseLock)
        res.json = (body: unknown) => {
          if (res.statusCode === 200) {
            try {
              const serialized = JSON.stringify(body)
              if (serialized !== undefined) {
                cacheWrite = backend.set(key, serialized, boundedTtl).catch((error: unknown) => {
                  errors += 1
                  console.error('[cache] Cache write failed', {
                    error: error instanceof Error ? error.message : 'unknown',
                  })
                })
              }
            } catch (error) {
              errors += 1
              console.error('[cache] Response could not be serialized for caching', {
                error: error instanceof Error ? error.message : 'unknown',
              })
            }
          } else {
            res.setHeader('Cache-Control', 'no-store')
          }
          return sendCached(body)
        }
        next()
      } catch (error) {
        errors += 1
        releaseLock()
        console.error('[cache] Cache lookup failed; falling back to the database', {
          error: error instanceof Error ? error.message : 'unknown',
        })
        next()
      }
    }
  }
}

const configuredMaxTtlSeconds = Number(process.env.PUBLIC_CACHE_MAX_TTL_SECONDS ?? 5)
if (!Number.isInteger(configuredMaxTtlSeconds) || configuredMaxTtlSeconds < 1 || configuredMaxTtlSeconds > 3600) {
  throw new Error('PUBLIC_CACHE_MAX_TTL_SECONDS must be an integer between 1 and 3600')
}

const createPublicCacheMiddleware = createCachePublic(publicCacheBackend, Math.min(configuredMaxTtlSeconds, 5))
export const cachePublic = createPublicCacheMiddleware

export function getPublicCacheStats() {
  return { hits, misses, bypasses, errors }
}
