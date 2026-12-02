export type QueryMetrics = {
  queries: number
  errors: number
  slowQueries: number
  totalDurationMs: number
  maxDurationMs: number
}

export type SlowQueryRecord = {
  operation: string
  durationMs: number
  failed: boolean
}

export async function trackDatabaseQuery<T>(
  metrics: QueryMetrics,
  operation: string,
  slowQueryMs: number,
  run: () => Promise<T>,
  onSlow: (record: SlowQueryRecord) => void,
): Promise<T> {
  const startedAt = process.hrtime.bigint()
  let failed = false
  try {
    return await run()
  } catch (error) {
    failed = true
    throw error
  } finally {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000
    metrics.queries += 1
    if (failed) metrics.errors += 1
    metrics.totalDurationMs += durationMs
    metrics.maxDurationMs = Math.max(metrics.maxDurationMs, durationMs)
    if (durationMs >= slowQueryMs) {
      metrics.slowQueries += 1
      onSlow({
        operation,
        durationMs: Math.round(durationMs * 100) / 100,
        failed,
      })
    }
  }
}
