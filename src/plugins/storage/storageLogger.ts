import { createWorkerSafeLogger } from '@/lib/logger/workerSafeLogger'

/**
 * Storage adapters are built before Payload initializes, and their delete and
 * static handlers run with no `req`, so `req.payload.logger` is unreachable.
 * The `info` default avoids reading `serverEnv`, keeping this module light
 * enough for `scripts/cleanup-preview-assets.ts`, which imports it indirectly.
 */
interface StorageLogger {
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
}

export const storageLogger = createWorkerSafeLogger('info', {
  module: 'storage',
}) as unknown as StorageLogger
