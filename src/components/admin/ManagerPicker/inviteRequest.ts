import type { InviteByEmailResponse } from '@/collections/Managers/endpoints/inviteByEmail'

/** What the picker does with an answer from `POST /api/managers/invite-by-email`. */
export type InviteOutcome = InviteByEmailResponse | { status: 'refused'; message: string }

/**
 * Ask the server to find, or with `name` create, the account an address
 * belongs to.
 *
 * No `locale`: the endpoint's gate resolves no per-locale role
 * (`docs/rules/access.md`, "What a check with no locale means").
 */
export async function requestInvite(email: string, name?: string): Promise<InviteOutcome> {
  try {
    const response = await fetch('/api/managers/invite-by-email', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name }),
    })
    const body = (await response.json().catch(() => null)) as
      InviteByEmailResponse | { errors?: { message?: string }[] } | null
    if (response.ok && body && 'status' in body) return body
    const message =
      (body && 'errors' in body && body.errors?.[0]?.message) ||
      'This person could not be invited. Please try again.'
    return { status: 'refused', message }
  } catch {
    return { status: 'refused', message: 'This person could not be invited. Please try again.' }
  }
}
