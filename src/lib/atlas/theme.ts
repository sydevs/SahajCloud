/**
 * The colour schemes the atlas takes, on an embed's URL and on the challenge frame's.
 *
 * `auto` matches the colour behind a script embed. A frame cannot see that, so there it follows
 * the visitor's device instead — which is why a framed atlas on a light page needs pinning.
 */
export const ATLAS_THEMES = ['auto', 'light', 'dark'] as const

export type AtlasTheme = (typeof ATLAS_THEMES)[number]
