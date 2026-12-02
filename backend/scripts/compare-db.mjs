// Read-only source/destination verification. Run with writes frozen for a stable comparison.
// Usage (from backend/): node scripts/compare-db.mjs <source-env-file> <destination-env-file>
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import dotenv from 'dotenv'
import mysql from 'mysql2/promise'
import { databaseConnectionOptions } from './db-connection.mjs'

const [sourceFile, destinationFile] = process.argv.slice(2)
if (!sourceFile || !destinationFile) {
  console.error('Usage: node scripts/compare-db.mjs <source-env-file> <destination-env-file>')
  process.exit(2)
}

const load = (file) => dotenv.parse(readFileSync(resolve(file)))
const quoteId = (value) => `\`${String(value).replaceAll('`', '``')}\``
const source = await mysql.createConnection(databaseConnectionOptions(load(sourceFile)))
let destination

async function snapshot(connection) {
  await connection.query('SET SESSION TRANSACTION READ ONLY')
  const [objects] = await connection.query(
    'SELECT TABLE_NAME AS name, TABLE_TYPE AS type, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME',
  )
  const counts = {}
  for (const object of objects) {
    if (object.type !== 'BASE TABLE') continue
    const [[row]] = await connection.query(`SELECT COUNT(*) AS count FROM ${quoteId(object.name)}`)
    counts[object.name] = String(row.count)
  }

  const [columns] = await connection.query(
    `SELECT TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA,
            CHARACTER_SET_NAME, COLLATION_NAME, GENERATION_EXPRESSION
     FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
     ORDER BY TABLE_NAME, ORDINAL_POSITION`,
  )
  const [indexes] = await connection.query(
    `SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, COLLATION, SUB_PART, INDEX_TYPE
     FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
     ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
  )
  const [constraints] = await connection.query(
    `SELECT tc.TABLE_NAME, tc.CONSTRAINT_NAME, tc.CONSTRAINT_TYPE, cc.CHECK_CLAUSE
     FROM information_schema.TABLE_CONSTRAINTS tc
     LEFT JOIN information_schema.CHECK_CONSTRAINTS cc
       ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
     WHERE tc.TABLE_SCHEMA = DATABASE()
     ORDER BY tc.TABLE_NAME, tc.CONSTRAINT_NAME`,
  )
  const [foreignKeys] = await connection.query(
    `SELECT k.TABLE_NAME, k.CONSTRAINT_NAME, k.COLUMN_NAME, k.ORDINAL_POSITION,
            k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.UPDATE_RULE, r.DELETE_RULE
     FROM information_schema.KEY_COLUMN_USAGE k
     JOIN information_schema.REFERENTIAL_CONSTRAINTS r
       ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      AND r.TABLE_NAME = k.TABLE_NAME
     WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IS NOT NULL
     ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`,
  )
  const [views] = await connection.query(
    `SELECT TABLE_NAME, VIEW_DEFINITION, CHECK_OPTION, IS_UPDATABLE, SECURITY_TYPE
     FROM information_schema.VIEWS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME`,
  )
  const [triggers] = await connection.query(
    `SELECT TRIGGER_NAME, EVENT_MANIPULATION, EVENT_OBJECT_TABLE, ACTION_ORDER, ACTION_STATEMENT, ACTION_TIMING
     FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
     ORDER BY EVENT_OBJECT_TABLE, ACTION_TIMING, EVENT_MANIPULATION, ACTION_ORDER`,
  )
  const [routines] = await connection.query(
    `SELECT ROUTINE_NAME, ROUTINE_TYPE, DATA_TYPE, ROUTINE_DEFINITION, SQL_DATA_ACCESS, IS_DETERMINISTIC, SECURITY_TYPE
     FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE()
     ORDER BY ROUTINE_TYPE, ROUTINE_NAME`,
  )
  const [events] = await connection.query(
    `SELECT EVENT_NAME, EVENT_TYPE, EXECUTE_AT, INTERVAL_VALUE, INTERVAL_FIELD, STATUS, EVENT_DEFINITION
     FROM information_schema.EVENTS WHERE EVENT_SCHEMA = DATABASE() ORDER BY EVENT_NAME`,
  )

  const grouped = new Map()
  for (const key of foreignKeys) {
    const groupId = `${key.TABLE_NAME}\0${key.CONSTRAINT_NAME}`
    const group = grouped.get(groupId) ?? []
    group.push(key)
    grouped.set(groupId, group)
  }
  let orphanReferences = 0n
  for (const keys of grouped.values()) {
    const child = quoteId(keys[0].TABLE_NAME)
    const parent = quoteId(keys[0].REFERENCED_TABLE_NAME)
    const joins = keys.map((key) => `c.${quoteId(key.COLUMN_NAME)} = p.${quoteId(key.REFERENCED_COLUMN_NAME)}`).join(' AND ')
    const requiredValues = keys.map((key) => `c.${quoteId(key.COLUMN_NAME)} IS NOT NULL`).join(' AND ')
    const [[row]] = await connection.query(
      `SELECT COUNT(*) AS count FROM ${child} c LEFT JOIN ${parent} p ON ${joins}
       WHERE ${requiredValues} AND p.${quoteId(keys[0].REFERENCED_COLUMN_NAME)} IS NULL`,
    )
    orphanReferences += BigInt(row.count)
  }

  const appliedMigrations = Object.hasOwn(counts, 'schema_migrations')
    ? (await connection.query('SELECT name FROM schema_migrations ORDER BY name'))[0].map((row) => row.name)
    : []

  return {
    objects,
    counts,
    columns,
    indexes,
    constraints,
    foreignKeys,
    views,
    triggers,
    routines,
    events,
    appliedMigrations,
    orphanReferences,
  }
}

function same(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

try {
  destination = await mysql.createConnection(databaseConnectionOptions(load(destinationFile)))
  const sourceSnapshot = await snapshot(source)
  const destinationSnapshot = await snapshot(destination)
  const tableNames = [...new Set([...Object.keys(sourceSnapshot.counts), ...Object.keys(destinationSnapshot.counts)])].sort()
  let rowCountDifferences = 0
  for (const name of tableNames) {
    const from = sourceSnapshot.counts[name]
    const to = destinationSnapshot.counts[name]
    if (from !== to) {
      rowCountDifferences += 1
      console.log(`ROW DIFF ${name}: source=${from ?? 'missing'} destination=${to ?? 'missing'}`)
    }
  }

  const objectMatch = same(sourceSnapshot.objects, destinationSnapshot.objects)
  const columnMatch = same(sourceSnapshot.columns, destinationSnapshot.columns)
  const indexMatch = same(sourceSnapshot.indexes, destinationSnapshot.indexes)
  const constraintMatch = same(sourceSnapshot.constraints, destinationSnapshot.constraints)
  const foreignKeyMatch = same(sourceSnapshot.foreignKeys, destinationSnapshot.foreignKeys)
  const migrationMatch = same(sourceSnapshot.appliedMigrations, destinationSnapshot.appliedMigrations)
  const viewMatch = same(sourceSnapshot.views, destinationSnapshot.views)
  const triggerMatch = same(sourceSnapshot.triggers, destinationSnapshot.triggers)
  const routineMatch = same(sourceSnapshot.routines, destinationSnapshot.routines)
  const eventMatch = same(sourceSnapshot.events, destinationSnapshot.events)
  const schemaMatch = objectMatch && columnMatch && indexMatch && constraintMatch && foreignKeyMatch &&
    migrationMatch && viewMatch && triggerMatch && routineMatch && eventMatch
  const relationshipsMatch = sourceSnapshot.orphanReferences === 0n && destinationSnapshot.orphanReferences === 0n

  console.log(`tables: source=${Object.keys(sourceSnapshot.counts).length} destination=${Object.keys(destinationSnapshot.counts).length}`)
  console.log(`total rows: source=${Object.values(sourceSnapshot.counts).reduce((sum, count) => sum + BigInt(count), 0n)} destination=${Object.values(destinationSnapshot.counts).reduce((sum, count) => sum + BigInt(count), 0n)}`)
  console.log(`schema objects=${objectMatch ? 'match' : 'DIFF'} columns=${columnMatch ? 'match' : 'DIFF'} indexes=${indexMatch ? 'match' : 'DIFF'} constraints=${constraintMatch ? 'match' : 'DIFF'} foreignKeys=${foreignKeyMatch ? 'match' : 'DIFF'} migrations=${migrationMatch ? 'match' : 'DIFF'}`)
  console.log(`views=${viewMatch ? 'match' : 'DIFF'} triggers=${triggerMatch ? 'match' : 'DIFF'} routines=${routineMatch ? 'match' : 'DIFF'} events=${eventMatch ? 'match' : 'DIFF'}`)
  console.log(`orphan references: source=${sourceSnapshot.orphanReferences} destination=${destinationSnapshot.orphanReferences}`)
  console.log(`row-count differences: ${rowCountDifferences}`)
  if (!schemaMatch || !relationshipsMatch || rowCountDifferences > 0) process.exitCode = 1
} finally {
  await Promise.all([source.end(), destination?.end()])
}
