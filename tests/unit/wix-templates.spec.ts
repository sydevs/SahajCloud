/** The generated Wix snippets. */
import { describe, expect, it } from 'vitest'

import {
  CONTENT_ELEMENT_ID,
  iframeSnippet,
  routerFunctionBase,
  WIDGET_TAG_NAME,
  widgetSnippet,
  wixCustomElementSettings,
  wixPageCodeTemplate,
  wixRoutersTemplate,
} from '../../src/components/admin/InstallGuide/steps/templates'
import { isValidWixPrefix } from '../../src/lib/atlas/wixPrefix'

/**
 * ⚠ **Fixture pre-mortem.** `VALUES` assumes only that `cmsUrl` and `widgetUrl` are
 * origins, resolved by the Install view from `getServerUrl()` and `serverEnv.SAHAJATLAS_URL`
 * and validated as URLs in `src/lib/env/server.ts`. The one real coupling pinned here is
 * the endpoint's own contract, `src/endpoints/atlas/wix/`, released with them.
 */

const VALUES = {
  apiKey: 'abc-123',
  prefix: 'free-classes',
  atlasUrl: '/free-classes',
  cmsUrl: 'https://cms.sahajatlas.com/',
  pageUrl: 'https://sahajayoga.ca/free-classes',
  widgetUrl: 'https://sahajatlas.com/',
}

describe('routerFunctionBase', () => {
  it('turns hyphens into underscores, which Wix requires and a prefix allows', () => {
    // `free-classes_Router` is a syntax error; `freeClasses_Router` parses and
    // is never called. Both have to be impossible.
    expect(routerFunctionBase('free-classes')).toBe('free_classes')
    expect(routerFunctionBase('classes')).toBe('classes')
  })
})

describe('isValidWixPrefix', () => {
  it('takes one lowercase path segment', () => {
    expect(isValidWixPrefix('free-classes')).toBe(true)
    expect(isValidWixPrefix('classes')).toBe(true)
  })

  it('refuses what Wix or our own sitemap endpoint would', () => {
    expect(isValidWixPrefix('')).toBe(false)
    expect(isValidWixPrefix('Free-Classes')).toBe(false)
    expect(isValidWixPrefix('free classes')).toBe(false)
    expect(isValidWixPrefix('free/classes')).toBe(false)
    expect(isValidWixPrefix('-classes')).toBe(false)
    expect(isValidWixPrefix('classes-')).toBe(false)
    expect(isValidWixPrefix('a'.repeat(65))).toBe(false)
  })
})

describe('wixRoutersTemplate', () => {
  const source = wixRoutersTemplate(VALUES)

  it('names both functions the way Wix will look for them', () => {
    expect(source).toContain('export async function free_classes_Router(request)')
    expect(source).toContain('export async function free_classes_SiteMap()')
  })

  it('embeds the key and prefix as string literals, not interpolated bare', () => {
    expect(source).toContain(`const API_KEY = "abc-123"`)
    expect(source).toContain(`const PREFIX = "free-classes"`)
  })

  it('strips the trailing slash off the CMS origin, so no path doubles it', () => {
    expect(source).toContain(`const CMS_URL = "https://cms.sahajatlas.com"`)
    expect(source).not.toContain('https://cms.sahajatlas.com/"')
  })

  it('calls the endpoint this repo actually serves, with both parameters', () => {
    expect(source).toContain("'/api/atlas/wix/route?path='")
    expect(source).toContain("'&lang='")
    expect(source).toContain("'/api/atlas/wix/sitemap?prefix='")
  })

  it('maps each status onto the Velo call the endpoint documents', () => {
    expect(source).toContain('if (answer.status === 404) return notFound()')
    expect(source).toContain("return redirect('/' + PREFIX + answer.redirect, '301')")
    expect(source).toContain('cache: { tags: CACHE_TAGS, ttl: answer.cacheSeconds }')
  })

  it('reads the language off request.baseUrl, where a Multilingual site writes it', () => {
    expect(source).toContain('request.baseUrl')
  })

  it('renders a page on failure rather than a Wix error page', () => {
    expect(source).toContain('return degraded(route)')
    // Only the CMS's own answer may establish a 404.
    expect(source.match(/return notFound\(\)/g)).toHaveLength(1)
  })

  it('noindexes a degraded sub-route but not a degraded root', () => {
    expect(source).toContain(
      "if (route !== '/') head.metaTags = [{ name: 'robots', content: 'noindex' }]",
    )
  })

  it('leaves a failed sitemap read as the empty list rather than throwing', () => {
    // An empty sitemap is how a site asks to be de-indexed; Wix keeps what it has.
    expect(source).toContain('return []')
  })

  it('bounds the wait, since a visitor is held on it', () => {
    expect(source).toMatch(/const TIMEOUT_MS = \d+/)
    expect(source).toContain('withTimeout(')
  })

  it('passes wix-fetch only options its type accepts', () => {
    // Wix's editor rejects `timeout` on WixFetchRequest, in red, for every volunteer.
    expect(source).not.toMatch(/timeout:\s*TIMEOUT_MS/)
  })
})

