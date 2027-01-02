import { join, resolve } from 'node:path'

import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

/**
 * `eslint.config.mjs` builds one block per owner out of its `OWNED` table, and
 * flat config replaces a rule's options per block. So what a file is linted
 * with is not what the table lists, and this asks ESLint instead of reading
 * the config's text.
 */

const ROOT = resolve(__dirname, '../..')
const eslint = new ESLint({ cwd: ROOT })

/** One rule's reports, plus anything ESLint itself raised: a parse failure, an unused directive. */
const reports = async (rule: string, code: string, path: string) => {
  const [result] = await eslint.lintText(code, { filePath: join(ROOT, path) })

  return result.messages.filter(({ ruleId }) => ruleId === rule || !ruleId)
}

/**
 * What `no-restricted-globals` actually bans in a file, as ESLint resolved it:
 * the rule's options, flattened to the global names they name.
 */
const bannedGlobals = async (path: string): Promise<string[]> => {
  const config = await eslint.calculateConfigForFile(join(ROOT, path))
  const [, ...entries] = (config?.rules?.['no-restricted-globals'] ?? []) as unknown[]

  return entries.map((entry) =>
    typeof entry === 'string' ? entry : (entry as { name: string }).name,
  )
}

const IMPORTS = 'no-restricted-imports'
const JOSE = "import { SignJWT } from 'jose'\n\nexport default SignJWT\n"
const S3 = "import { S3Client } from '@aws-sdk/client-s3'\n\nexport default S3Client\n"
const ASCII_SLUG = "import asciiSlugify from 'slugify'\n\nexport default asciiSlugify\n"
const HOUSE_SLUG = "import { slugify } from '@/fields/slugify'\n\nexport default slugify\n"
const LUCIDE = "import { Mail } from 'lucide-react'\n\nexport default Mail\n"
const JOB_PART = "import { isDue } from '@/jobs/Digests/buildDigest'\n\nexport default isDue\n"

describe('a package with one owner', () => {
  it.each([
    [JOSE, 'src/collections/Probe/probe.ts', '@/lib/utilities/signedToken'],
    [S3, 'src/lib/probe/probe.ts', 'src/plugins/storage'],
    [ASCII_SLUG, 'src/fields/probe.ts', '@/fields/slugify'],
    [JOB_PART, 'src/lib/probe/probe.ts', 'src/lib'],
  ])('is refused at a call site, naming the owner', async (code, path, owner) => {
    const [problem, ...rest] = await reports(IMPORTS, code, path)

    expect(rest).toEqual([])
    expect(problem?.message).toContain(owner)
  })

  it.each([
    [JOSE, 'src/plugins/login/token.ts'],
    [S3, 'src/plugins/storage/probe.ts'],
    [JOB_PART, 'src/jobs/Digests/SendDigests.ts'],
    // A spec may import what its subject wraps.
    [JOSE, 'tests/unit/probe.spec.ts'],
    [JOB_PART, 'tests/unit/probe.spec.ts'],
  ])('passes in its owner', async (code, path) => {
    expect(await reports(IMPORTS, code, path)).toEqual([])
  })

  it('keeps every other ban in an owner', async () => {
    expect(await reports(IMPORTS, S3, 'src/plugins/login/token.ts')).toHaveLength(1)
  })

  it('lets a file inside an owning directory own a second package', async () => {
    const path = 'src/plugins/storage/filenameUtils.ts'

    expect(await reports(IMPORTS, S3, path)).toEqual([])
    expect(await reports(IMPORTS, ASCII_SLUG, path)).toEqual([])
  })

  // `name` and not a `group` pattern, which would match this specifier's last segment.
  it('leaves the house slugifier importable', async () => {
    expect(await reports(IMPORTS, HOUSE_SLUG, 'src/collections/Probe/probe.ts')).toEqual([])
  })
})

describe('an icon component in an email', () => {
  it('is refused under src/emails, and nowhere else', async () => {
    expect(await reports(IMPORTS, LUCIDE, 'src/emails/Probe.tsx')).toHaveLength(1)
    expect(await reports(IMPORTS, LUCIDE, 'src/components/admin/Probe.tsx')).toEqual([])
  })

  it('still refuses an owned package there', async () => {
    expect(await reports(IMPORTS, JOSE, 'src/emails/Probe.tsx')).toHaveLength(1)
  })
})

