import assert from 'node:assert/strict'
import test from 'node:test'
import jwt from 'jsonwebtoken'
import '../test-utils/close-pool.js'
import {
  hashMobileRefreshToken,
  issueMobileAccessToken,
  newMobileRefreshToken,
} from './mobile-tokens.js'

test('mobile refresh tokens are random, URL-safe, and stored as one-way hashes', () => {
  const first = newMobileRefreshToken()
  const second = newMobileRefreshToken()

  assert.match(first, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(first, second)
  assert.match(hashMobileRefreshToken(first), /^[a-f0-9]{64}$/)
  assert.notEqual(hashMobileRefreshToken(first), first)
})

test('mobile access tokens carry a dedicated token use and the current session version', () => {
  const originalSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'mobile-session-test-secret-with-at-least-32-characters'
  try {
    const token = issueMobileAccessToken('user-id', 7)
    const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload

    assert.equal(payload.sub, 'user-id')
    assert.equal(payload.sessionVersion, 7)
    assert.equal(payload.tokenUse, 'mobile_access')
    assert.equal(payload.exp! - payload.iat!, 15 * 60)
  } finally {
    if (originalSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = originalSecret
  }
})

test('logout scopes device deactivation and pending delivery cancellation to the authenticated account and installation', async () => {
  const env = {
    DB_HOST: process.env.DB_HOST,
    DB_PORT: process.env.DB_PORT,
    DB_NAME: process.env.DB_NAME,
    DB_USER: process.env.DB_USER,
    DB_PASSWORD: process.env.DB_PASSWORD,
    DB_SSL: process.env.DB_SSL,
  }
  Object.assign(process.env, {
    DB_HOST: 'localhost',
    DB_PORT: '3306',
    DB_NAME: 'push_test',
    DB_USER: 'push_test',
    DB_PASSWORD: 'push_test',
    DB_SSL: 'false',
  })
  try {
    const { revokeMobileSessionOnConnection } = await import('./mobile-session.js')
    const calls: Array<{ sql: string; parameters: unknown[] }> = []
    const connection = {
      async query(sql: string, parameters: unknown[] = []) {
        calls.push({ sql, parameters })
        if (sql.startsWith('SELECT id,user_id userId FROM refresh_sessions')) {
          return [[{ id: 'other-session', userId: 'other-user' }]]
        }
        return [{ affectedRows: 1 }]
      },
    }

    await revokeMobileSessionOnConnection(connection, 'authenticated-user', 'installation-id', 'a'.repeat(43))

    assert.equal(calls.some(({ sql }) => sql.startsWith('UPDATE refresh_sessions')), false)
    const deliveryCancellation = calls.find(({ sql }) => sql.includes('UPDATE push_deliveries'))
    const deviceDeactivation = calls.find(({ sql }) => sql.includes('UPDATE push_devices'))
    assert.deepEqual(deliveryCancellation?.parameters, ['authenticated-user', 'installation-id'])
    assert.deepEqual(deviceDeactivation?.parameters, ['authenticated-user', 'installation-id'])
    assert.match(deliveryCancellation?.sql ?? '', /p\.user_id=\? AND p\.installation_id=\?/)
    assert.match(deviceDeactivation?.sql ?? '', /WHERE user_id=\? AND installation_id=\?/)
  } finally {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