describe('wixPageCodeTemplate', () => {
  const source = wixPageCodeTemplate()

  it('fills the element the Install tab tells the volunteer to add', () => {
    expect(source).toContain(`$w('#${CONTENT_ELEMENT_ID}')`)
    expect(source).toContain('content.html = data.bodyHtml')
  })

  it('imports only modules Wix has', () => {
    // `wix-rendering` does not exist; `rendering` is wix-window-frontend's.
    expect(source).toContain("import { getRouterData, rendering } from 'wix-window-frontend'")
    expect(source).not.toContain('wix-rendering')
  })

  it('collapses rather than hides, so the map keeps its own box', () => {
    expect(source).toContain("if (rendering.env === 'browser') content.collapse()")
    expect(source).not.toContain('.hide()')
  })
})

describe('wixCustomElementSettings', () => {
  it('points the element at the widget loader with this service own key', () => {
    expect(wixCustomElementSettings(VALUES)).toEqual({
      serverUrl: 'https://sahajatlas.com/auto.js?key=abc-123',
      tagName: WIDGET_TAG_NAME,
    })
  })

  it('sends no routing parameter, which a router page must not do', () => {
    expect(wixCustomElementSettings(VALUES).serverUrl).not.toContain('routing=')
  })

  it('escapes a key that would otherwise break out of the query string', () => {
    const settings = wixCustomElementSettings({ ...VALUES, apiKey: 'a&b=c' })
    expect(settings.serverUrl).toBe('https://sahajatlas.com/auto.js?key=a%26b%3Dc')
  })
})

describe('widgetSnippet', () => {
  it('gives every chosen height display:block, and the window no height at all', () => {
    const element = (embedHeight: 'fixed' | 'screen' | 'window') =>
      widgetSnippet({ ...VALUES, embedHeight }, { routing: false }).split('\n')[1]
    expect(element('fixed')).toContain('style="display:block;height:640px"')
    expect(element('screen')).toContain('style="display:block;height:80vh"')
    // No height is the contract's window-filling map, not a missing style.
    expect(element('window')).toBe('<sahaj-atlas></sahaj-atlas>')
  })

  it('sizes the element, which is the opt-in for a contained map', () => {
    // An unsized element becomes position:fixed;inset:0 and covers the page
    // (sydevs/SahajAtlasWeb#170), so `display:block` and a definite height are
    // not styling — `min-height` would not do.
    const snippet = widgetSnippet(VALUES, { routing: false })
    expect(snippet).toContain('style="display:block;height:80vh"')
    expect(snippet).toContain(`<${WIDGET_TAG_NAME}`)
  })

  it('routes by path only where the host serves the whole subtree', () => {
    expect(widgetSnippet(VALUES, { routing: true })).toContain('&routing=path')
    expect(widgetSnippet(VALUES, { routing: false })).not.toContain('routing=')
  })

  it('loads the module, which the loader requires', () => {
    expect(widgetSnippet(VALUES, { routing: false })).toContain('type="module"')
  })

  it('names no language, which the host page declares itself', () => {
    expect(widgetSnippet({ ...VALUES, language: 'pt' }, { routing: false })).not.toContain(
      'locale=',
    )
  })
})

describe('iframeSnippet', () => {
  it('frames the atlas page with the attributes the embed contract requires', () => {
    const snippet = iframeSnippet(VALUES)
    expect(snippet).toContain('src="https://sahajatlas.com/?key=abc-123"')
    expect(snippet).toContain('allow="geolocation; clipboard-write; web-share"')
    expect(snippet).toMatch(/title="[^"]+"/)
    expect(snippet).not.toContain('sandbox')
  })

  it('gives every choice a definite height, since a frame cannot grow', () => {
    const style = (embedHeight: 'fixed' | 'screen' | 'window') =>
      iframeSnippet({ ...VALUES, embedHeight }).match(/style="([^"]*)"/)?.[1]
    expect(style('fixed')).toContain('height:640px')
    expect(style('screen')).toContain('height:80vh')
    expect(style('window')).toContain('height:100vh')
  })

  it('pins a colour scheme only when one is chosen', () => {
    expect(iframeSnippet({ ...VALUES, theme: 'dark' })).toContain('&theme=dark')
    expect(iframeSnippet({ ...VALUES, theme: 'auto' })).not.toContain('theme=')
    expect(iframeSnippet(VALUES)).not.toContain('theme=')
  })

  it('names the language as a locale the widget offers', () => {
    expect(iframeSnippet({ ...VALUES, language: 'pt' })).toContain('&locale=pt-BR')
    // No language set, or one with no locale: the browser's, rather than English for everyone.
    expect(iframeSnippet(VALUES)).not.toContain('locale=')
    expect(iframeSnippet({ ...VALUES, language: 'sv' })).not.toContain('locale=')
  })
})
