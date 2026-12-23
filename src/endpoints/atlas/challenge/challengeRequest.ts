import { ATLAS_THEMES, type AtlasTheme } from '@/lib/atlas/theme'
import { siteHosts } from '@/lib/clients/site'
import { originOf } from '@/lib/utilities/url'
import { isHostAllowed, normalizeHost } from '@/plugins/usage/originEnforcement'

/** What the frame URL asks for. `parent` is `null` when it is missing or not an http(s) origin. */
export type ChallengeRequest = {
  parent: string | null
  theme: AtlasTheme
  /** Turnstile's own `language` option — `auto`, or a two-letter code with an optional region. */
  language: string
  /** Hand back the handshake and render nothing: the widget's eager availability check. */
  probe: boolean
}

const first = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : Array.isArray(value) ? first(value[0]) : undefined

/**
 * The exact origin a parent named, or `null`. A path, a query, credentials or an opaque `null`
 * origin are all refusals rather than something to trim: the widget sends `location.origin`, and
 * anything else is not the widget.
 */
export function parentOrigin(raw: string | undefined): string | null {
  const origin = originOf(raw)
  if (!origin || !/^https?:\/\//.test(origin)) return null
  return origin === raw ? origin : null
}

/**
 * The frame URL's query, read back. An unknown theme or language falls back rather than refusing:
 * a captcha that will not render is a worse answer than one in the wrong theme.
 */
export function readChallengeRequest(query: Record<string, unknown>): ChallengeRequest {
  const theme = first(query.theme)
  const language = first(query.language) ?? ''

  return {
    parent: parentOrigin(first(query.parent)),
    theme: ATLAS_THEMES.find((known) => known === theme) ?? 'auto',
    language: /^[a-z]{2}(-[a-z]{2})?$/i.test(language) ? language : 'auto',
    probe: first(query.probe) === '1',
  }
}

/**
 * Cloudflare's dummy site keys — `1x…` passes, `2x…` blocks, `3x…` forces a challenge — matched
 * by shape so an unpublished variant counts too. A real key starts `0x`.
 *
 * ⚠ Production refuses one (sydevs/SahajAtlasWeb#259's guard, moved here with the key): the
 * tracked `.env` carries the test pair, and a production service that picked up both halves of
 * it would run a captcha that passes everything, with nothing failing to say so.
 */
export const isTestSiteKey = (key: string): boolean => /^[123]x0{16,}/i.test(key.trim())

/**
 * Our own Cloudflare account's Workers subdomain. Every SahajAtlasWeb and WeMeditateWeb PR
 * preview lands at `<preview>-<worker>.<this>` (`scripts/assert-preview-host.mjs` in
 * sydevs/SahajAtlasWeb holds the same literal, with the account it names).
 */
const WORKERS_PREVIEW_PARENT = '*.contact-c66.workers.dev'

/**
 * Hosts allowed to frame the challenge before any client record is read: the two first-party
 * frontends with every subdomain (each one's design playground), our Workers preview, loopback.
 *
 * ⚠ **Loopback and the preview subdomain are allowed in production on purpose.** This list stops
 * a token reaching a page in somebody else's visitor's browser; neither is one. Loopback runs on
 * the solver's own machine, and a preview is publishable only by someone who already holds both
 * halves of the Turnstile credential.
 *
 * They earn it: loopback keeps `pnpm dev` and `pnpm ladle` working against the production CMS,
 * and a preview keeps `.env`'s `VITE_SAHAJCLOUD_URL`, so it frames THIS service, not its own PR's.
 */
export function builtInParentHosts(firstPartyUrls: readonly string[]): string[] {
  const hosts = firstPartyUrls
    .map((url) => normalizeHost(url))
    .filter((host): host is string => host !== null)
  return [
    ...hosts.flatMap((host) => [host, `*.${host}`]),
    WORKERS_PREVIEW_PARENT,
    'localhost',
    '127.0.0.1',
  ]
}

/** Every active client's domain and its www twin, beside the built-in hosts. */
export function allowedParentHosts(
  firstPartyUrls: readonly string[],
  clientDomains: ReadonlyArray<string | null | undefined>,
): string[] {
  return [...builtInParentHosts(firstPartyUrls), ...clientDomains.flatMap(siteHosts)]
}

/**
 * Whether `parent` may receive this page's messages. The same matcher API origin enforcement
 * uses, so an embed whose reads pass for a listed host passes here too, with one exception that
 * is the point: a client with no domain contributes nothing here (sydevs/SahajCloud#1072,
 * question 1), where API reads treat empty as "allow any origin". Widening that to every origin
 * would hand any third party a token minter.
 */
export function isParentAllowed(parent: string | null, patterns: readonly string[]): boolean {
  return parent !== null && isHostAllowed(normalizeHost(parent), [...patterns])
}
