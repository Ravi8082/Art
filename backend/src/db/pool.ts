import 'dotenv/config'
import mysql from 'mysql2/promise'

import { initializeUtcSession } from './connection-timezone.js'
import { getPoolSettings } from './pool-config.js'
import { trackDatabaseQuery, type QueryMetrics } from './pool-observability.js'
import { getDatabaseSslMode, getDatabaseSslOptions } from './ssl-config.js'

// DB_* variables take precedence; legacy MYSQL_* names keep existing local setups working.
function dbEnv(primary: string, legacy: string) {
  return process.env[primary] ?? process.env[legacy]
}

const config = {
  host: dbEnv('DB_HOST', 'MYSQL_HOST'),
  port: dbEnv('DB_PORT', 'MYSQL_PORT'),
  database: dbEnv('DB_NAME', 'MYSQL_DATABASE'),
  user: dbEnv('DB_USER', 'MYSQL_USER'),
  password: dbEnv('DB_PASSWORD', 'MYSQL_PASSWORD'),
}
const { connectionLimit, maxIdle, idleTimeout, queueLimit, connectTimeout, slowQueryMs } = getPoolSettings()
const missing = [
  ['DB_HOST', config.host], ['DB_PORT', config.port], ['DB_NAME', config.database],
  ['DB_USER', config.user], ['DB_PASSWORD', config.password],
].filter(([, value]) => !value?.trim()).map(([name]) => name)
if (missing.length) throw new Error(`Missing required database environment variable(s): ${missing.join(', ')}`)
if (process.env.NODE_ENV === 'production') {
  const placeholders = ['your-database-name', 'your-database-user', 'your-database-password', 'your-mysql-host', 'test', 'change_me', 'changeme', 'xxxx']
  const invalid = Object.entries({
    DB_HOST: config.host,
    DB_PORT: config.port,
    DB_NAME: config.database,
    DB_USER: config.user,
    DB_PASSWORD: config.password,
  })
    .filter(([, value]) => !value?.trim() || placeholders.includes(value.trim().toLowerCase()) || value.trim().toLowerCase().startsWith('your-'))
    .map(([key]) => key)
  if (invalid.length) throw new Error(`Production database setting(s) contain placeholder values: ${invalid.join(', ')}`)
}
const databaseSslMode = getDatabaseSslMode()
if (!/^\d+$/.test(config.port ?? '') || Number(config.port) < 1 || Number(config.port) > 65535) {
  throw new Error('DB_PORT must be an integer between 1 and 65535')
}

const basePool = mysql.createPool({
  host: config.host,
  port: Number(config.port),
  database: config.database,
  user: config.user,
  password: config.password,
  timezone: 'Z',
  ssl: databaseSslMode === 'required' ? getDatabaseSslOptions() : undefined,
  waitForConnections: true,
  connectionLimit,
  maxIdle,
  idleTimeout,
  queueLimit,
  connectTimeout,
  enableKeepAlive: true,
  // Only the migration runner needs multi-statement SQL; keep it off for request handling.
  multipleStatements: process.argv.some((arg) => arg.includes('migrate')),
})

let activeConnections = 0
let totalConnections = 0
let connectionInitializationErrors = 0
let queuedRequests = 0
const queryMetrics: QueryMetrics = { queries: 0, errors: 0, slowQueries: 0, totalDurationMs: 0, maxDurationMs: 0 }

export const pool = new Proxy(basePool, {
  get(target, property, receiver) {
    const value = Reflect.get(target, property, receiver)
    if (property !== 'query' && property !== 'execute') return value
    if (typeof value !== 'function') return value
    return (...args: unknown[]) => trackDatabaseQuery(
      queryMetrics,
      String(property),
      slowQueryMs,
      () => value.apply(target, args),
      (record) => console.warn('[db] Slow database operation', record),
    )
  },
})

basePool.on('connection', () => {
  totalConnections += 1
})
basePool.on('acquire', () => {
  activeConnections += 1
})
basePool.on('release', () => {
  activeConnections = Math.max(0, activeConnections - 1)
})
basePool.on('enqueue', () => {
  queuedRequests += 1
})

basePool.pool.on('connection', (connection) => {
  initializeUtcSession(connection, (error) => {
    connectionInitializationErrors += 1
    console.error('[db] Could not set the MySQL session timezone to UTC', error instanceof Error ? error.message : 'unknown')
  })
})

export function getPoolStats() {
  return {
    active: activeConnections,
    created: totalConnections,
    initializationErrors: connectionInitializationErrors,
    queuedRequests,
    queries: queryMetrics.queries,
    queryErrors: queryMetrics.errors,
    slowQueries: queryMetrics.slowQueries,
    averageQueryDurationMs: queryMetrics.queries
      ? Math.round((queryMetrics.totalDurationMs / queryMetrics.queries) * 100) / 100
      : 0,
    maxQueryDurationMs: Math.round(queryMetrics.maxDurationMs * 100) / 100,
    limit: connectionLimit,
    maxIdle,
    queueLimit,
  }
}

export async function withTransaction<T>(work: (connection: mysql.PoolConnection) => Promise<T>) {
  const connection = await pool.getConnection()
  let destroyConnection = false
  try { await connection.beginTransaction(); const result = await work(connection); await connection.commit(); return result }
  catch (error) {
    try {
      await connection.rollback()
    } catch (rollbackError) {
      destroyConnection = true
      console.error('[db] Transaction rollback failed; discarding connection', rollbackError instanceof Error ? rollbackError.message : 'unknown')
    }
    throw error
  }
  finally {
    if (destroyConnection) connection.destroy()
    else connection.release()
  }
}
