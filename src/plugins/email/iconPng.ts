import * as circleCheck from 'lucide-react/icons/circle-check'
import * as globe from 'lucide-react/icons/globe'
import * as logIn from 'lucide-react/icons/log-in'
import * as mail from 'lucide-react/icons/mail'
import * as mapPin from 'lucide-react/icons/map-pin'
import * as reply from 'lucide-react/icons/reply'
import * as squarePen from 'lucide-react/icons/square-pen'
import * as users from 'lucide-react/icons/users'
import * as wrench from 'lucide-react/icons/wrench'
import sharp from 'sharp'

import { getBrandColors } from '@/lib/branding'
import type { ProjectSlug } from '@/payload-types'
import { getProjectSlugs } from '@/plugins/access/config'

import { brandLinkColor } from './brand'
import { EMAIL_ICONS, type EmailIcon, emailIconFile } from './icons'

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
  'circle-check': shapes(circleCheck),
  globe: shapes(globe),
  'log-in': shapes(logIn),
  mail: shapes(mail),
  'map-pin': shapes(mapPin),
  reply: shapes(reply),
  'square-pen': shapes(squarePen),
  users: shapes(users),
  wrench: shapes(wrench),
}

/** Twice the 20px the action list shows, for retina screens. */
const SIZE = 40

const drawn = new Map<string, Promise<Buffer>>()

/**
 * The PNG an email's `<icon>-<project>.png` addresses, drawn once per process,
 * or `null` for a file name no email uses.
 */
export function emailIconPng(file: string): null | Promise<Buffer> {
  const known = drawn.get(file)
  if (known) return known
  for (const icon of EMAIL_ICONS) {
    for (const project of getProjectSlugs()) {
      if (emailIconFile(icon, project) !== file) continue
      const png = draw(icon, project)
      drawn.set(file, png)
      // A failed draw is retried by the next request, not cached.
      png.catch(() => drawn.delete(file))
      return png
    }
  }
  return null
}

function draw(icon: EmailIcon, project: ProjectSlug): Promise<Buffer> {
  const children = SHAPES[icon]
    .map(([tag, attributes]) => {
      const attrs = Object.entries(attributes)
        .filter(([name]) => name !== 'key')
        .map(([name, value]) => `${name}="${value}"`)
      return `<${tag} ${attrs.join(' ')}/>`
    })
    .join('')
  // Lucide's own frame and stroke, in the link's colour so an icon never reads
  // fainter than its label.
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 24 24" ` +
    `fill="none" stroke="${brandLinkColor(getBrandColors(project))}" stroke-width="2.25" ` +
    `stroke-linecap="round" stroke-linejoin="round">${children}</svg>`
  return sharp(Buffer.from(svg), { density: 288 }).resize(SIZE, SIZE).png().toBuffer()
}
