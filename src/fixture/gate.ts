import type { Payload } from 'payload'

import { describeValidationErrors, validationFieldErrors } from '@/lib/utilities/validationFailure'
import { isProductionDeployment } from '@/plugins/storage/previewIsolation'

/**
 * What `/api/health` says about the load. `off` where the loader never runs;
 * `loading` until it ends, which includes the moment before Payload has booted.
 */
export type FixtureStatus = 'failed' | 'loaded' | 'loading' | 'off'

export interface FixtureGateInput {
  isProduction: boolean
  /** `process.env.NEXT_RUNTIME`: set inside the Next server, and nowhere else. */
  nextRuntime: string | undefined
  nextPhase: string | undefined
  nodeEnv: string | undefined
  e2e: boolean
}

/**
 * Whether this process loads the fixture.
 *
 * - **Never production.** Read from Railway's environment name, never
 *   `NODE_ENV`: previews run `NODE_ENV=production`.
 * - **Only inside the Next server.** A script, a seed run or a test boots
 *   Payload too, and a script can point at any database — the break-glass
 *   scripts take production's `DATABASE_URL` off-Railway, where nothing else
 *   would tell it apart from a laptop.
 * - **Never the build, or a test lane.**
 */
export function fixtureGate(input: FixtureGateInput): boolean {
  return (
    !input.isProduction &&
    input.nextRuntime === 'nodejs' &&
    input.nextPhase !== 'phase-production-build' &&
    input.nodeEnv !== 'test' &&
    !input.e2e
  )
}

const fixtureEnabled = (): boolean =>
  fixtureGate({
    isProduction: isProductionDeployment(),
    nextRuntime: process.env.NEXT_RUNTIME,
    nextPhase: process.env.NEXT_PHASE,
    nodeEnv: process.env.NODE_ENV,
    e2e: process.env.E2E_TEST === 'true',
  })

/**
 * A row the load refused, as `/api/health` publishes it. The message, never the
 * error: an error does not serialise, and the route is unauthenticated.
 */
export interface FixtureRefusal {
  slug: string
  /** Null for a global, which has no id. */
  id: number | null
  message: string
}

/**
 * One line for a refused row, its cause first. A refused insert puts the
 * constraint it broke in `cause.message` and spends `message` on the whole
 * statement, so the part a reader needs is not at the front of `message`. A
 * Payload `ValidationError` already names its fields in `message`, so what the
 * appended list adds is each field's own reason.
 */
export function refusalLine(error: unknown): string {
  const e = error as { message?: string; cause?: { message?: string } }
  const fields = describeValidationErrors(validationFieldErrors(error) ?? [])
  return [e.cause?.message, e.message ?? String(error), ...fields]
    .filter((part): part is string => Boolean(part))
    .join(' — ')
}

/**
 * On `globalThis`, because the health route and `onInit` can sit in different
 * server bundles that each hold their own copy of this module.
 *
 * ⚠ **`status` is absent while a boot error is all that is recorded** — see
 * {@link bootForFixture} (#1434).
 */
const state = globalThis as {
  __sahajFixture?: { status?: FixtureStatus; refused: FixtureRefusal[] }
}

export const fixtureStatus = (): FixtureStatus | undefined => state.__sahajFixture?.status

export const fixtureRefusals = (): FixtureRefusal[] => state.__sahajFixture?.refused ?? []

const setFixtureState = (
  status: FixtureStatus | undefined,
  refused: FixtureRefusal[] = [],
): void => {
  state.__sahajFixture = { status, refused }
}

const bootPayload = async (): Promise<unknown> => {
  const [{ getPayload }, { default: config }] = await Promise.all([
    import('payload'),
    import('@payload-config'),
  ])
  return getPayload({ config })
}

/**
 * Boot Payload so `onInit` starts the load, and publish what a failed boot threw.
 *
 * Nothing else can report it: a throw anywhere in `init`, `prodMigrations`
 * included, means `onInit` never runs, so the load never starts and
 * `/api/health` answered `loading` for ever with no cause to read (#1434).
 *
 * ⚠ **The error is recorded with no status.** No status is what lets the next
 * poll re-boot — Payload drops a failed init's cache entry — so writing one
 * here would pin the preview dataless for the process's life.
 */
export async function bootForFixture(boot: () => Promise<unknown> = bootPayload): Promise<void> {
  try {
    await boot()
  } catch (error) {
    // `init` can throw after `onInit` started the load. Clearing the status it
    // set would let the next poll start a second load beside the first.
    if (fixtureStatus()) return
    setFixtureState(undefined, [{ slug: 'payload-boot', id: null, message: refusalLine(error) }])
  }
}

/**
 * What `/api/health` publishes about the load (`src/fixture/AGENTS.md`).
 *
 * The load starts from `onInit`, so a health check finding none yet boots
 * Payload itself: this route is what Railway and CI poll after every deploy,
 * and Payload otherwise boots on first use. Production imports no config here.
 */
export function fixtureHealth(): FixtureStatus {
  if (!fixtureEnabled()) return 'off'
  const status = fixtureStatus()
  if (status) return status
  void bootForFixture()
  return 'loading'
}

/**
 * Start the load in the background and record how it ends. Called from
 * `onInit`, never awaited: the health check answers while it runs. The loader
 * and the fixture's data are imported here, on a server that loads them, so the
 * config's own import graph never carries them.
 */
export function startFixtureLoad(payload: Payload): void {
  if (!fixtureEnabled() || fixtureStatus()) return
  setFixtureState('loading')
  const started = Date.now()

  void import('./load')
    .then(({ loadFixture }) => loadFixture(payload))
    .then((report) => {
      for (const { slug, id, error } of report.errors) {
        const what = id == null ? slug : `${slug} ${id}`
        payload.logger.error({ err: error }, `[fixture] ${what} failed to load`)
      }
      setFixtureState(
        report.errors.length ? 'failed' : 'loaded',
        report.errors.map(({ slug, id, error }) => ({
          slug,
          id,
          message: refusalLine(error),
        })),
      )
      payload.logger.info(
        `[fixture] ${report.errors.length ? 'FAILED' : 'loaded'} in ${Date.now() - started} ms: ` +
          `${report.created} created, ${report.updated} updated, ${report.deleted} deleted, ` +
          `${report.unchanged} unchanged, ${report.errors.length} failed`,
      )
    })
    .catch((error: unknown) => {
      payload.logger.error({ err: error }, '[fixture] the load stopped')
      // With no row, `failed` names nothing a cloud reader can act on — the
      // case #1368 fixed for a refused entry and left open here (#1434).
      setFixtureState('failed', [{ slug: 'fixture-load', id: null, message: refusalLine(error) }])
    })
}
