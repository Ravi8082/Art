// Imports a dump into an empty database only; DROP statements are stripped and the first SQL error stops execution.
// Usage (from backend/): DOTENV_CONFIG_PATH=.env.hostinger node scripts/import-dump.mjs <dump.sql[.gz]> <path-to-mysql>
import 'dotenv/config'
import { createReadStream, createWriteStream, openSync, closeSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import mysql from 'mysql2/promise'
import { createGunzip } from 'node:zlib'
import { databaseConnectionOptions, databaseSslMode } from './db-connection.mjs'

const [dump, mysqlExe] = process.argv.slice(2)
if (!dump || !mysqlExe) throw new Error('Usage: node scripts/import-dump.mjs <dump.sql[.gz]> <path-to-mysql>')
const config = databaseConnectionOptions(process.env)
const dir = mkdtempSync(join(tmpdir(), 'haat-import-'))
const filtered = join(dir, 'filtered.sql')
const cnf = join(dir, 'client.cnf')
const ca = join(dir, 'provider-ca.pem')

function optionValue(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n')}"`
}

try {
  const connection = await mysql.createConnection(config)
  let objectCount
  try {
    const [[row]] = await connection.query(
      `SELECT
         (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()) +
         (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE()) +
         (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()) +
         (SELECT COUNT(*) FROM information_schema.EVENTS WHERE EVENT_SCHEMA = DATABASE()) AS count`,
    )
    objectCount = Number(row.count)
  } finally {
    await connection.end()
  }
  if (objectCount !== 0) throw new Error(`Target ${config.database} is not empty (${objectCount} objects). Import refused.`)

  const sslMode = databaseSslMode(process.env)
  let sslOptions = `ssl-mode=${sslMode === 'required' ? 'VERIFY_IDENTITY' : 'DISABLED'}\n`
  if (sslMode === 'required') {
    const inlinePem = process.env.DB_SSL_CA_PEM?.replace(/\\n/g, '\n')
    if (inlinePem) {
      writeFileSync(ca, inlinePem, { mode: 0o600 })
      sslOptions += `ssl-ca=${ca}\n`
    } else if (process.env.DB_SSL_CA) {
      sslOptions += `ssl-ca=${resolve(process.env.DB_SSL_CA)}\n`
    }
  }
  writeFileSync(
    cnf,
    `[client]\nhost=${optionValue(config.host)}\nport=${config.port}\nuser=${optionValue(config.user)}\npassword=${optionValue(config.password)}\n${sslOptions}default-character-set=utf8mb4\n`,
    { mode: 0o600 },
  )

  const input = resolve(dump).toLowerCase().endsWith('.gz')
    ? createReadStream(resolve(dump)).pipe(createGunzip())
    : createReadStream(resolve(dump), 'utf8')
  const output = createWriteStream(filtered, { mode: 0o600 })
  let dropped = 0
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    if (/^DROP (TABLE|VIEW|DATABASE)/i.test(line)) {
      dropped += 1
      continue
    }
    if (!output.write(`${line}\n`)) await once(output, 'drain')
  }
  await new Promise((resolveEnd, rejectEnd) => {
    output.once('error', rejectEnd)
    output.end(resolveEnd)
  })
  console.log(`Stripped ${dropped} DROP statements`)

  const dumpHandle = openSync(filtered, 'r')
  let result
  try {
    result = spawnSync(mysqlExe, [`--defaults-extra-file=${cnf}`, config.database], {
      stdio: [dumpHandle, 'inherit', 'ignore'],
      encoding: 'utf8',
    })
  } finally {
    closeSync(dumpHandle)
  }
  if (result.error) throw new Error(`MySQL import client failed to start: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`MySQL import failed with status ${result.status ?? 'unknown'}`)
  console.log('Import completed successfully')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
