/**
 * The live atlas, which the admin's Public Map frames and `frame-src` admits.
 *
 * ⚠ **Never `SAHAJATLAS_URL`: that names the atlas live preview renders**,
 * which is a local or preview build outside production. The map view frames the
 * published site in every environment, so the CSP has to admit it in every
 * environment too — and a second spelling of the origin would let the iframe
 * and the policy part without anything failing until the frame is blank.
 *
 * ⚠ **This module stays import-free.** `next.config.ts` reads it at build time
 * by relative path, where no `@/` alias resolves and nothing of the app may
 * load.
 */
export const PUBLIC_ATLAS_ORIGIN = 'https://sahajatlas.com'
