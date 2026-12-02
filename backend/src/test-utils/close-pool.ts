import { after } from 'node:test'
import { pool } from '../db/pool.js'

after(async () => {
  await pool.end()
})
