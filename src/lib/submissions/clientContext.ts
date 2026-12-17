/**
 * The `submissionData` keys the **client** writes about itself, not answers a visitor typed.
 *
 * Two owners, so it lives in neither: `UserSubmissions` derives `URL_EXEMPT_KEYS` from it — a
 * crash report names the page it happened on, and a host URL *is* a URL — and `Forms` refuses
 * a field named after one, because the context is appended after the answers and would
 * silently replace the visitor's.
 *
 * ⚠ **Deliberately not all of `BASE_SUBMISSION_KEYS`.** The intake *reads* the `name` and
 * `subject` answers (`upsertUserByEmail`, `composeSubject`), so reserving those real Contact
 * Form questions would make that form unsaveable.
 */
export const CLIENT_CONTEXT_KEYS = ['locale', 'path', 'hostUrl', 'userAgent', 'error'] as const
