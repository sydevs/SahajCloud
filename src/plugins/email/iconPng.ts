import * as alarmClock from 'lucide-react/icons/alarm-clock'
import * as circleCheck from 'lucide-react/icons/circle-check'
import * as globe from 'lucide-react/icons/globe'
import * as logIn from 'lucide-react/icons/log-in'
import * as mail from 'lucide-react/icons/mail'
import * as mapPin from 'lucide-react/icons/map-pin'
import * as mapPinOff from 'lucide-react/icons/map-pin-off'
import * as reply from 'lucide-react/icons/reply'
import * as squarePen from 'lucide-react/icons/square-pen'
import * as triangleExclamationPoint from 'lucide-react/icons/triangle-exclamation-point'
import * as users from 'lucide-react/icons/users'
import * as wrench from 'lucide-react/icons/wrench'
import sharp from 'sharp'

import { getBrandColors } from '@/lib/branding'
import type { ProjectSlug } from '@/payload-types'
import { getProjectSlugs } from '@/plugins/access/config'

import { brandLinkColor } from './brand'
import {
  EMAIL_ICON_TONES,
  EMAIL_ICONS,
  type EmailIcon,
  type EmailIconColour,
  emailIconFile,
} from './icons'

type IconNode = [tag: string, attributes: Record<string, string>][]

/**
 * An icon's shapes, read from the data its `lucide-react` module exports
 * beside the component. ⚠ The components are client components, which a route
 * handler cannot render, so the SVG is written from this data instead.
 * `__iconData` is untyped, so a lucide release that drops it fails here, on
 * load, rather than drawing blank icons.
 */
function shapes(icon: object): IconNode {
  const node = (icon as { __iconData?: { node?: IconNode } }).__iconData?.node
  if (!node?.length) throw new Error('lucide-react no longer exports __iconData')
  return node
}

const SHAPES: Record<EmailIcon, IconNode> = {
  'alarm-clock': shapes(alarmClock),
  'circle-check': shapes(circleCheck),
  globe: shapes(globe),
  'log-in': shapes(logIn),
  mail: shapes(mail),
  'map-pin': shapes(mapPin),
  'map-pin-off': shapes(mapPinOff),
  reply: shapes(reply),
  'square-pen': shapes(squarePen),
  'triangle-exclamation-point': shapes(triangleExclamationPoint),
  users: shapes(users),
  wrench: shapes(wrench),
}

/** Twice the 20px the action list shows, for retina screens. */
const SIZE = 40

const drawn = new Map<string, Promise<Buffer>>()

/** Every colour an icon is drawn in. */
export const emailIconColours = (): EmailIconColour[] => [
  ...getProjectSlugs(),
  ...(Object.keys(EMAIL_ICON_TONES) as (keyof typeof EMAIL_ICON_TONES)[]),
]

/**
 * The PNG an email's `<icon>-<colour>.png` addresses, drawn once per process,
 * or `null` for a file name no email uses.
 */
export function emailIconPng(file: string): null | Promise<Buffer> {
  const known = drawn.get(file)
  if (known) return known
  for (const icon of EMAIL_ICONS) {
    for (const colour of emailIconColours()) {
      if (emailIconFile(icon, colour) !== file) continue
      const png = draw(icon, colour)
      drawn.set(file, png)
      // A failed draw is retried by the next request, not cached.
      png.catch(() => drawn.delete(file))
      return png
    }
  }
  return null
}

function draw(icon: EmailIcon, colour: EmailIconColour): Promise<Buffer> {
  const stroke =
    colour in EMAIL_ICON_TONES
      ? EMAIL_ICON_TONES[colour as keyof typeof EMAIL_ICON_TONES]
      : brandLinkColor(getBrandColors(colour as ProjectSlug))
  const children = SHAPES[icon]
    .map(([tag, attributes]) => {
      const attrs = Object.entries(attributes)
        .filter(([name]) => name !== 'key')
        .map(([name, value]) => `${name}="${value}"`)
      return `<${tag} ${attrs.join(' ')}/>`
    })
    .join('')
  // Lucide's own frame and stroke, in the text's own colour so an icon never
  // reads fainter than its label.
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24" ` +
    `fill="none" stroke="${stroke}" stroke-width="2.25" ` +
    `stroke-linecap="round" stroke-linejoin="round">${children}</svg>`
  return sharp(Buffer.from(svg), { density: 288 }).resize(SIZE, SIZE).png().toBuffer()
}
