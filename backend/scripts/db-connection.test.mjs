import assert from 'node:assert/strict'
import { test } from 'node:test'
import { databaseConnectionOptions, databaseSslMode } from './db-connection.mjs'

const baseEnv = {
  DB_HOST: '127.0.0.1',
  DB_PORT: '3306',
  DB_NAME: 'haat_test',
  DB_USER: 'test_user',
  DB_PASSWORD: 'test_password',
}

test('database utility settings support loopback and verified TLS without a custom CA', () => {
  assert.equal(databaseSslMode({ ...baseEnv, DB_SSL_MODE: 'disabled' }), 'disabled')
  assert.equal(databaseConnectionOptions({ ...baseEnv, DB_SSL_MODE: 'disabled' }).ssl, undefined)
  assert.deepEqual(databaseConnectionOptions({ ...baseEnv, DB_SSL_MODE: 'required' }).ssl, {
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
  })
  assert.throws(() => databaseSslMode({ ...baseEnv, NODE_ENV: 'production' }), /explicitly set/)
  assert.throws(() => databaseSslMode({ ...baseEnv, DB_SSL_MODE: '', NODE_ENV: 'production' }), /explicitly set/)
})

test('database utility normalizes inline CA text and validates connection settings', () => {
  assert.equal(
    databaseConnectionOptions({
      ...baseEnv,
      DB_SSL_MODE: 'required',
      DB_SSL_CA_PEM: '-----BEGIN CERTIFICATE-----\\nCA\\n-----END CERTIFICATE-----',
    }).ssl.ca,
    '-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----',
  )
  assert.throws(() => databaseConnectionOptions({ ...baseEnv, DB_PORT: '3306x' }), /DB_PORT/)
  assert.throws(() => databaseConnectionOptions({ ...baseEnv, DB_PASSWORD: '' }), /DB_PASSWORD/)
})
