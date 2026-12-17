/**
 * Live-preview tokens — the credential the admin panel puts on a preview URL. The CMS signs
 * and the consumers verify, so only this service holds a key that can mint. A shared
 * `SAHAJCLOUD_PREVIEW_SECRET` could never do that: it rode on the URL, where browser history,
 * `Referer`, Sentry session replay and a script posting `location.href` all read it, and a
 * public bundle like the atlas widget cannot be given a symmetric key to check it with —
 * holding one means being able to mint one.
 *
 * ⚠ **This is a bearer credential for draft content, not an identity.** It says "the CMS
 * issued this, recently", never "who". Anything needing attribution wants a session, not this.
 */

import { base64url, importJWK, jwtVerify, SignJWT, type JWK, type KeyLike } from 'jose'

/**
 * How long a freshly minted token lives.
 *
 * Long enough that an editor does not lose the panel mid-sentence — the URL
 * re-resolves on save, so a working session keeps renewing it — and short
 * enough that a leaked one is worthless by the time anyone reads the log it
 * landed in.
 */
export const LIVE_PREVIEW_TOKEN_TTL_SECONDS = 45 * 60

/**
 * The JWS algorithm, pinned on both halves, so a token cannot talk us into `none`. The crypto is
 * `jose`'s, the same call as `lib/utilities/signedToken.ts` — Payload's own dependency already.
 *
 * ⚠ Not the same spelling as the Web Crypto algorithm, which is `Ed25519`. A
 * consumer importing a raw key needs that name; `jwtVerify` needs this one.
 */
const ALGORITHM = 'EdDSA'

/**
 * The configured key pair, imported once per process.
 *
 * ⚠ **The key is a JWK, not PKCS8.** PKCS8 cannot yield its own public half, and this service
 * needs both — it mints for the panel and verifies again what a consumer forwards back. A JWK
 * carries `x` beside `d`, so the two cannot drift apart into what looks like a forged token.
 */
interface LivePreviewKeys {
  sign: KeyLike | Uint8Array
  verify: KeyLike | Uint8Array
  /** Raw 32-byte public key — `x` is exactly that, base64url-encoded. */
  publicRaw: Uint8Array
}

// Held as the promise, not the resolved keys, so concurrent callers share one import. A
// malformed or absent key resolves to `null` and is cached as such: it is config, and
// retrying per request would repeat the same failure at request cost.
let keys: Promise<LivePreviewKeys | null> | undefined

async function getKeys(keyBase64: string | undefined): Promise<LivePreviewKeys | null> {
  keys ??= (async () => {
    if (!keyBase64) return null

    try {
      const jwk = JSON.parse(atob(keyBase64.replace(/\s/g, ''))) as JWK
      // `key_ops` and `ext` describe the private key, and importing a verify
      // key that still claims `sign` is refused.
      const { d: _d, key_ops: _ops, ext: _ext, ...publicJwk } = jwk
      if (!publicJwk.x) return null

      return {
        sign: await importJWK(jwk, ALGORITHM),
        verify: await importJWK(publicJwk, ALGORITHM),
        publicRaw: base64url.decode(publicJwk.x),
      }
    } catch {
      return null
    }
  })()

  return keys
}

/** Test seam: drops the cached keys so a spec can swap the configured value. */
export function resetLivePreviewKeyCache(): void {
  keys = undefined
}

/**
 * The raw 32-byte public key, for handing to a consumer that must verify.
 *
 * `null` when no key is configured — the same "live preview is simply not
 * available" state every other entry point degrades to.
 */
export async function livePreviewPublicKey(
  keyBase64: string | undefined,
): Promise<Uint8Array | null> {
  return (await getKeys(keyBase64))?.publicRaw ?? null
}

/**
 * Mints a token, or `null` when no signing key is configured. It binds `{ exp }`, nothing else.
 *
 * ⚠ **`null` is a supported outcome, not an error.** An environment with no key — a fresh
 * checkout, a preview deploy that never had the variable — renders the panel without preview.
 *
 * ⚠ **There is deliberately no audience claim.** One named the API-client role that could
 * redeem the token, and it was dropped in #788: the client key on the request already decides
 * which collections are readable, so the claim narrowed only which *surface* a leaked token
 * unlocked drafts on. Path binding broke on WeMeditateWeb's `/en/*` redirect, the atlas's
 * in-app navigation and a slug renamed mid-edit — each a silent failure, not an error.
 */
export async function mintLivePreviewToken(
  keyBase64: string | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<string | null> {
  const pair = await getKeys(keyBase64)
  if (!pair) return null

  // ⚠ **The expiry is bucketed, and there is no `iat`, so that consecutive mints are
  // byte-identical.** Payload reassigns the iframe's `src` whenever the preview URL changes by
  // value, and re-resolves it on every save (`pages` autosaves every 60s) — so a per-second
  // claim would reload the panel each minute. A token lives between one and two TTLs.
  const bucket = Math.floor(nowSeconds / LIVE_PREVIEW_TOKEN_TTL_SECONDS)

  return new SignJWT({})
    .setProtectedHeader({ alg: ALGORITHM })
    .setExpirationTime((bucket + 2) * LIVE_PREVIEW_TOKEN_TTL_SECONDS)
    .sign(pair.sign)
}

/**
 * Verifies a token against a raw 32-byte Ed25519 public key — the shape a
 * consumer holds.
 *
 * Lives here, beside the minter, so this repo's own specs can prove a minted
 * token verifies. Both consumers carry their own copy of this check, because
 * neither imports from this repo; `tests/unit/live-preview-token.spec.ts` is
 * the shared reference.
 *
 * Returns false for every failure and never says which. A caller learning *why*
 * its token was refused learns how to forge a better one.
 */
export async function verifyLivePreviewToken(
  token: string,
  publicKeyRaw: Uint8Array,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      publicKeyRaw as BufferSource,
      'Ed25519',
      false,
      ['verify'],
    )

    await jwtVerify(token, key, {
      algorithms: [ALGORITHM],
      currentDate: new Date(nowSeconds * 1000),
    })

    return true
  } catch {
    return false
  }
}

/**
 * Verifies a token against **this service's own** configured key — the half the
 * CMS needs when a consumer forwards one back to the API.
 */
export async function verifyOwnLivePreviewToken(
  token: string,
  keyBase64: string | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const pair = await getKeys(keyBase64)
  if (!pair) return false

  try {
    await jwtVerify(token, pair.verify, {
      algorithms: [ALGORITHM],
      currentDate: new Date(nowSeconds * 1000),
    })

    return true
  } catch {
    return false
  }
}
