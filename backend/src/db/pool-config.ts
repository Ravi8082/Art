export type PoolSettings = {
  connectionLimit: number
  maxIdle: number
  idleTimeout: number
  queueLimit: number
  connectTimeout: number
  slowQueryMs: number
}

function integerSetting(env: NodeJS.ProcessEnv, name: string, fallback: number, minimum: number, maximum: number) {
  const raw = env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`)
  }
  return value
}

export function getPoolSettings(env: NodeJS.ProcessEnv = process.env): PoolSettings {
  const connectionLimit = integerSetting(env, 'DB_POOL_SIZE', 10, 1, 40)
  return {
    connectionLimit,
    maxIdle: integerSetting(env, 'DB_POOL_MAX_IDLE', Math.min(5, connectionLimit), 0, connectionLimit),
    idleTimeout: integerSetting(env, 'DB_POOL_IDLE_TIMEOUT_MS', 60_000, 1_000, 600_000),
    queueLimit: integerSetting(env, 'DB_QUEUE_LIMIT', 200, 1, 10_000),
    connectTimeout: integerSetting(env, 'DB_CONNECT_TIMEOUT_MS', 10_000, 1_000, 60_000),
    slowQueryMs: integerSetting(env, 'DB_SLOW_QUERY_MS', 250, 10, 60_000),
  }
}
