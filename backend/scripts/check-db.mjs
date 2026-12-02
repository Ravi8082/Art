// Read-only inspection of a MySQL database. Uses the same DB_* variables and TLS modes as the backend.
// Usage (from backend/): node scripts/check-db.mjs [--counts]
import 'dotenv/config'
import mysql from 'mysql2/promise'
import { databaseConnectionOptions } from './db-connection.mjs'

const options = databaseConnectionOptions(process.env)
const conn = await mysql.createConnection(options)
const quoteId = (value) => `\`${String(value).replaceAll('`', '``')}\``
try {
  await conn.query('SET SESSION TRANSACTION READ ONLY')
  const [[info]] = await conn.query('SELECT VERSION() AS version, DATABASE() AS db')
  console.log(`Connected: MySQL ${info.version}, database ${info.db}, TLS ${options.ssl ? 'on (verified)' : 'off'}`)
  const [tables] = await conn.query(
    "SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME")
  console.log(`Objects in database: ${tables.length}`)
  for (const t of tables) {
    let count = ''
    if (process.argv.includes('--counts') && t.type === 'BASE TABLE') {
      const [[row]] = await conn.query(`SELECT COUNT(*) AS c FROM ${quoteId(t.name)}`)
      count = `  rows=${row.c}`
    }
    console.log(`  ${t.name} (${t.type})${count}`)
  }
} finally { await conn.end() }