describe('no-restricted-syntax', () => {
  const SYNTAX = 'no-restricted-syntax'
  const COLUMN = "export const field = { name: 'x', type: 'json', jsonSchema: {} }\n"
  const HOOK = 'export const hook = ({ jsonSchema }: { jsonSchema: object }) => jsonSchema\n'
  const REFINE = "import { z } from 'zod'\n\nexport const S = z.string().refine(() => true)\n"

  it('refuses a hand-built jsonSchema in shipped code only', async () => {
    expect(await reports(SYNTAX, COLUMN, 'src/collections/Probe/probe.ts')).toHaveLength(1)
    expect(await reports(SYNTAX, COLUMN, 'src/fields/jsonField.ts')).toEqual([])
    expect(await reports(SYNTAX, COLUMN, 'tests/unit/probe.spec.ts')).toEqual([])
  })

  it('leaves a destructured jsonSchema alone', async () => {
    expect(await reports(SYNTAX, HOOK, 'src/plugins/probe/probe.ts')).toEqual([])
  })

  it.each([
    'src/collections/Probe/probe.ts',
    'src/fields/jsonField.ts',
    'tests/unit/probe.spec.ts',
  ])('refuses a Zod .refine in %s', async (path) => {
    expect(await reports(SYNTAX, REFINE, path)).toHaveLength(1)
  })

  // Pins the ⚠ in `eslint.config.mjs`: a report at the head of the chain would
  // leave this directive unused and the call reported.
  it('is suppressed by a disable above the .refine, not above its chain', async () => {
    const code =
      "import { z } from 'zod'\n\nexport const S = z\n  .string()\n" +
      '  // eslint-disable-next-line no-restricted-syntax -- a reason\n  .refine(() => true)\n'

    expect(await reports(SYNTAX, code, 'src/lib/probe/probe.ts')).toEqual([])
  })

  it.each(['email', 'url', 'uuid', 'date', 'datetime'])(
    'refuses z.string().%s() for the top-level parser',
    async (format) => {
      const code = `import { z } from 'zod'\n\nexport const S = z.string().${format}()\n`
      const [problem, ...rest] = await reports(SYNTAX, code, 'src/lib/probe/probe.ts')

      expect(problem?.message).toContain('deprecates')
      expect(rest).toEqual([])
    },
  )

  it.each([
    ['a format after a trim, which has no top-level form', 'z.string().trim().email()'],
    ['the top-level parser', 'z.email()'],
    ['a format on z.iso', 'z.iso.date()'],
  ])('leaves %s alone', async (_name, schema) => {
    const code = `import { z } from 'zod'\n\nexport const S = ${schema}\n`

    expect(await reports(SYNTAX, code, 'src/lib/probe/probe.ts')).toEqual([])
  })
})

/** #1390: the id form bases the write on a manager's pending draft. */
describe('an event update by id', () => {
  const SYNTAX = 'no-restricted-syntax'
  const update = (body: string) =>
    "import type { Payload } from 'payload'\n\n" +
    `export const write = (payload: Payload, id: number) => payload.update({ ${body} })\n`

  const BY_ID = update("collection: 'events', id, data: { nextCheckAt: null }")

  it('is refused in shipped code, naming the helper', async () => {
    const [problem, ...rest] = await reports(SYNTAX, BY_ID, 'src/jobs/Probe/probe.ts')

    expect(rest).toEqual([])
    expect(problem?.message).toContain('updateEventWithoutPublishing')
  })

  // Every shipped block restates the rule, so none of them drops this ban.
  it('is refused in the one file with a block of its own', async () => {
    expect(await reports(SYNTAX, BY_ID, 'src/fields/jsonField.ts')).toHaveLength(1)
  })

  // `updateByID` reads the latest version whatever `draft` says, so only the
  // spelling that means "the draft row" may pass.
  it('is refused where `draft` is anything but a literal true', async () => {
    const code = update("collection: 'events', id, draft: false, data")

    expect(await reports(SYNTAX, code, 'src/jobs/Probe/probe.ts')).toHaveLength(1)
  })

  it.each([
    ['a draft save', update("collection: 'events', id, draft: true, data")],
    ['the where form the helper takes', update("collection: 'events', where, data")],
    ['another collection', update("collection: 'regions', id, data")],
  ])('leaves %s alone', async (_name, code) => {
    expect(await reports(SYNTAX, code, 'src/jobs/Probe/probe.ts')).toEqual([])
  })

  // A spec seeds and asserts through this form on purpose.
  it('leaves a spec alone', async () => {
    expect(await reports(SYNTAX, BY_ID, 'tests/int/probe.int.spec.ts')).toEqual([])
  })
})

