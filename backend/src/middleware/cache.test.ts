import assert from 'node:assert/strict'
import type { Request, Response } from 'express'
import { test } from 'node:test'
import { createCachePublic, type PublicCacheBackend } from './cache.js'

function createMemoryBackend() {
  let version = '0'
  let available = true
  const entries = new Map<string, string>()
  const ttlValues: number[] = []
  const backend: PublicCacheBackend = {
    isAvailable: () => available,
    getVersion: async () => version,
    get: async (key) => entries.get(key) ?? null,
    set: async (key, value, ttlSeconds) => { entries.set(key, value); ttlValues.push(ttlSeconds) },
    acquire: async () => true,
    release: async () => {},
    key: (currentVersion, url) => `${currentVersion}:${url}`,
    lockKey: (currentVersion, url) => `lock:${currentVersion}:${url}`,
  }
  return {
    backend,
    ttlValues,
    invalidate() { version = String(Number(version) + 1) },
    setAvailable(value: boolean) { available = value },
  }
}

async function dispatch(
  backend: PublicCacheBackend,
  url: string,
  headers: Record<string, string>,
  createBody: () => unknown,
  maxTtlSeconds = 60,
  ttlSeconds = 30,
) {
  const request = Object.create(null) as Request
  Object.assign(request, {
    method: 'GET',
    originalUrl: url,
    headers,
    get: (name: string) => headers[name.toLowerCase()],
  })

  const listeners: Array<() => void> = []
  const responseHeaders: Record<string, string> = {}
  let body: unknown
  const response = Object.create(null) as Response
  Object.assign(response, {
    statusCode: 200,
    setHeader: (name: string, value: string) => {
      responseHeaders[name.toLowerCase()] = value
      return response
    },
    once: (_event: string, listener: () => void) => {
      listeners.push(listener)
      return response
    },
    json: (value: unknown) => {
      body = value
      for (const listener of listeners) listener()
      return response
    },
  })

  await createCachePublic(backend, maxTtlSeconds)(ttlSeconds)(request, response, () => {
    response.json(createBody())
  })
  return { body, headers: responseHeaders }
}

test('public cache TTL is capped at the configured maximum', async () => {
  const cache = createMemoryBackend()
  await dispatch(cache.backend, '/public', {}, () => ({ fresh: true }), 5, 30)
  assert.deepEqual(cache.ttlValues, [5])
})

test('public cache serves hits and version changes invalidate prior entries', async () => {
  const cache = createMemoryBackend()
  let reads = 0
  const first = await dispatch(cache.backend, '/public', {}, () => ({ reads: ++reads }))
  const second = await dispatch(cache.backend, '/public', {}, () => ({ reads: ++reads }))
  assert.deepEqual(first.body, { reads: 1 })
  assert.deepEqual(second.body, { reads: 1 })
  assert.equal(reads, 1)

  cache.invalidate()
  const afterInvalidation = await dispatch(cache.backend, '/public', {}, () => ({ reads: ++reads }))
  assert.deepEqual(afterInvalidation.body, { reads: 2 })
  assert.equal(reads, 2)
})

test('a late lock owner rechecks the cache before running the handler', async () => {
  const cache = createMemoryBackend()
  const originalGet = cache.backend.get
  let initialReads = 0
  let bothInitialReadsComplete!: () => void
  const bothInitialReads = new Promise<void>((resolve) => { bothInitialReadsComplete = resolve })
  cache.backend.get = async (key) => {
    if (initialReads < 2) {
      initialReads += 1
      if (initialReads === 2) bothInitialReadsComplete()
      await bothInitialReads
      return null
    }
    return originalGet(key)
  }

  let lockHeld = false
  let acquireCalls = 0
  let firstLockReleased!: () => void
  const firstRelease = new Promise<void>((resolve) => { firstLockReleased = resolve })
  cache.backend.acquire = async () => {
    acquireCalls += 1
    if (acquireCalls === 2) await firstRelease
    if (lockHeld) return false
    lockHeld = true
    return true
  }
  cache.backend.release = async () => {
    lockHeld = false
    firstLockReleased()
  }

  let reads = 0
  const [first, second] = await Promise.all([
    dispatch(cache.backend, '/public', {}, () => ({ reads: ++reads })),
    dispatch(cache.backend, '/public', {}, () => ({ reads: ++reads })),
  ])
  assert.deepEqual(first.body, { reads: 1 })
  assert.deepEqual(second.body, { reads: 1 })
  assert.equal(reads, 1)
})

test('private requests and unavailable cache fall through without storing responses', async () => {
  const cache = createMemoryBackend()
  let reads = 0
  const privateResponse = await dispatch(
    cache.backend,
    '/private',
    { authorization: 'Bearer test' },
    () => ({ reads: ++reads }),
  )
  assert.equal(privateResponse.headers['cache-control'], 'private, no-store')
  assert.deepEqual(privateResponse.body, { reads: 1 })

  const publicResponse = await dispatch(cache.backend, '/private', {}, () => ({ reads: ++reads }))
  assert.deepEqual(publicResponse.body, { reads: 2 })

  cache.setAvailable(false)
  await dispatch(cache.backend, '/unavailable', {}, () => ({ reads: ++reads }))
  await dispatch(cache.backend, '/unavailable', {}, () => ({ reads: ++reads }))
  assert.equal(reads, 4)
})
