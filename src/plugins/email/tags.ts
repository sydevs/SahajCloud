import type { ProjectSlug } from '@/payload-types'

/**
 * Resend tags: name/value pairs a send carries, which Resend hands back on
 * every webhook event about that message. The responsibility email carries
 * who it went to and what it named, so a bounce can tell someone who can fix
 * the address (`src/app/(payload)/api/webhooks/resend/`).
 *
 * The writer and the reader live here together because the names are a
 * contract between them and nothing else checks it.
 *
 * ⚠ **Resend refuses the whole send over a malformed tag**: a name or value may
 * hold ASCII letters, digits, `_` and `-` only, at most 256 characters. Every
 * value below is built from ids and slugs and is still sanitised on the way out.
 */
export interface EmailTag {
  name: string
  value: string
}

const TAG_MAX = 256
const UNSAFE = /[^A-Za-z0-9_-]/g

/** The `kind` tag of a responsibility email. */
export const RESPONSIBILITY_KIND = 'responsibility'

/** Collections whose ids a responsibility email's tags carry. */
const DOCUMENT_TAGS = ['clients', 'events', 'pages', 'regions'] as const

export type TaggedCollection = (typeof DOCUMENT_TAGS)[number]

const clean = (value: string) => value.replace(UNSAFE, '_').slice(0, TAG_MAX)

/**
 * Ids joined with `-`, as many as fit in one value. A bounce notice names those.
 * shortcut: ids past the 256-character limit go unnamed in a bounce notice; split across tags if one email ever names that many.
 */
function joinIds(ids: (number | string)[]): string {
  let value = ''
  for (const id of ids.map((each) => clean(String(each)))) {
    const next = value ? `${value}-${id}` : id
    if (next.length > TAG_MAX) break
    value = next
  }
  return value
}

/** The tags a responsibility email is sent with. */
export function responsibilityTags({
  assigner,
  documents,
  manager,
  project,
}: {
  assigner?: number | string | null
  documents: { collection: string; ids: (number | string)[] }[]
  manager: number | string
  project: ProjectSlug
}): EmailTag[] {
  const tags: EmailTag[] = [
    { name: 'kind', value: RESPONSIBILITY_KIND },
    { name: 'manager', value: clean(String(manager)) },
    { name: 'project', value: clean(project) },
  ]
  if (assigner !== undefined && assigner !== null) {
    tags.push({ name: 'assigner', value: clean(String(assigner)) })
  }
  for (const { collection, ids } of documents) {
    if ((DOCUMENT_TAGS as readonly string[]).includes(collection) && ids.length > 0) {
      tags.push({ name: collection, value: joinIds(ids) })
    }
  }
  return tags
}

/** A responsibility email's tags, read back from a webhook event. */
export interface ResponsibilityTags {
  assigner: null | number
  documents: Partial<Record<TaggedCollection, number[]>>
  manager: number
  project: string
}

/** Read a webhook event's tags back, or `null` for any other kind of email. */
export function readResponsibilityTags(
  tags: Record<string, string> | undefined,
): null | ResponsibilityTags {
  if (tags?.kind !== RESPONSIBILITY_KIND) return null
  const manager = Number(tags.manager)
  if (!Number.isInteger(manager)) return null
  const ids = (value = '') =>
    value
      .split('-')
      .map(Number)
      .filter((id) => Number.isInteger(id) && id > 0)
  const [assigner] = ids(tags.assigner)
  return {
    assigner: assigner ?? null,
    documents: Object.fromEntries(
      DOCUMENT_TAGS.map((collection) => [collection, ids(tags[collection])]).filter(
        ([, list]) => list.length > 0,
      ),
    ),
    manager,
    project: tags.project ?? '',
  }
}
