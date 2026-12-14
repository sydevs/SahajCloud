/** Use as the `shouldRetry` predicate for a database operation. */
export function isRetryableError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const msg = error.message.toLowerCase()
  return (
    // PostgreSQL database locking and connection errors
    msg.includes('database is locked') ||
    msg.includes('failed query') ||
    msg.includes('connection refused') ||
    // Network/connection errors
    msg.includes('fetch failed') ||
    msg.includes('other side closed') ||
    msg.includes('socket closed') ||
    msg.includes('network connection lost')
  )
}
