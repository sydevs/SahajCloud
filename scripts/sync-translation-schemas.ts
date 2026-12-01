/**
 * Refetches the two translation schemas the sites own, from their `main`.
 *
 * `contractSync.consumers.SahajCloud.command` in sydevs/claude-workflow's
 * `loop-config.json` names this script, so it is what the contract check runs
 * to decide whether a PR's copy is exactly what the producer declares. A key
 * change is authored in the site's repo and lands here as a sync commit; a hand
 * edit to either copy is refused.
 *
 * ⚠ **`raw.githubusercontent.com`, deliberately.** The sibling consumers' sync
 * commands curl the same host for the same reason: it answers without a token,
 * so this runs in CI and in a routine alike, where the GitHub API does not
 * (sydevs/claude-workflow `docs/why.md#a-routine-cannot-reach-the-github-api`).
 *
 * ⚠ **It writes the bytes it receives.** The copies are compared to the
 * producer byte for byte, so reformatting one — even re-indenting valid JSON —
 * is what the check reads as a hand edit.
 *
 * ⚠ **It fetches, and nothing else — no `generate:types` chained on.** The
 * check runs this command up to three times (it re-reads a source that may be
 * cached) and then compares only the copies, so a Payload boot in here would be
 * three boots the check has no use for, and any environmental reason one failed
 * would red a required check as an infrastructure error. `contractSync`'s
 * `generated` key is what names `src/payload-types.ts` as rebuilt from these
 * copies; run `pnpm generate:types` after a sync and commit it beside them.
 *
 * Usage: `pnpm sync:translation-schemas && pnpm generate:types`
 */

import { writeFile } from 'node:fs/promises'
import path from 'node:path'

const RAW = 'https://raw.githubusercontent.com/sydevs'

interface Copy {
  /** Where the producer declares it. */
  source: string
  /** Where this repo keeps the copy, relative to the repo root. */
  target: string
}

const COPIES: Copy[] = [
  {
    source: `${RAW}/SahajAtlasWeb/main/src/config/translations/schema.json`,
    target: 'src/globals/SahajAtlasTranslations/widget.schema.json',
  },
  {
    source: `${RAW}/WeMeditateWeb/main/lib/i18n/schema.json`,
    target: 'src/globals/WeMeditateWebTranslations/translationsSchema.json',
  },
]

async function fetchCopy(url: string): Promise<string> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await fetch(url)
    if (response.ok) return await response.text()
    if (attempt === 3) {
      throw new Error(`${url} answered ${response.status} ${response.statusText}`)
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
  }
  throw new Error(`${url} could not be read`)
}

async function main(): Promise<void> {
  for (const { source, target } of COPIES) {
    const body = await fetchCopy(source)
    // Parsed only to refuse a proxy's error page or a truncated transfer; the
    // bytes written are the ones received.
    JSON.parse(body)
    await writeFile(path.resolve(process.cwd(), target), body)
    console.log(`✓ ${target}`)
  }
}

await main()
