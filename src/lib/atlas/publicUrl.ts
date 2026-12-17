/**
 * The live atlas, which the admin's Public Map frames and `frame-src` admits.
 *
 * ⚠ **Never `SAHAJATLAS_URL`: that names the atlas live preview renders**, a
 * local or preview build outside production. The map view frames the published site
 * in every environment, so the CSP must admit it in every one too — a second
 * spelling parts the iframe from the policy, and nothing fails until the frame is blank.
 *
 * ⚠ **This module stays import-free.** `next.config.ts` reads it at build time by
 * relative path, where no `@/` alias resolves and nothing of the app may load.
 */
export const PUBLIC_ATLAS_ORIGIN = 'https://sahajatlas.com'
