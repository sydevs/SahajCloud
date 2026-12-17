'use client'

import type { UIFieldClientComponent } from 'payload'

import { Button } from '@payloadcms/ui'
import React from 'react'

/**
 * An orientation aid above a translations tab: a link to the Figma design or
 * other reference URL for the screen being translated. UI-only.
 *
 * `buildTranslationTabs` wires it in wherever a leaf group declares a
 * `screenshot` in `translationsSchema.json`.
 */
const TabScreenshot: UIFieldClientComponent = ({ field }) => {
  const custom = field?.admin?.custom as { screenshot?: string; caption?: string } | undefined

  const src = custom?.screenshot
  if (!src) return null

  const isFigmaUrl = /^https?:\/\/(?:www\.)?figma\.com\//i.test(src)
  const label = isFigmaUrl ? 'View in Figma' : (custom?.caption ?? 'View screen reference')

  return (
    <Button el="anchor" url={src} newTab buttonStyle="secondary" size="small" margin={false}>
      {label} ↗
    </Button>
  )
}

export default TabScreenshot
