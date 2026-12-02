// Creates a compressed logical backup and requires a successful off-server rclone upload.
// Run with DOTENV_CONFIG_PATH pointing to a protected environment file.
import 'dotenv/config'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createGzip } from 'node:zlib'
import { pipeline } from 'node:stream/promises'
import mysql from 'mysql2/promise'
import { databaseConnectionOptions, databaseSslMode } from './db-connection.mjs'

const remote = process.env.RCLONE_REMOTE?.trim()
if (!remote) throw new Error('RCLONE_REMOTE must name a configured off-server rclone destination')
const connectionOptions = databaseConnectionOptions(process.env)
const backupDirectory = resolve(process.env.DB_BACKUP_DIR ?? '/var/backups/haat')
await mkdir(backupDirectory, { recursive: true, mode: 0o700 })
const safeDatabaseName = connectionOptions.database.replace(/[^A-Za-z0-9_-]/g, '_')
const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
const backupPath = join(backupDirectory, `haat-${safeDatabaseName}-${timestamp}.sql.gz`)
const tempDirectory = await mkdtemp(join(tmpdir(), 'haat-db-backup-'))
const clientOptionsPath = join(tempDirectory, 'client.cnf')
const caPath = join(tempDirectory, 'provider-ca.pem')
let preserveBackup = false

function optionValue(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n')}"`
}

try {
  const connection = await mysql.createConnection(connectionOptions)
  let nonInnoDbTables
  try {
    const [rows] = await connection.query(
      `SELECT TABLE_NAME AS name, ENGINE AS engine
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' AND ENGINE <> 'InnoDB'`,
    )
    nonInnoDbTables = rows
  } finally {
    await connection.end()
  }
  if (nonInnoDbTables.length) {
    throw new Error(`Consistent online backup requires InnoDB tables; found ${nonInnoDbTables.length} non-InnoDB table(s)`)
  }

  const sslMode = databaseSslMode(process.env)
  let sslClientOption = `ssl-mode=${sslMode === 'required' ? 'VERIFY_IDENTITY' : 'DISABLED'}\n`
  if (sslMode === 'required') {
    const inlinePem = process.env.DB_SSL_CA_PEM?.replace(/\\n/g, '\n')
    if (inlinePem) {
      await writeFile(caPath, inlinePem, { mode: 0o600 })
      sslClientOption += `ssl-ca=${caPath}\n`
    } else if (process.env.DB_SSL_CA) {
      sslClientOption += `ssl-ca=${resolve(process.env.DB_SSL_CA)}\n`
    }
  }
  await writeFile(
    clientOptionsPath,
    `[client]\nhost=${optionValue(connectionOptions.host)}\nport=${connectionOptions.port}\nuser=${optionValue(connectionOptions.user)}\npassword=${optionValue(connectionOptions.password)}\n${sslClientOption}default-character-set=utf8mb4\n`,
    { mode: 0o600 },
  )

  const child = spawn(
    process.env.MYSQLDUMP_BIN ?? 'mysqldump',
    [
      `--defaults-extra-file=${clientOptionsPath}`,
      '--single-transaction',
      '--routines',
      '--triggers',
      '--events',
      '--hex-blob',
      '--default-character-set=utf8mb4',
      '--set-gtid-purged=OFF',
      '--no-tablespaces',
      connectionOptions.database,
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  )
  const exit = new Promise((resolveExit, rejectExit) => {
    child.once('error', rejectExit)
    child.once('close', (code) => {
      if (code === 0) resolveExit()
      else rejectExit(new Error(`mysqldump exited with status ${code ?? 'unknown'}`))
    })
  })

  try {
    await Promise.all([
      pipeline(child.stdout, createGzip({ level: 6 }), createWriteStream(backupPath, { flags: 'wx', mode: 0o600 })),
      exit,
    ])
  } catch (error) {
    child.kill()
    await rm(backupPath, { force: true })
    throw error
  }

  const digest = createHash('sha256')
  for await (const chunk of createReadStream(backupPath)) digest.update(chunk)
  const backupSize = (await stat(backupPath)).size
  const upload = spawnSync('rclone', ['copyto', backupPath, `${remote.replace(/\/+$/, '')}/${basename(backupPath)}`, '--log-level', 'ERROR'], {
    stdio: 'ignore',
    timeout: 15 * 60 * 1000,
  })
  if (upload.error || upload.status !== 0) {
    preserveBackup = true
    throw new Error(`Local backup was created, but off-server upload failed (status ${upload.status ?? 'unknown'})`)
  }
  preserveBackup = true
  console.log(`Backup uploaded: ${basename(backupPath)}`)
  console.log(`Size: ${backupSize} bytes`)
  console.log(`SHA256: ${digest.digest('hex')}`)
} finally {
  await rm(tempDirectory, { recursive: true, force: true })
  if (!preserveBackup) await rm(backupPath, { force: true })
}
