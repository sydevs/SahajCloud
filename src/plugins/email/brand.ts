import type { EmailIconColour } from './icons'

import type { BrandColors } from '@/lib/branding'
import { darken, getBrandColors } from '@/lib/branding'
import { contrastRatio } from '@/lib/branding/themeColors'
import type { SiteFields } from '@/lib/clients/site'
import { clientPublicTitle } from '@/lib/clients/site'
import { getServerUrl } from '@/lib/utilities/serverUrl'
import type { Client, ProjectSlug } from '@/payload-types'
import { getProjectEmailIcon, getProjectLabel } from '@/plugins/access'
import { getCloudflareImagesUrl } from '@/plugins/storage'

/**
 * Resolved per-project branding for a transactional email.
 *
 * Composed from the existing project/branding helpers — the single seam that
 * makes email branding configurable. Templates read these fields and never
 * reference a hardcoded project, color, or product name.
 */
export interface EmailBrand {
  /** Human-readable product name, e.g. `"WeMeditate Web"`. */
  productName: string
  /** Brand colors (primary / dark / light) for the project. */
  colors: BrandColors
  /** What text drawn in the brand is: links, action icons, ticks ({@link brandLinkColor}). */
  linkColor: string
  /** Which colour an action icon is drawn in, so icon and label match. */
  iconColour: EmailIconColour
  /** Absolute URL to the project icon — a PNG (email-safe), since emails can't
   * resolve relative paths and render SVG/WebP poorly. */
  iconUrl: string
}

/**
 * The brand a send falls back to when it names no project.
 *
 * ⚠ Exported so a caller needing the matching icon path can ask for the same
 * project. `getEmailBrand` returns an absolute `iconUrl`, which next/image
 * would need remote-pattern config for — a page wanting the local asset calls
 * `getProjectEmailIcon` itself, and must not guess the slug.
 */
export const DEFAULT_EMAIL_PROJECT: ProjectSlug = 'wemeditate-web'

/**
 * Resolve the branding for a transactional email.
 *
 * @param project - Project to brand the email for. Defaults to
 *   {@link DEFAULT_EMAIL_PROJECT}; every send may override it.
 */
export function getEmailBrand(project: ProjectSlug = DEFAULT_EMAIL_PROJECT): EmailBrand {
  const colors = getBrandColors(project)
  return {
    productName: getProjectLabel(project),
    colors,
    linkColor: brandLinkColor(colors),
    iconColour: project,
    iconUrl: `${getServerUrl()}${getProjectEmailIcon(project)}`,
  }
}

/**
 * What a manager of each project does in SahajCloud, in the second person, so
 * one table serves every email that has to say why the reader is in it.
 */
export const PROJECT_PURPOSE: Record<ProjectSlug, string> = {
  'sahaj-atlas': 'update your Sahaja Yoga classes',
  'wemeditate-web': 'update the We Meditate website',
  'wemeditate-app': 'update the We Meditate app',
}

/** The card every email's content sits on; a white frame inside it is lighter still. */
export const CARD_BACKGROUND = '#eff1f4'

/**
 * The brand shade a link, a secondary button's label and an action icon are
 * drawn in: the brand's `dark`, darkened only as far as it must go to read at
 * WCAG AA (4.5:1) on the card, the darker of the two surfaces text sits on.
 *
 * ⚠ **A brand's own `dark` is not readable as text on every brand.** We Meditate's
 * coral measured 3.4:1 and the app's teal 3.7:1, so every link in their emails
 * failed. The surfaces keep the brand's colours; only text drawn in them moves.
 */
export function brandLinkColor(colors: BrandColors): string {
  let color = colors.dark
  for (let step = 0; step < 50 && contrastRatio(color, CARD_BACKGROUND) < 4.5; step += 1) {
    color = darken(color, 2)
  }
  return color
}

/**
 * Cloudflare Images variant for a client logo in an email.
 *
 * `format=png` is deliberate: Cloudflare's default `auto` negotiates WebP/AVIF
 * from the request headers, but an email client fetching the image sends no
 * usable `Accept`, and Outlook can't render either format. A fixed-width raster
 * also stops a large upload from blowing out the header on mobile.
 */
const EMAIL_LOGO_VARIANT = 'format=png,width=192'

/**
 * Resolve the logo of a client to an email-safe absolute PNG URL.
 *
 * Returns `null` when there is no logo, when the upload relationship wasn't
 * populated (read at `depth: 0`, so only the id is present), or when
 * Cloudflare Images isn't configured — every case falls back to the project icon.
 */
function resolveClientLogoUrl(logo: Client['logo']): string | null {
  if (!logo || typeof logo !== 'object' || !logo.filename) return null
  return getCloudflareImagesUrl(logo.filename, EMAIL_LOGO_VARIANT) ?? null
}

/** The name seekers know. Not a project's label, which managers read ("WeMeditate Web"). */
const DEFAULT_PUBLIC_TITLE = 'We Meditate'

/**
 * Resolve the branding for an email sent on behalf of a **website or app**.
 *
 * Registrant-facing mail is branded with the one the registration came through,
 * not with Sahaj Atlas itself. Each field falls back independently: the colours
 * to the `sahaj-atlas` project brand, the name and logo to We Meditate's — a
 * seeker knows that name, and the Install tab previews that logo
 * (`DEFAULT_SERVICE_LOGO`) — so a client that has configured only a colour
 * still gets a sensible product name and icon.
 *
 * Only the client-scoped path is new — `getEmailBrand` and every manager/auth
 * template that calls it are untouched.
 *
 * @param client - The client service, with `logo` populated (`depth >= 1`).
 */
export function getClientEmailBrand(
  client: Pick<Client, 'color1' | 'color2' | 'logo' | 'title'> & { site?: SiteFields | null },
): EmailBrand {
  const fallback = getEmailBrand('sahaj-atlas')
  const colors: BrandColors = {
    primary: client.color1 || fallback.colors.primary,
    light: client.color2 || fallback.colors.light,
    // `Clients` has no dark variant, and `dark` is what links are drawn from,
    // so a service's links take its own colour rather than the Atlas blue.
    dark: client.color1 || fallback.colors.dark,
  }

  return {
    productName: clientPublicTitle(client) ?? DEFAULT_PUBLIC_TITLE,
    colors,
    linkColor: brandLinkColor(colors),
    // A service has no icons of its own, so an action icon stays the Atlas one.
    iconColour: 'sahaj-atlas',
    iconUrl: resolveClientLogoUrl(client.logo) ?? getEmailBrand('wemeditate-web').iconUrl,
  }
}
