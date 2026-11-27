import { logger } from '@/lib/logger'

export async function forEachIsolated<T>(items: T[], event: string, key: (item: T) => string, fn: (item: T) => Promise<void>): Promise<number> {
  let failures = 0
  for (const item of items) {
    try {
      await fn(item)
    } catch (error) {
      failures++
      logger.error(event, { item: key(item), error })
    }
  }
  return failures
}

export async function isolatedStep<T>(job: string, step: string, fn: () => Promise<T>): Promise<T | { failed: true }> {
  try {
    return await fn()
  } catch (error) {
    logger.error('job.step_failed', { job, step, error })
    return { failed: true }
  }
}
