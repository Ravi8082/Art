import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function databaseSslMode(env) {
  const raw = env.DB_SSL_MODE ?? env.DB_SSL
  if (env.NODE_ENV === 'production' && (raw === undefined || raw.trim() === '')) {
    throw new Error('DB_SSL_MODE must be explicitly set to required or disabled in production')
  }
  const enabled = /^(1|true|required)$/i.test(raw ?? '')
  const disabled = /^(0|false|disabled)$/i.test(raw ?? '')
  if (!enabled && !disabled && raw) throw new Error('DB_SSL_MODE must be required or disabled')
  return enabled ? 'required' : 'disabled'
}

export function databaseConnectionOptions(env) {
  const config = {
    host: env.DB_HOST ?? env.MYSQL_HOST,
    port: Number(env.DB_PORT ?? env.MYSQL_PORT),
    database: env.DB_NAME ?? env.MYSQL_DATABASE,
    user: env.DB_USER ?? env.MYSQL_USER,
    password: env.DB_PASSWORD ?? env.MYSQL_PASSWORD,
  }
  const missing = [
    ['DB_HOST', config.host],
    ['DB_PORT', env.DB_PORT ?? env.MYSQL_PORT],
    ['DB_NAME', config.database],
    ['DB_USER', config.user],
    ['DB_PASSWORD', config.password],
  ].filter(([, value]) => !value?.trim()).map(([key]) => key)
  if (missing.length) throw new Error(`Missing database setting(s): ${missing.join(', ')}`)
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error('DB_PORT must be an integer between 1 and 65535')
  }

  let ssl
  if (databaseSslMode(env) === 'required') {
    const inlinePem = env.DB_SSL_CA_PEM?.replace(/\\n/g, '\n')
    const caPath = env.DB_SSL_CA
    const ca = inlinePem || (caPath ? readFileSync(resolve(caPath), 'utf8') : undefined)
    ssl = {
      ...(ca ? { ca } : {}),
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    }
  }

  return {
    ...config,
    ...(ssl ? { ssl } : {}),
    connectTimeout: 15_000,
  }
}
