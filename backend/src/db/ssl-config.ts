import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export type DatabaseSslMode = 'required' | 'disabled'

export function getDatabaseSslMode(env: NodeJS.ProcessEnv = process.env): DatabaseSslMode {
  const raw = env.DB_SSL_MODE ?? env.DB_SSL
  if (raw === undefined || raw.trim() === '') {
    if (env.NODE_ENV === 'production') {
      throw new Error('DB_SSL_MODE must be explicitly set to required or disabled in production')
    }
    return 'disabled'
  }

  if (/^(1|true|required)$/i.test(raw)) return 'required'
  if (/^(0|false|disabled)$/i.test(raw)) return 'disabled'
  throw new Error('DB_SSL_MODE must be required or disabled')
}

export function getDatabaseSslOptions(env: NodeJS.ProcessEnv = process.env) {
  if (getDatabaseSslMode(env) === 'disabled') return undefined
  const inlinePem = env.DB_SSL_CA_PEM?.replace(/\\n/g, '\n')
  const caPath = env.DB_SSL_CA
  const ca = inlinePem || (caPath ? readFileSync(resolve(caPath), 'utf8') : undefined)
  return {
    ...(ca ? { ca } : {}),
    rejectUnauthorized: true as const,
    minVersion: 'TLSv1.2' as const,
  }
}
