import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { formatLabels } from 'payload/shared'
import { describe, expect, it } from 'vitest'

import { collections } from '../../src/collections'
import { rootEndpoints } from '../../src/endpoints'
import { globals } from '../../src/globals'
import { documentedPaths } from '../utils/openapiDocs'

/**
 * Every custom endpoint an API client can call documents itself (`custom.openapi`). Only this
 * direction needs a check: payload-oapi documents an endpoint where it is declared, so a document
 * naming an endpoint the config does not register cannot be written. This spec must not share a
 * module graph with the sanitized config: `buildConfig` mutates the raw collection configs in
 * place, appending Payload's own 440-odd REST routes to the same `endpoints` array. Imported
 * alone, the barrel yields only what this repo declares.
 *
 * `payload-oapi` skips an endpoint carrying no `custom.openapi`, so one left without it is
 * invisible in `/api/docs` with nothing going red.
 */

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

/** Payload spells a route parameter `:id`, OpenAPI `{id}`. */
const normalisePath = (path: string): string => path.replace(/\{[^}]+\}|:\w+/g, '{}')

/**
 * The custom endpoints left out of `/api/docs` on purpose. Each one authenticates a **manager**
 * (`requireActiveManager` or `requireManagerPermission`) and accepts no client API key, so no
 * integrator can reach it. An entry that does take a client key is the bug, so this is a literal
 * with a reason per line rather than a predicate over handlers.
 */
const MANAGER_ONLY = [
  'get /api/events/{}/registrations/csv', // the Registrations tab's download button
  'post /api/events/{}/verify', // the verification reminder's one-click action
  'post /api/clients/{}/verify-embed', // the Install tab's on-demand re-check
  'post /api/clients/{}/move-links', // the Config tab's Move links here, admins alone
  'post /api/clients/{}/forget-page', // the Install tab's Remove on a map page
  'post /api/clients/{}/email-preview', // the Atlas tab's sample registrant email
  'get /api/clients/{}/secrets/{}', // a stored secret's last 4 characters, for the field's mask
  'post /api/clients/{}/secrets/{}', // the set-secret modal, which stages a key for the next Save
  'post /api/managers/set-project', // the admin project selector
  'post /api/managers/help-request', // the admin "Need help?" form
  'post /api/managers/invite-by-email', // the manager pickers' Invite option
  'post /api/files/{}/transcribe', // Transcribe again, on a file or a Path Step showing it
  'post /api/meditations/{}/transcribe', // the admin transcribe action
  'post /api/users/{}/block', // the admin block action
] as const

/**
 * The root and global endpoints left out of `/api/docs` on purpose. Same rule as above: a literal
 * with a reason per line.
 */
const NOT_DOCUMENTED = [
  // A document the widget frames, not an API: anonymous, unmetered and HTML. The endpoint's own
  // docblock and `docs/rules/endpoints.md` say why it has no OpenAPI entry.
  'get /api/atlas/challenge',
  // Manager-only, as in `MANAGER_ONLY`: the translations Emails tab's preview page.
  'post /api/globals/sy-atlas-translations/email-preview',
  // Manager-only: what the translations rows show beside each key (`src/lib/translations/`).
  'get /api/globals/sy-atlas-translations/translation-reference',
  'get /api/globals/wm-app-translations/translation-reference',
  'get /api/globals/wm-web-translations/translation-reference',
] as const

type Declared = {
  method: string
  path: string
  custom?: { openapi?: { tags?: string[] } }
}

/**
 * payload-oapi tags a collection's generated operations with its plural label verbatim
 * (`naming.js`), so an endpoint naming anything else lands in a section of its own in the
 * published spec. A label rename leaves a hand-written tag behind silently — `'Services'`
 * matched until the label became `Websites / Apps`. A collection declaring no label takes the
 * one Payload derives from its slug at sanitize, which is what payload-oapi then reads.
 */
const taggedCollectionEndpoints = (): { endpoint: string; tag: string; label: string }[] =>
  (
    collections as readonly {
      slug: string
      labels?: { plural?: unknown }
      endpoints?: Declared[]
    }[]
  ).flatMap((collection) => {
    const plural = collection.labels?.plural ?? formatLabels(collection.slug).plural
    const label = typeof plural === 'string' ? plural : collection.slug
    return (collection.endpoints || []).flatMap((endpoint) =>
      (endpoint.custom?.openapi?.tags ?? []).map((tag) => ({
        endpoint: `${endpoint.method} /api/${collection.slug}${endpoint.path}`,
        tag,
        label,
      })),
    )
  })

/** `METHOD /api/path` for every endpoint this repo declares on a collection. */
const declaredEndpoints = (): string[] =>
  (collections as readonly { slug: string; endpoints?: Declared[] }[])
    .flatMap((collection) =>
      (collection.endpoints || []).map(
        (endpoint) =>
          `${endpoint.method} ${normalisePath(`/api/${collection.slug}${endpoint.path}`)}`,
      ),
    )
    .sort()

/**
 * `METHOD /api/path` for every endpoint this repo declares on the config root (`rootEndpoints`) or
 * on a global. Read raw, for the reason in the header: the sanitized config adds Payload's own.
 */