describe('no-restricted-properties', () => {
  const PROPERTIES = 'no-restricted-properties'
  const OFFSET = 'export const offset = (date: Date) => date.getTimezoneOffset()\n'
  const LOGIN =
    "import type { Payload } from 'payload'\n\nexport const signIn = (payload: Payload) =>\n" +
    "  payload.login({ collection: 'managers', data: { email: 'a@example.com', password: 'x' } })\n"

  it.each(['src/lib/probe/probe.ts', 'tests/unit/probe.spec.ts'])(
    'refuses offset arithmetic on a Date in %s',
    async (path) => {
      expect(await reports(PROPERTIES, OFFSET, path)).toHaveLength(1)
    },
  )

  it('refuses payload.login under tests/', async () => {
    const [problem] = await reports(PROPERTIES, LOGIN, 'tests/int/probe.int.spec.ts')

    expect(problem?.message).toContain('createSession')
  })
})

describe('an environment value on the server', () => {
  const PROPERTIES = 'no-restricted-properties'
  const READ = 'export const key = process.env.PAYLOAD_SECRET\n'

  it('is refused at an ordinary call site, naming serverEnv', async () => {
    const [problem, ...rest] = await reports(PROPERTIES, READ, 'src/lib/probe/probe.ts')

    expect(rest).toEqual([])
    expect(problem?.message).toContain('serverEnv')
  })

  it.each([
    // The schema itself, and the platform reads beside it.
    'src/lib/env/server.ts',
    // Edge-bundled, so it can pull in no zod parse.
    'src/middleware.ts',
    // Runs before the server parse is safe to depend on.
    'src/payload.config.ts',
    // A browser read, which Next substitutes only as a literal (#760).
    'src/lib/logger/clientLogger.ts',
    // An ad-hoc tracing flag declared in no schema.
    'src/app/(payload)/api/seed/[script]/route.ts',
  ])('passes in its owner, %s', async (path) => {
    expect(await reports(PROPERTIES, READ, path)).toEqual([])
  })

  /** A spec stubs the environment it is testing; `tests/` is outside the ban. */
  it('leaves a spec alone', async () => {
    expect(await reports(PROPERTIES, READ, 'tests/unit/probe.spec.ts')).toEqual([])
  })
})

describe('a date or time shown to a person', () => {
  const PROPERTIES = 'no-restricted-properties'
  const INTL = "export const when = (d: Date) => new Intl.DateTimeFormat('en-GB').format(d)\n"
  const LOCALE = "export const when = (d: Date) => d.toLocaleString('en-GB')\n"

  /** All three spellings, or the ban is on the wording and not on the thing. */
  it.each(['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'])(
    'refuses d.%s() at a call site',
    async (method) => {
      const code = `export const when = (d: Date) => d.${method}('en-GB')\n`

      expect(await reports(PROPERTIES, code, 'src/lib/probe/probe.ts')).toHaveLength(1)
    },
  )

  /** A method name carries no receiver, so this ban lands on Number and Array too. */
  it('names the number formatter when the receiver is a number', async () => {
    const code = "export const count = (n: number) => n.toLocaleString('en-GB')\n"
    const [problem] = await reports(PROPERTIES, code, 'src/lib/probe/probe.ts')

    expect(problem?.message).toContain('Intl.NumberFormat')
  })

  it.each([
    [INTL, 'src/components/admin/Probe/Probe.tsx'],
    [LOCALE, 'src/lib/probe/probe.ts'],
  ])('is refused at a call site, naming the owner', async (code, path) => {
    const [problem, ...rest] = await reports(PROPERTIES, code, path)

    expect(rest).toEqual([])
    expect(problem?.message).toContain('@/lib/datetime')
  })

  it.each([
    [INTL, 'src/lib/datetime/index.ts'],
    // Per-recipient locale and the event's own zone.
    [INTL, 'src/lib/notifications/registrationDetails.ts'],
    [LOCALE, 'src/lib/datetime/index.ts'],
    // A distance in kilometres, not a date.
    [LOCALE, 'src/plugins/eventImport/locate.ts'],
  ])('passes in its owner', async (code, path) => {
    expect(await reports(PROPERTIES, code, path)).toEqual([])
  })

  /** Each owns one of the two spellings and is still refused the other. */
  it.each([
    [INTL, 'src/plugins/eventImport/locate.ts'],
    [LOCALE, 'src/lib/notifications/registrationDetails.ts'],
  ])('keeps the other spelling banned in an owner', async (code, path) => {
    expect(await reports(PROPERTIES, code, path)).toHaveLength(1)
  })
})

