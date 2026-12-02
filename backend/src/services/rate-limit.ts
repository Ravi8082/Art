import type { NextFunction, Request, Response } from 'express'
import rateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit'
import { RedisStore } from 'rate-limit-redis'
import { closeRedis, connectRedis, redisClient } from './redis.js'

let storeNumber = 0
let lastFallbackWarningAt = 0

function warnAboutLocalFallback(error?: unknown) {
  const now = Date.now()
  if (now - lastFallbackWarningAt < 60_000) return
  lastFallbackWarningAt = now
  console.error('[rate-limit] Redis unavailable; using process-local limits', {
    ...(error instanceof Error ? { error: error.name } : {}),
  })
}

type RateLimiter = (req: Request, res: Response, next: NextFunction) => void

export function withLocalRateLimitFallback(
  isSharedStoreReady: () => boolean,
  getSharedLimiter: () => RateLimiter,
  localLimiter: RateLimiter,
): RateLimiter {
  return (req, res, next) => {
    if (!isSharedStoreReady()) {
      warnAboutLocalFallback()
      return localLimiter(req, res, next)
    }

    return getSharedLimiter()(req, res, (error?: unknown) => {
      if (error) {
        warnAboutLocalFallback(error)
        return localLimiter(req, res, next)
      }
      next()
    })
  }
}

export default function createRateLimit(options: Partial<Options>) {
  const client = redisClient
  if (!client) return rateLimit(options)

  const localLimiter = rateLimit(options)
  let sharedLimiter: ReturnType<typeof rateLimit> | undefined
  return withLocalRateLimitFallback(
    () => client.isReady,
    () => {
      if (!sharedLimiter) {
        const store = new RedisStore({
          // Distinct deterministic prefixes keep endpoint quotas isolated and consistent across replicas.
          prefix: `haat:rate-limit:${storeNumber++}:`,
          sendCommand: (...args: string[]) => client.sendCommand(args),
        })
        sharedLimiter = rateLimit({ ...options, store })
      }
      return sharedLimiter
    },
    localLimiter,
  )
}

export async function connectRateLimitStore() {
  if (!redisClient) return
  try {
    await connectRedis()
  } catch (error) {
    warnAboutLocalFallback(error)
  }
}

export async function closeRateLimitStore() {
  await closeRedis()
}

export { ipKeyGenerator }
