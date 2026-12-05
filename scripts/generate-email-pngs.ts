/**
 * Operator script: draw every raster an email loads — the project logos, and
 * the action-list icons in each project's brand colour — and commit them.
 *
 * Email clients render no `<svg>`: Gmail strips it and Outlook ignores it, and
 * WebP support is patchy too. So both passes exist, and one command covers a
 * brand change that moves a logo and a colour at once.
 *
 * Usage:  pnpm tsx scripts/generate-email-pngs.ts
 */

import { mkdir } from 'fs/promises'
import path from 'path'

import * as lucide from 'lucide-react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import sharp from 'sharp'

import { getBrandColors } from '@/lib/branding'
import { getProjectSlugs } from '@/plugins/access'
import { brandLinkColor } from '@/plugins/email/brand'
import { EMAIL_ICON_PATH, EMAIL_ICONS, emailIconFile } from '@/plugins/email/icons'

const IMAGES_DIR = path.resolve(process.cwd(), 'public/images')

const LOGOS: { output: string; source: string }[] = [
  { source: 'sahaj-cloud.svg', output: 'sahaj-cloud.png' },
  { source: 'wemeditate-web.svg', output: 'wemeditate-web.png' },
  { source: 'wemeditate-app.svg', output: 'wemeditate-app.png' },
  { source: 'sahaj-atlas.webp', output: 'sahaj-atlas.png' },
]

/** Emails show the icon at 48px. 256px gives headroom for retina screens. */
async function writeLogos(): Promise<number> {
  const SIZE = 256
  for (const { output, source } of LOGOS) {
    await sharp(path.join(IMAGES_DIR, source), { density: 384 })
      .resize(SIZE, SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(path.join(IMAGES_DIR, output))
    console.log(`✓ ${source} → ${output}`)
  }
  return LOGOS.length
}

/** `map-pin` → `MapPin`, the name `lucide-react` exports the icon as. */
const componentName = (icon: string) =>
  icon.replace(/(^|-)([a-z])/g, (_, __, letter: string) => letter.toUpperCase())

/** Twice the 20px the action list shows, for retina screens. */
async function writeActionIcons(): Promise<number> {
  const SIZE = 40
  const OUT_DIR = path.resolve(process.cwd(), 'public', EMAIL_ICON_PATH.replace(/^\//, ''))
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
  return written
}

async function main() {
  const logos = await writeLogos()
  console.log(`\nWrote ${logos} PNG logos to public/images/`)
  const icons = await writeActionIcons()
  console.log(`Wrote ${icons} icons to public${EMAIL_ICON_PATH}/`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
