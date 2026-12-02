export type UtcSessionConnection = {
  query(sql: string, callback: (error: Error | null) => void): unknown
  destroy(): void
}

export function initializeUtcSession(
  connection: UtcSessionConnection,
  onError: (error: Error) => void,
) {
  connection.query("SET time_zone = '+00:00'", (error) => {
    if (!error) return
    onError(error)
    connection.destroy()
  })
}
