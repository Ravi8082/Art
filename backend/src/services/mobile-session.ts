import crypto from 'node:crypto'
import type { PoolConnection } from 'mysql2/promise'
import { pool, withTransaction } from '../db/pool.js'
import { hashMobileRefreshToken, issueMobileAccessToken, newMobileRefreshToken } from './mobile-tokens.js'

export { hashMobileRefreshToken, issueMobileAccessToken, newMobileRefreshToken } from './mobile-tokens.js'

const refreshLifetimeMs = 30 * 24 * 60 * 60 * 1000

function makeTokenPair(userId: string, sessionVersion: number) {
  return {
    accessToken: issueMobileAccessToken(userId, sessionVersion),
    refreshToken: newMobileRefreshToken(),
    expiresIn: 15 * 60,
  }
}

async function insertRefreshSession(
  connection: PoolConnection,
  userId: string,
  refreshToken: string,
) {
  const expiresAt = new Date(Date.now() + refreshLifetimeMs)
  await connection.query(
    'INSERT INTO refresh_sessions(id,user_id,token_hash,expires_at) VALUES (?,?,?,?)',
    [crypto.randomUUID(), userId, hashMobileRefreshToken(refreshToken), expiresAt],
  )
}

export async function createMobileSession(userId: string, sessionVersion: number) {
  const tokens = makeTokenPair(userId, sessionVersion)
  await withTransaction(async (connection) => {
    await insertRefreshSession(connection, userId, tokens.refreshToken)
  })
  return tokens
}

export async function rotateMobileSession(refreshToken: string) {
  const tokenHash = hashMobileRefreshToken(refreshToken)
  return withTransaction(async (connection) => {
    const [sessions] = await connection.query<any[]>(
      `SELECT session.id,session.user_id userId,session.expires_at expiresAt,
          session.revoked_at revokedAt,account.status,account.session_version sessionVersion
       FROM refresh_sessions session
       JOIN users account ON account.id=session.user_id
       WHERE session.token_hash=?
       FOR UPDATE`,
      [tokenHash],
    )
    const session = sessions[0]
    if (!session) return null

    if (session.revokedAt) {
      await connection.query(
        'UPDATE refresh_sessions SET revoked_at=NOW() WHERE user_id=? AND revoked_at IS NULL',
        [session.userId],
      )
      return null
    }

    const isExpired = new Date(session.expiresAt).getTime() <= Date.now()
    if (session.status !== 'ACTIVE' || isExpired) {
      await connection.query('UPDATE refresh_sessions SET revoked_at=NOW() WHERE id=?', [session.id])
      return null
    }

    await connection.query('UPDATE refresh_sessions SET revoked_at=NOW() WHERE id=?', [session.id])
    const tokens = makeTokenPair(session.userId, Number(session.sessionVersion))
    await insertRefreshSession(connection, session.userId, tokens.refreshToken)
    return tokens
  })
}

type SessionRevocationConnection = {
  query: (sql: string, parameters?: unknown[]) => Promise<any>
}

export async function revokeMobileSessionOnConnection(
  connection: SessionRevocationConnection,
  userId: string,
  installationId: string,
  refreshToken?: string,
) {
  if (refreshToken) {
    const [sessions] = await connection.query(
      'SELECT id,user_id userId FROM refresh_sessions WHERE token_hash=? FOR UPDATE',
      [hashMobileRefreshToken(refreshToken)],
    )
    const session = sessions[0]
    if (session?.userId === userId) {
      await connection.query(
        'UPDATE refresh_sessions SET revoked_at=UTC_TIMESTAMP() WHERE id=? AND revoked_at IS NULL',
        [session.id],
      )
    }
  }

  await connection.query(
    `UPDATE push_deliveries d
     JOIN push_devices p ON p.id=d.device_id
     SET d.status='FAILED',d.claim_token=NULL,d.locked_until=NULL,
         d.last_error='Push device was signed out'
     WHERE p.user_id=? AND p.installation_id=? AND d.status IN ('QUEUED','SENDING','ACCEPTED')`,
    [userId, installationId],
  )
  await connection.query(
    'UPDATE push_devices SET active=0 WHERE user_id=? AND installation_id=?',
    [userId, installationId],
  )
}

export async function revokeMobileSession(userId: string, installationId: string, refreshToken?: string) {
  await withTransaction((connection) =>
    revokeMobileSessionOnConnection(connection, userId, installationId, refreshToken),
  )
}
