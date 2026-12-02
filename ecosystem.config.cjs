const path = require('node:path')

const root = __dirname
const backend = path.join(root, 'backend')
const envFile = '/etc/haat/haat.env'
const sharedEnv = {
  NODE_ENV: 'production',
  DOTENV_CONFIG_PATH: envFile,
}

module.exports = {
  apps: [
    {
      name: 'haat-api',
      cwd: backend,
      script: 'dist/server.js',
      exec_mode: 'cluster',
      instances: 2,
      node_args: '--max-old-space-size=384',
      max_memory_restart: '560M',
      kill_timeout: 12000,
      env_production: {
        ...sharedEnv,
        PORT: '4000',
        HOST: '127.0.0.1',
        TRUST_PROXY: '1',
        DB_POOL_SIZE: '5',
        DB_POOL_MAX_IDLE: '3',
        DB_QUEUE_LIMIT: '200',
        DB_CONNECT_TIMEOUT_MS: '10000',
        PUSH_WORKER: 'off',
      },
    },
    {
      name: 'haat-push-worker',
      cwd: backend,
      script: 'dist/push-worker-main.js',
      exec_mode: 'fork',
      instances: 1,
      node_args: '--max-old-space-size=192',
      max_memory_restart: '320M',
      kill_timeout: 12000,
      env_production: {
        ...sharedEnv,
        DB_POOL_SIZE: '5',
        DB_POOL_MAX_IDLE: '3',
        DB_QUEUE_LIMIT: '100',
        DB_CONNECT_TIMEOUT_MS: '10000',
        PUSH_WORKER: 'on',
      },
    },
    {
      name: 'haat-web',
      cwd: root,
      script: 'node_modules/next/dist/bin/next',
      interpreter: 'node',
      args: 'start --hostname 127.0.0.1 --port 3000',
      exec_mode: 'fork',
      instances: 1,
      node_args: '--max-old-space-size=512',
      max_memory_restart: '768M',
      kill_timeout: 12000,
      env_production: {
        ...sharedEnv,
        BACKEND_API_URL: 'http://127.0.0.1:4000',
      },
    },
  ],
}
