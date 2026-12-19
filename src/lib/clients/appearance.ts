/**
 * How a service's atlas looks: its logo, and the three colours it paints with.
 *
 * Separate from `site.ts`, which is where the atlas *lives*. An address and a
 * theme are two vocabularies, and `src/lib/branding/` already owns the third —
 * the per-project brand — so this one is named for the Install tab's own word
 * for it rather than taking `branding` a second time.
 *
 * Shared by the `Clients` schema, the colour field and its reset, and the
 * Install tab's preview. Pure, with no import of its own, so a client component
 * reaching it pulls nothing server-side in behind it.
 */

/**
 * What the atlas paints with while a colour is unset, keyed by the `Clients`
 * column that overrides each.
 *
 * ⚠ Mirrors `DEFAULT_SEEDS` in SahajAtlasWeb's `src/config/theme/palette.ts`,
 * where `color3` themes the `contrast` role. Change both together.
 */
export const ATLAS_DEFAULT_COLORS = {
  color1: '#2D9A76',
  color2: '#5e98ba',
  color3: '#E0775C',
} as const

export type BrandColorColumn = keyof typeof ATLAS_DEFAULT_COLORS

/** A website's or app's look, as the Atlas tab holds it. */
export interface Appearance {
  logoUrl: string | null
  colors: Record<BrandColorColumn, string | null>
  /**
   * Where a seeker's reply lands: the support email, else the sender address
   * (`USER_EMAIL_FROM`, server-only), since a registration email without one
   * carries no Reply-To.
   */
  replyTo: string
  /** The mailing-list provider's name while the list is on, else `null`. Absent for an app. */
  mailingList?: string | null
}

/** What a manager calls each colour — the Atlas tab's pickers and the Install tab's tiles. */
export const BRAND_COLOR_LABELS: Record<BrandColorColumn, string> = {
  color1: 'Primary',
  color2: 'Secondary',
  color3: 'Accent',
}

/** The logo a service without one of its own is shown with. */
export const DEFAULT_SERVICE_LOGO = '/images/wemeditate-web.svg'

/**
 * Whether a stored colour is the service's own, as the Atlas widget reads one.
 *
 * ⚠ Mirrors `isBrandSeed` in SahajAtlasWeb's `src/config/theme/palette.ts`: any
 * valid colour but `#000000`, the "unconfigured" value client records once
 * defaulted to. A grey, a white or a near-white is somebody's choice — reading
 * every achromatic value as unset snapped a manager's pick to the default.
 */
export function isBrandColor(hex: string | null | undefined): hex is string {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex ?? '')

  return Boolean(match) && !/^0+$/.test(match![1])
}

/** The colour the atlas actually paints with for one column: the service's, or the default. */
export function effectiveColor(
  column: keyof typeof ATLAS_DEFAULT_COLORS,
  value: string | null | undefined,
): string {
  return isBrandColor(value) ? value : ATLAS_DEFAULT_COLORS[column]
}
