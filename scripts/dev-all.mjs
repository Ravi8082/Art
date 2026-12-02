import { spawn } from 'node:child_process'
import { createConnection } from 'node:net'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const backend = join(root, 'backend')
const localRedisUrl = process.env.LOCAL_REDIS_URL?.trim() ?? ''
const backendUrl = 'http://127.0.0.1:4000'

if (localRedisUrl) {
  let redis
  try {
    redis = new URL(localRedisUrl)
  } catch {
    throw new Error('LOCAL_REDIS_URL must be a local redis:// URL')
  }
  if (redis.protocol !== 'redis:' || !['localhost', '127.0.0.1', '[::1]'].includes(redis.hostname.toLowerCase())) {
    throw new Error('LOCAL_REDIS_URL must use redis:// and resolve to loopback')
  }
}

function assertPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    socket.setTimeout(1000)
    socket.once('connect', () => {
      socket.destroy()
      reject(new Error(`[dev:all] Port ${port} is already in use; stop the existing service first`))
    })
    socket.once('timeout', () => {
      socket.destroy()
      reject(new Error(`[dev:all] Could not verify whether port ${port} is available`))
    })
    socket.once('error', (error) => {
      socket.destroy()
      if (error.code === 'ECONNREFUSED') resolve()
      else reject(new Error(`[dev:all] Could not verify whether port ${port} is available (${error.message})`))
    })
  })
}

await Promise.all([3000, 4000].map(assertPortAvailable))

const backendEnv = {
  ...process.env,
  NODE_ENV: 'development',
  HOST: '127.0.0.1',
  PORT: '4000',
  DB_HOST: '127.0.0.1',
  DB_PORT: '3306',
  DB_SSL_MODE: 'disabled',
  REDIS_URL: localRedisUrl,
  MAIL_MODE: 'log',
  OUTBOX_WORKER: 'off',
  PUSH_WORKER: 'off',
}
for (const key of ['DB_NAME', 'DB_USER', 'DB_PASSWORD', 'MYSQL_HOST', 'MYSQL_PORT', 'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD']) {
  delete backendEnv[key]
}

const webEnv = { ...process.env, BACKEND_API_URL: backendUrl }
delete webEnv.NEXT_PUBLIC_BACKEND_API_URL

const children = [
  spawn(process.execPath, [join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev'], {
    cwd: root,
    env: webEnv,
    stdio: 'inherit',
  }),
  spawn(process.execPath, [join(backend, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'watch', 'src/server.ts'], {
    cwd: backend,
    env: backendEnv,
    stdio: 'inherit',
  }),
]

let stopping = false
function stopChildren(signal) {
  if (stopping) return
  stopping = true
  for (const child of children) {
    if (child.exitCode === null) child.kill(signal)
  }
}

for (const child of children) {
  child.once('error', (error) => {
    console.error('[dev:all] Could not start a development service', error.message)
    process.exitCode = 1
    stopChildren('SIGTERM')
  })
  child.once('exit', (code) => {
    if (stopping) return
    process.exitCode = code ?? 1
    stopChildren('SIGTERM')
  })
}

process.once('SIGINT', () => {
  process.exitCode = 130
  stopChildren('SIGINT')
})
process.once('SIGTERM', () => {
  process.exitCode = 143
  stopChildren('SIGTERM')
})
