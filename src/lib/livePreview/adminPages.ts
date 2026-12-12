/**
 * Preview pages this admin hosts itself, for a translations tab whose words no
 * consumer site renders — registrant email is sent from here, so it can only be
 * previewed from here.
 *
 * A tab names one by key rather than by URL, so its declaration still carries no
 * origin. Each lives under `src/app/(frontend)/live-preview/`.
 */
export const ADMIN_PREVIEW_PAGES = {
  emails: '/live-preview/emails',
} as const

export type AdminPreviewPage = keyof typeof ADMIN_PREVIEW_PAGES

/** Whether a schema's `adminPage` names a page this admin has, never an inherited name. */
export function isAdminPreviewPage(value: unknown): value is AdminPreviewPage {
  return typeof value === 'string' && Object.keys(ADMIN_PREVIEW_PAGES).includes(value)
}
