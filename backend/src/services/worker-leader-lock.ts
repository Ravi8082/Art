export type WorkerLockConnection = {
  query: (sql: string, parameters?: unknown[]) => Promise<any>
}

export async function acquireWorkerLeaderLock(connection: WorkerLockConnection, name: string) {
  const [rows] = await connection.query('SELECT GET_LOCK(?, 0) acquired', [name])
  return Number(rows[0]?.acquired) === 1
}

export async function isWorkerLeader(connection: WorkerLockConnection, name: string) {
  const [rows] = await connection.query(
    'SELECT IS_USED_LOCK(?) = CONNECTION_ID() isLeader',
    [name],
  )
  return Number(rows[0]?.isLeader) === 1
}

export async function releaseWorkerLeaderLock(connection: WorkerLockConnection, name: string) {
  await connection.query('SELECT RELEASE_LOCK(?) released', [name])
}
