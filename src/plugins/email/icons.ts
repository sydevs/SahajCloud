import { getServerUrl } from '@/lib/utilities/serverUrl'
import type { ProjectSlug } from '@/payload-types'

/**
 * The Lucide icons emails show: an action list's, a reminder callout's, and the
 * SYCenters report's.
 * Email clients render no `<svg>`, so each is served as a PNG drawn on request
 * by `GET /emails/icons/<icon>-<colour>.png` (`./iconPng`).
 *
 * ⚠ **A delivered email loads its icons from this server for as long as it is
 * kept**, so once a release has mailed one, never rename it or retire the route.
 */
export const EMAIL_ICONS = [
  'alarm-clock',
  'ban',
  'circle-check',
  'circle-plus',
  'globe',
  'log-in',
  'mail',
  'map-pin',
  'map-pin-off',
  'map-plus',
  'refresh-cw',
  'reply',
  'square-pen',
  'trash',
  'triangle-exclamation-point',
  'undo-2',
  'users',
  'wrench',
] as const

export type EmailIcon = (typeof EMAIL_ICONS)[number]

/** The route the icons are served from. */
const EMAIL_ICON_PATH = '/emails/icons'

/**
 * The colours an icon is drawn in beside each project's link colour: a callout's,
 * each passing 4.5:1 on its callout, and the report lines' green and grey.
 *
 * ⚠ Every key here is drawn and served as `<icon>-<key>.png`, for every icon.
 * A colour no icon asks for belongs at its reader as a hex, not in this table.
 */
export const EMAIL_ICON_TONES = {
  info: '#2b6db5',
  warning: '#b45309',
  danger: '#b91c1c',
  success: '#15803d',
  muted: '#5f6673',
} as const

/** A project, drawn in its link colour, or one of {@link EMAIL_ICON_TONES}. */
export type EmailIconColour = keyof typeof EMAIL_ICON_TONES | ProjectSlug

/** The file name for one icon in one colour. */
export const emailIconFile = (icon: EmailIcon, colour: EmailIconColour): string =>
  `${icon}-${colour}.png`

/** An icon's absolute URL, as an email must address it. */
export const emailIconUrl = (icon: EmailIcon, colour: EmailIconColour): string =>
  `${getServerUrl()}${EMAIL_ICON_PATH}/${emailIconFile(icon, colour)}`
