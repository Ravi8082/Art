import assert from 'node:assert/strict'
import type { NextFunction, Request, Response } from 'express'
import { test } from 'node:test'
import { withLocalRateLimitFallback } from './rate-limit.js'

test('rate limit uses local storage while Redis is unavailable', () => {
  let localCalls = 0
  let sharedCalls = 0
  let nextCalls = 0
  const middleware = withLocalRateLimitFallback(
    () => false,
    () => (_req, _res, next) => {
      sharedCalls += 1
      next()
    },
    (_req, _res, next) => {
      localCalls += 1
      next()
    },
  )

  middleware({} as Request, {} as Response, (() => { nextCalls += 1 }) as NextFunction)

  assert.equal(localCalls, 1)
  assert.equal(sharedCalls, 0)
  assert.equal(nextCalls, 1)
})

test('rate limit falls back locally if shared storage fails during a request', () => {
  let localCalls = 0
  let nextCalls = 0
  const middleware = withLocalRateLimitFallback(
    () => true,
    () => (_req, _res, next) => next(new Error('Redis unavailable')),
    (_req, _res, next) => {
      localCalls += 1
      next()
    },
  )

  middleware({} as Request, {} as Response, (() => { nextCalls += 1 }) as NextFunction)

  assert.equal(localCalls, 1)
  assert.equal(nextCalls, 1)
})

test('rate limit does not use local storage when shared storage succeeds', () => {
  let localCalls = 0
  let nextCalls = 0
  const middleware = withLocalRateLimitFallback(
    () => true,
    () => (_req, _res, next) => next(),
    (_req, _res, next) => {
      localCalls += 1
      next()
    },
  )

  middleware({} as Request, {} as Response, (() => { nextCalls += 1 }) as NextFunction)

  assert.equal(localCalls, 0)
  assert.equal(nextCalls, 1)
})
