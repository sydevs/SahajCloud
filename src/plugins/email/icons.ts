import { getServerUrl } from '@/lib/utilities/serverUrl'
import type { ProjectSlug } from '@/payload-types'

/**
 * The Lucide icons an email's action list shows. Email clients render no
 * `<svg>`, so each is served as a PNG in the project's link colour, drawn on
 * request by `GET /emails/icons/<icon>-<project>.png` (`./iconPng`).
 *
 * ⚠ **A delivered email loads its icons from this server for as long as it is
 * kept**, so once a release has mailed one, never rename it or retire the route.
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

/** The route the icons are served from. */
export const EMAIL_ICON_PATH = '/emails/icons'

/** The file name for one icon in one project's colour. */
export const emailIconFile = (icon: EmailIcon, project: ProjectSlug): string =>
  `${icon}-${project}.png`

/** An icon's absolute URL, as an email must address it. */
export const emailIconUrl = (icon: EmailIcon, project: ProjectSlug): string =>
  `${getServerUrl()}${EMAIL_ICON_PATH}/${emailIconFile(icon, project)}`
