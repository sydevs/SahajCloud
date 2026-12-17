/**
 * One authenticated GET, for an adapter's `verifyCredentials`. Returns the
 * provider's message, or `null` when it is satisfied.
 *
 * Shared because the status → message mapping is not a per-provider decision: a
 * 401 is a refused credential and a 404 a missing resource, whoever answered.
 * The URL, the auth header and any pre-request check stay in the adapter.
 *
 * `messages` overrides the two sentences only the caller can write: `missing`,
 * because only it knows which resource the URL named, and `refused`, because a
 * 401 need not accuse the API key — CleverReach's token has already proved it.
 */
export async function probeCredentials(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  messages: { missing?: string; refused?: string } = {},
): Promise<string | null> {
  const response = await fetch(url, { headers, signal })
  if (response.ok) return null

  if (response.status === 401 || response.status === 403) {
    return messages.refused ?? 'that API key was refused.'
  }
  if (response.status === 404) {
    return messages.missing ?? 'that list id does not exist on this account.'
  }
  // A 5xx is the provider having a bad moment rather than the credential being
  // wrong, so it answers the same "cannot prove it, do not block" the caller's
  // transport catch gives.
  if (response.status >= 500) return null

  return `the provider answered ${response.status}.`
}
