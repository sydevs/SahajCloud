import { getServerUrl } from '@/lib/utilities/serverUrl'
import type { ProjectSlug } from '@/payload-types'

/**
 * The Lucide icons an email's action list shows, each a PNG per project in its
 * dark brand colour. Email clients render no `<svg>`, so `scripts/generate-email-icons.ts`
 * draws these from `lucide-react` and the PNGs are committed under
 * `public/emails/icons/`. Re-run it after adding a name here.
 *
 * ⚠ **A delivered email loads its icons from this server for as long as it is
 * kept**, so a file is never renamed or deleted once a release has mailed it.
 */
export const EMAIL_ICONS = [
  'circle-check',
  'globe',
  'log-in',
  'mail',
  'map-pin',
  'reply',
  'square-pen',
  'users',
  'wrench',
] as const

export type EmailIcon = (typeof EMAIL_ICONS)[number]

/** Where the PNGs are served from, under `public/`. */
export const EMAIL_ICON_PATH = '/emails/icons'

/** The file name for one icon in one project's colour. */
export const emailIconFile = (icon: EmailIcon, project: ProjectSlug): string =>
  `${icon}-${project}.png`

/** An icon's absolute URL, as an email must address it. */
export const emailIconUrl = (icon: EmailIcon, project: ProjectSlug): string =>
  `${getServerUrl()}${EMAIL_ICON_PATH}/${emailIconFile(icon, project)}`
