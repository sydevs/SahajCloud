/**
 * Operator script: draw the email action icons as PNGs, one per project in its
 * brand colour, into `public/emails/icons/`.
 *
 * Email clients render no `<svg>` (Gmail strips it, Outlook ignores it), so the
 * Lucide icons the action lists show are hosted PNGs. Re-run this after adding a
 * name to `EMAIL_ICONS` or changing a brand colour, and commit the PNGs.
 *
 * Usage:  pnpm tsx scripts/generate-email-icons.ts
 */

import { mkdir } from 'fs/promises'
import path from 'path'

import * as lucide from 'lucide-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import sharp from 'sharp'

import { brandLinkColor } from '@/plugins/email/brand'
import { getBrandColors } from '@/lib/branding'
import { getProjectSlugs } from '@/plugins/access'
import { EMAIL_ICON_PATH, EMAIL_ICONS, emailIconFile } from '@/plugins/email/icons'

/** Twice the 20px the action list shows, for retina screens. */
const SIZE = 40
const OUT_DIR = path.resolve(process.cwd(), 'public', EMAIL_ICON_PATH.replace(/^\//, ''))

/** `map-pin` → `MapPin`, the name `lucide-react` exports the icon as. */
const componentName = (icon: string) =>
  icon.replace(/(^|-)([a-z])/g, (_, __, letter: string) => letter.toUpperCase())

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  let written = 0
  for (const icon of EMAIL_ICONS) {
    const component = (lucide as unknown as Record<string, lucide.LucideIcon>)[componentName(icon)]
    if (!component) throw new Error(`lucide-react has no icon named ${componentName(icon)}`)
    for (const project of getProjectSlugs()) {
      const svg = renderToStaticMarkup(
        createElement(component, {
          // The link's own colour, so an icon never reads fainter than its label.
          color: brandLinkColor(getBrandColors(project)),
          size: SIZE,
          strokeWidth: 2.25,
        }),
      )
      await sharp(Buffer.from(svg), { density: 288 })
        .resize(SIZE, SIZE)
        .png()
        .toFile(path.join(OUT_DIR, emailIconFile(icon, project)))
      written++
    }
  }
  console.log(`Wrote ${written} icons to public${EMAIL_ICON_PATH}/`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
