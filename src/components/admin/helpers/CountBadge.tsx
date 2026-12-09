import type { Tone } from './tones'

import styles from './CountBadge.module.css'
import { TONE_SURFACES } from './tones'

/**
 * A number on a tab: Payload's own Versions-tab counter (`pill-version-count`),
 * so it matches the header's Versions count in every tab state. A `tone` other
 * than `neutral` paints it in that tone's surface, which no tab state changes.
 */
export function CountBadge({ value, tone = 'neutral' }: { value: number; tone?: Tone }) {
  const surface = tone === 'neutral' ? undefined : TONE_SURFACES[tone]
  return (
    <span
      className={`pill-version-count ${styles.badge}`}
      style={
        surface && {
          backgroundColor: surface.bg,
          color: surface.fg,
          // A border that adds no size, so a toned count stays the width of a plain one.
          boxShadow: `inset 0 0 0 1px ${surface.border}`,
        }
      }
    >
      {value}
    </span>
  )
}
