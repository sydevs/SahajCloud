import { describe, expect, it } from 'vitest'

import nextConfig from '../../next.config'

/**
 * The admin's CSP `frame-src` must admit whatever `livePreview.url` points at.
 *
 * `headers()` runs at BUILD time, so it reads `process.env` rather than
 * `serverEnv` and cannot fail closed on a missing variable — it falls back to a
 * literal instead, on every local and CI build. A stale fallback is invisible:
 * the build succeeds, and the panel is blank only for whoever opens it.
 *
 * These pin the fallbacks to the production values `.env.example` documents.
 */

async function frameSrc(env: Record<string, string | undefined>): Promise<string> {
  const saved = { ...process.env }

  Object.entries(env).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  })

  try {
    const headers = await nextConfig.headers!()
    const policy = headers[0]?.headers.find((h) => h.key === 'Content-Security-Policy')?.value

    return policy ?? ''
  } finally {
    process.env = saved
  }
}

describe('the admin CSP frame-src', () => {
  it('admits the live atlas with SAHAJATLAS_URL unset, never the legacy host', async () => {
    const policy = await frameSrc({ SAHAJATLAS_URL: undefined })

    expect(policy).toContain('https://sahajatlas.com')
    expect(policy).not.toContain('atlas.sydevelopers.com')
  })

  it('falls back to the We Meditate production host', async () => {
    const policy = await frameSrc({
      WEMEDITATE_PREVIEW_URL: undefined,
      WEMEDITATE_WEB_URL: undefined,
    })

    expect(policy).toContain('https://wemeditate.com')
  })

  it('prefers the configured values over either fallback', async () => {
    const policy = await frameSrc({
      SAHAJATLAS_URL: 'http://localhost:5174',
      WEMEDITATE_PREVIEW_URL: undefined,
      WEMEDITATE_WEB_URL: 'http://localhost:5173',
    })

    expect(policy).toContain('http://localhost:5174')
    expect(policy).toContain('http://localhost:5173')
    expect(policy).not.toContain('https://wemeditate.com')
  })

  it('always admits the live atlas, which the admin Public Map frames', async () => {
    const policy = await frameSrc({ SAHAJATLAS_URL: 'http://localhost:5174' })
    expect(policy).toContain('https://sahajatlas.com')
    // Named once when SAHAJATLAS_URL is the live atlas too.
    const live = await frameSrc({ SAHAJATLAS_URL: 'https://sahajatlas.com' })
    expect(live.match(/https:\/\/sahajatlas\.com/g)).toHaveLength(1)
  })

  // Live preview frames the preview origin, so that is the one We Meditate origin admitted.
  it('admits WEMEDITATE_PREVIEW_URL in place of WEMEDITATE_WEB_URL when set', async () => {
    const policy = await frameSrc({
      WEMEDITATE_PREVIEW_URL: 'https://wemeditate-web.example.dev',
      WEMEDITATE_WEB_URL: 'https://wemeditate.com',
    })

    expect(policy).toContain('https://wemeditate-web.example.dev')
    expect(policy).not.toContain('https://wemeditate.com')
  })

  it('admits Turnstile, which the Atlas challenge page on this origin frames', async () => {
    // The policy reaches `/api/atlas/challenge` too, and a route cannot replace it: Next drops a
    // route's own CSP once config has set one. Without this the captcha never renders.
    expect(await frameSrc({})).toContain('https://challenges.cloudflare.com')
  })

  it("keeps 'self', so the live-preview-unavailable page still frames", async () => {
    // `livePreview.url` never returns null — it returns a same-origin
    // `/live-preview-unavailable?reason=…` instead, which needs 'self'.
    expect(await frameSrc({})).toContain("'self'")
  })
})