const declaredRootAndGlobalEndpoints = (): string[] =>
  [
    ...rootEndpoints.map(
      (endpoint) => `${endpoint.method} ${normalisePath(`/api${endpoint.path}`)}`,
    ),
    ...(globals as readonly { slug: string; endpoints?: Declared[] }[]).flatMap((global) =>
      (global.endpoints || []).map(
        (endpoint) =>
          `${endpoint.method} ${normalisePath(`/api/globals/${global.slug}${endpoint.path}`)}`,
      ),
    ),
  ].sort()

const documentedEndpoints = (): Set<string> =>
  new Set(
    Object.entries(documentedPaths()).flatMap(([path, item]) =>
      HTTP_METHODS.filter((method) => (item as Record<string, unknown>)[method]).map(
        (method) => `${method} ${normalisePath(path)}`,
      ),
    ),
  )

/**
 * The Next.js route handlers under `src/app/(payload)/api/`, which sit beside Payload's catch-all
 * and so are not in any `endpoints` array. Read off the file tree: a `route.ts` is the only way
 * Next registers one, so the walk misses nothing the framework would serve.
 */
const API_ROOT = path.resolve(__dirname, '../../src/app/(payload)/api')

/** Every `route.ts` below the API root as `METHOD /api/path`, `[param]` spelled `{}`. */
const routeHandlers = (dir = API_ROOT, prefix = '/api'): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      // `[...slug]` is Payload's catch-all, below.
      return entry.name.startsWith('[...') ? [] : routeHandlers(full, `${prefix}/${entry.name}`)
    }
    if (entry.name !== 'route.ts') return []
    const source = readFileSync(full, 'utf8')
    const methods = [
      ...source.matchAll(
        /export\s+(?:async\s+function|const|function)\s+(GET|POST|PUT|PATCH|DELETE)\b/g,
      ),
    ].map((match) => match[1].toLowerCase())
    return methods.map(
      (method) => `${method} ${normalisePath(prefix.replace(/\[[^\]]+\]/g, '{}'))}`,
    )
  })

/**
 * The route handlers left out of `/api/docs` on purpose, each with its reason. A literal, like
 * `MANAGER_ONLY`: an entry that an integrator should be able to call is the bug.
 */
const NOT_CLIENT_API = [
  'get /api/health', // Railway's healthcheck and the post-deploy check, not an integrator's call
  'get /api/openapi.json', // the document itself
  'get /api/seed/{}', // an admin session seeds content; no client key reaches it
  'post /api/seed/{}', // the same route, its streaming POST
  'post /api/webhooks/cloudflare-stream', // Cloudflare's signed webhook, never a client
  'post /api/webhooks/resend', // Resend's signed webhook, never a client
] as const

describe('custom endpoint coverage (OpenAPI)', () => {
  it('documents every collection endpoint an API client can call', () => {
    const documented = documentedEndpoints()
    const missing = declaredEndpoints().filter(
      (key) => !documented.has(key) && !MANAGER_ONLY.includes(key as never),
    )
    expect(missing).toEqual([])
  })

  // A stale entry would silently excuse an endpoint that later became client-facing.
  it('keeps no exemption for an endpoint the collections no longer declare', () => {
    const declared = new Set(declaredEndpoints())
    expect(MANAGER_ONLY.filter((key) => !declared.has(key))).toEqual([])
  })

  it('tags every collection endpoint with its collection’s plural label', () => {
    const tagged = taggedCollectionEndpoints()
    expect(tagged.length, 'no tagged collection endpoint found').toBeGreaterThan(0)
    expect(tagged.filter(({ label, tag }) => tag !== label)).toEqual([])
  })

  it('documents every root and global endpoint an API client can call', () => {
    const documented = documentedEndpoints()
    const declared = declaredRootAndGlobalEndpoints()
    expect(declared.length, 'no root endpoint found').toBeGreaterThan(0)
    const missing = declared.filter(
      (key) => !documented.has(key) && !NOT_DOCUMENTED.includes(key as never),
    )
    expect(missing).toEqual([])
  })

  it('keeps no root exemption for an endpoint that is no longer declared', () => {
    const declared = new Set(declaredRootAndGlobalEndpoints())
    expect(NOT_DOCUMENTED.filter((key) => !declared.has(key))).toEqual([])
  })

  // `[...slug]` is skipped by the walk: it is Payload's catch-all, and the two cases above hold
  // the endpoints it dispatches to. It has no path of its own to document. A route handler can
  // carry no `custom.openapi`, so one a client should call belongs on a Payload endpoint instead.
  it('documents every route handler an API client can call', () => {
    const documented = documentedEndpoints()
    const handlers = routeHandlers()
    expect(handlers.length, 'the walk found no route handlers').toBeGreaterThan(0)
    const missing = handlers.filter(
      (key) => !documented.has(key) && !NOT_CLIENT_API.includes(key as never),
    )
    expect(missing).toEqual([])
  })

  it('keeps no route-handler exemption for a route that no longer exists', () => {
    const present = new Set(routeHandlers())
    expect(NOT_CLIENT_API.filter((key) => !present.has(key))).toEqual([])
  })
})
