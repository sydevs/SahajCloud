#!/usr/bin/env node
/**
 * Exercise the Cloudflare Browser Rendering integration against real pages — the request
 * shape, the auth, the error mapping — all of which the unit lane stubs out. It calls the
 * same `verifyEmbed()` the nightly job calls, so a green run is evidence about production,
 * and a disputed URL run through it shows what the CMS actually saw.
 *
 * Usage:
 *   pnpm tsx scripts/verify-embed-live.ts --self-test        # all four outcomes, no live site needed
 *   pnpm tsx scripts/verify-embed-live.ts https://sahajayoga.nl/locatelessons/
 *
 * Env: CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_KEY (Browser Rendering). Each URL costs a render.
 */
import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

/**
 * The marker contract from sydevs/SahajAtlasWeb `src/lib/readiness.ts`.
 *
 * `tooSmall: null` is an element the widget measured and found room in. The key has to be here:
 * a mount verification waits for it, so a probe page without one proves the timeout rather than
 * the success path.
 */
const MARKER = { v: 3, routing: 'query', topLevel: true, urlWritable: true, tooSmall: null }

/**
 * A `data:` page that writes the marker from JS after load, the same way the real widget
 * does. Cloudflare can navigate `data:` URLs, so this proves the success path without
 * hosting anything. It is a fair test for one exact reason: the marker never appears in the
 * served markup, so `waitForSelector` must observe the script write it live.
 */
function markerPage(marker: Record<string, unknown> | null): string {
  const write = marker
    ? `<script>setTimeout(function(){document.documentElement.setAttribute(
        'data-sahaj-atlas-ready', JSON.stringify(${JSON.stringify(marker)}))},300)</script>`
    : ''
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><html><head><title>probe</title></head><body>probe${write}</body></html>`,
  )}`
}

async function main(): Promise<void> {
  loadEnvFiles()

  // Imported after dotenv: these modules read `serverEnv`, which validates on access.
  const { verifyEmbed, resultFromRender } = await import('../src/lib/embedVerification/verifyEmbed')
  const { renderPage } = await import('../src/lib/embedVerification/browserRendering')
  const { READY_FIT_SELECTOR } = await import('../src/lib/embedVerification/readinessMarker')

  /**
   * The success case goes one level below `verifyEmbed`, on purpose: it refuses any
   * non-http(s) mount before rendering, which rightly keeps `data:` and `file:` out of the
   * browser, so the probe enters through `renderPage`. The live render, the entity-decoded
   * marker and the classification stay real; only that guard, unit-tested on its own, is not.
   */
  const verifyProbePage = async (url: string) =>
    resultFromRender(url, await renderPage(url, READY_FIT_SELECTOR))

  const args = process.argv.slice(2)
  const selfTest = args.includes('--self-test')

  const cases: { label: string; url: string; expect: string }[] = selfTest
    ? [
        { label: 'widget present', url: markerPage(MARKER), expect: 'verified' },
        { label: 'no widget on the page', url: markerPage(null), expect: 'failed/marker-absent' },
        {
          label: 'dead domain',
          url: 'https://this-domain-does-not-exist-sahaj-9182.example/',
          expect: 'failed/dns',
        },
        { label: 'unparseable mount', url: 'not-a-url', expect: 'failed/http' },
      ]
    : args.filter((a) => !a.startsWith('--')).map((url) => ({ label: url, url, expect: '(live)' }))

  if (cases.length === 0) {
    console.error('Pass one or more URLs, or --self-test.')
    process.exit(1)
  }

  let mismatches = 0

  for (const testCase of cases) {
    const started = Date.now()
    const result = testCase.url.startsWith('data:')
      ? await verifyProbePage(testCase.url)
      : await verifyEmbed(testCase.url)
    const elapsed = `${((Date.now() - started) / 1000).toFixed(1)}s`

    const outcome = result.status === 'verified' ? 'verified' : `${result.status}/${result.reason}`
    const ok = testCase.expect === '(live)' || outcome === testCase.expect
    if (!ok) mismatches++

    console.log(`${ok ? '✓' : '✗'} ${testCase.label}  →  ${outcome}  (${elapsed})`)
    if (result.status === 'verified') {
      const { domain, mount, widgetVersion, tooSmall } = result.embed
      const fit = tooSmall ? ` tooSmall=${tooSmall.width}x${tooSmall.height}` : ''
      console.log(`    domain=${domain} mount=${mount} v=${widgetVersion}${fit}`)
    } else if (result.detail) {
      console.log(`    ${result.detail}`)
    }
    if (!ok) console.log(`    expected ${testCase.expect}`)
  }

  if (mismatches > 0) {
    console.error(`\n${mismatches} case(s) did not classify as expected.`)
    process.exit(1)
  }
  console.log('\nAll cases classified as expected.')
  process.exit(0)
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
