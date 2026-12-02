import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateRedisUrl } from './redis-config.js'

test('production Redis accepts authenticated loopback or TLS URLs only', () => {
  assert.doesNotThrow(() => validateRedisUrl('redis://haat:secret@127.0.0.1:6379/0', true))
  assert.doesNotThrow(() => validateRedisUrl('rediss://:secret@cache.example:6380/0', true))
  assert.throws(() => validateRedisUrl('redis://cache.example:6379/0', true), /TLS/)
  assert.throws(() => validateRedisUrl('redis://127.0.0.1:6379/0', true), /authentication/)
  assert.throws(() => validateRedisUrl('https://cache.example', false), /redis:\/\/ or rediss:\/\//)
})
