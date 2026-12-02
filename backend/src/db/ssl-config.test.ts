import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getDatabaseSslMode, getDatabaseSslOptions } from './ssl-config.js'

test('database SSL mode supports local, legacy, and explicit production settings', () => {
  assert.equal(getDatabaseSslMode({ NODE_ENV: 'development' }), 'disabled')
  assert.equal(getDatabaseSslMode({ DB_SSL: 'true' }), 'required')
  assert.equal(getDatabaseSslMode({ DB_SSL_MODE: 'disabled', NODE_ENV: 'production' }), 'disabled')
  assert.equal(getDatabaseSslMode({ DB_SSL_MODE: 'required', NODE_ENV: 'production' }), 'required')
  assert.throws(() => getDatabaseSslMode({ NODE_ENV: 'production' }), /explicitly set/)
  assert.throws(() => getDatabaseSslMode({ DB_SSL_MODE: 'sometimes' }), /required or disabled/)
})

test('required database TLS verifies certificates with an optional supplied CA', () => {
  assert.deepEqual(getDatabaseSslOptions({ DB_SSL_MODE: 'required' }), {
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
  })
  assert.deepEqual(getDatabaseSslOptions({ DB_SSL_MODE: 'required', DB_SSL_CA_PEM: '-----BEGIN CERTIFICATE-----\\nCA\\n-----END CERTIFICATE-----' }), {
    ca: '-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----',
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
  })
  assert.equal(getDatabaseSslOptions({ DB_SSL_MODE: 'disabled' }), undefined)
})