describe("an admin component's own API call", () => {
  const GLOBALS = 'no-restricted-globals'
  const FETCH = "export const read = () => fetch('/api/managers/me')\n"

  it('is refused in an admin component, naming the helper', async () => {
    const [problem, ...rest] = await reports(GLOBALS, FETCH, 'src/components/admin/Probe.tsx')

    expect(rest).toEqual([])
    expect(problem?.message).toContain('payloadApi')
  })

  it('passes in the helper that owns it', async () => {
    expect(await reports(GLOBALS, FETCH, 'src/components/admin/helpers/payloadApi.ts')).toEqual([])
  })

  /**
   * Server code calls another service directly — the ban is the admin panel's
   * alone, because only there is an `/api` read a request to this same app.
   */
  it.each(['src/lib/probe/probe.ts', 'src/plugins/probe/probe.ts'])(
    'leaves %s alone',
    async (path) => {
      expect(await reports(GLOBALS, FETCH, path)).toEqual([])
    },
  )

  /**
   * Pins the ⚠ in `eslint.config.mjs`: this block restates
   * `no-restricted-globals` alone, so an admin file owning another ban keeps
   * both — restating `shipped()` here would cancel the one below.
   */
  it('still refuses fetch in an admin file that owns a different ban', async () => {
    const path = 'src/components/admin/EventImport/scheduleSummary.ts'
    const locale = "export const when = (d: Date) => d.toLocaleString('en-GB')\n"

    expect(await reports(GLOBALS, FETCH, path)).toHaveLength(1)
    expect(await reports('no-restricted-properties', locale, path)).toEqual([])
  })

  /**
   * The other half of that trade: restating the rule REPLACES its options, so
   * the first `globals` row added to `OWNED` would reach every file under
   * `src/` except an admin component, silently. This fails that day.
   */
  it('carries every src-wide globals ban into an admin component', async () => {
    const shared = await bannedGlobals('src/lib/probe/probe.ts')
    const admin = await bannedGlobals('src/components/admin/Probe.tsx')

    expect(shared.every((entry) => admin.includes(entry))).toBe(true)
  })
})

describe('a log line', () => {
  const CONSOLE = "export const say = () => console.warn('x')\n"

  it('is refused in shipped code', async () => {
    const [problem, ...rest] = await reports('no-console', CONSOLE, 'src/lib/probe/probe.ts')

    expect(rest).toEqual([])
    expect(problem?.message).toContain('console')
  })

  it.each([
    // The loggers themselves.
    'src/lib/logger/clientLogger.ts',
    // Environment validation failed, so nothing downstream exists yet.
    'src/lib/env/server.ts',
    // Its branch is "Sentry is not listening", and clientLogger always captures.
    'src/components/ErrorBoundary.tsx',
    // The catch is around the getPayload() that would supply the logger.
    'src/app/(payload)/api/health/route.ts',
  ])('passes in its owner, %s', async (path) => {
    expect(await reports('no-console', CONSOLE, path)).toEqual([])
  })

  /** The dead `src/lib/logger.ts` block this replaced matched no file at all. */
  it('does not exempt a file beside the loggers', async () => {
    expect(await reports('no-console', CONSOLE, 'src/lib/logger.ts')).toHaveLength(1)
  })
})
