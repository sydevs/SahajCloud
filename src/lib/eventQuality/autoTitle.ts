import type { EventQualityInput, TitleTemplateSet } from './types'

import {
  addressPlaceName,
  composeEventTitle,
  EVENT_TITLE_DEFAULTS,
  EVENT_TITLE_SLOTS,
} from '@/lib/eventTitle/compose'
import { escapeRegExp } from '@/lib/utilities/escapeRegExp'

import { normalizeForComparison } from './heuristics'

/**
 * Whether `title` fills the shape of `template` with *some* place — the fallback for an
 * event with no address, auto-titled from its region instead (`resolveTitlePlace` in the
 * Events title hook). This module holds the region's id, not its name, so matching the
 * template around `%{place}` is all that's left; without it, prose is indistinguishable.
 */
function matchesTemplateShape(template: string, normalizedTitle: string): boolean {
  const normalizedTemplate = normalizeForComparison(template)
  if (!normalizedTemplate.includes('%{place}')) return false
  const pattern = normalizedTemplate.split('%{place}').map(escapeRegExp).join('(.+)')
  return new RegExp(`^${pattern}$`).test(normalizedTitle)
}

/**
 * Whether `title` is the auto-fill rather than something a manager wrote.
 *
 * The auto-title is *built* from the address, and #605 blanked 78 generic titles so they'd
 * fall back to it — flagging "the title restates the address" alone would fail most listings.
 *
 * Detection is by **recomposition**: rebuild the auto-title from the event's own address
 * and compare, trying every slot — a schedule moved to another slot leaves the stored title
 * on the old template — and the locale's own templates beside the English defaults.
 * With no address the auto-title comes from the region, out of recomposition's reach, so that
 * case falls back to matching the template's shape.
 */
export function isAutoFilledTitle(
  title: string,
  event: EventQualityInput,
  templates: TitleTemplateSet = EVENT_TITLE_DEFAULTS,
): boolean {
  const normalized = normalizeForComparison(title)
  if (!normalized) return false

  const templateSets = [templates, EVENT_TITLE_DEFAULTS]
  for (const templateSet of templateSets) {
    for (const slot of EVENT_TITLE_SLOTS) {
      const composed = composeEventTitle(templateSet[slot], event.address)
      if (composed && normalizeForComparison(composed) === normalized) return true
    }
  }

  // Only for the address-less case: an event that *has* a venue keeps the exact
  // comparison, so "Evening Meditation at the pub down the road" is still judged
  // as the prose it is when the listing says Friends Meeting House.
  if (addressPlaceName(event.address)) return false
  return templateSets.some((set) =>
    EVENT_TITLE_SLOTS.some((slot) => matchesTemplateShape(set[slot], normalized)),
  )
}
