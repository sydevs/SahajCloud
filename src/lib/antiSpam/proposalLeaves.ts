import type { FlattenedField } from 'payload'

/** The string leaves of a client-authored field patch, split by the check each owes. */
export interface ProposalLeaves {
  /** Free text that must hold no URL, keyed by dotted path. */
  urlScan: Record<string, string>
  /** Values sitting in a `type: 'email'` column, to judge as addresses. */
  emails: Record<string, string>
  /**
   * A bound stopped the walk, so these maps are a PREFIX of the patch's leaves.
   *
   * ⚠ **A caller must refuse a truncated patch, never accept it** (#948). The
   * input that trips a bound is the input most likely to be hiding a link past
   * it: a long `description` spends the leaf budget before `title` is reached.
   */
  truncated: boolean
}

/**
 * Flatten a client-authored field patch into `{ 'address.street': 'see buy-now.example.com' }`
 * — the flat, dotted-path maps `checkNoUrls` and `checkEmailAllowed` take — classifying
 * each leaf by the column it sits in. Both anti-spam layers read this one derivation
 * (#948, `src/AGENTS.md`). `prefix` names the patch's own column, which this module cannot
 * know, so a refusal names a path the sender posted.
 *
 * ⚠ **The flattening is what makes the scan reach a nested field at all.** `checkNoUrls`
 * tests the **top level** only, so handing it the patch raw would wave through a link in
 * `address.street`. The dotted key also names the offending column to the sender.
 */
export function proposalLeaves(
  value: unknown,
  fields: FlattenedField[],
  prefix: string,
): ProposalLeaves {
  const leaves: ProposalLeaves = { urlScan: {}, emails: {}, truncated: false }
  collect(value, fields, prefix, 0, leaves)
  return leaves
}

function collect(
  value: unknown,
  fields: FlattenedField[],
  prefix: string,
  depth: number,
  into: ProposalLeaves,
): void {
  if (value == null) return
  if (depth > MAX_DEPTH || count(into) >= MAX_LEAVES) {
    into.truncated = true
    return
  }

  if (typeof value === 'string') {
    // An empty string trips neither check, so keeping it would spend leaf
    // budget a value that can trip one may need.
    if (value.trim() !== '') place(into, 'urlScan', prefix, value)
    return
  }

  if (Array.isArray(value)) {
    // An array field's `flattenedFields` describe its rows, so `fields` does
    // not change here.
    value.forEach((item, index) => collect(item, fields, `${prefix}[${index}]`, depth + 1, into))
    return
  }

  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (count(into) >= MAX_LEAVES) {
        into.truncated = true
        break
      }
      const field = fields.find((candidate) => candidate.name === key)
      const path = prefix ? `${prefix}.${key}` : key

      // ⚠ **Read the exemptions off the live config, never a list** (#920). `type: 'email'`
      // is Payload's own declaration, and `urlField` marks what it builds `custom.holdsUrl`
      // because a built URL column is indistinguishable from free text — so a URL column
      // added to the target collection is exempt the day it lands.
      if (typeof item === 'string') {
        if (field?.type === 'email') {
          if (item.trim() !== '') place(into, 'emails', path, item)
          continue
        }
        if (field?.custom?.holdsUrl === true) continue
      }

      // ⚠ **`fields` descends with the data, and only a string leaf is ever exempt.**
      // Resolving a dotted path instead reaches a column the patch never nested under:
      // payload's `getFieldByPath` keeps the parent's field list past a segment holding no
      // subfields, so `{ title: { website: … } }` resolved to the exempt top-level `website`.
      const nested = field && 'flattenedFields' in field ? field.flattenedFields : []
      collect(item, nested, path, depth + 1, into)
    }
  }
}

/**
 * Record a leaf under a key nothing else holds.
 *
 * ⚠ **A dotted path is not unique, because a submitter chooses the keys.**
 * `{ address: { 'street.note': <link>, street: { note: 'ok' } } }` composes one
 * path twice, and the later write discarded the link.
 */
function place(
  into: ProposalLeaves,
  bucket: 'urlScan' | 'emails',
  key: string,
  value: string,
): void {
  let unique = key
  for (let index = 1; unique in into.urlScan || unique in into.emails; index += 1) {
    unique = `${key}#${index}`
  }
  into[bucket][unique] = value
}

function count(leaves: ProposalLeaves): number {
  return Object.keys(leaves.urlScan).length + Object.keys(leaves.emails).length
}

/**
 * The patch is public input, so the walk is bounded both ways: a deeply nested object is
 * otherwise a stack overflow, and a wide one an unbounded allocation. `MAX_LEAVES` is
 * exported so a spec sizes fixtures off the bound.
 *
 * ⚠ **Both bounds are sized for a Lexical tree, because tripping either is a refusal**
 * — a bound a real proposal reaches refuses a real sender. `description` nests
 * `root → children → paragraph → children → text` before any formatting, and a list or a
 * quote adds two levels each; one formatted paragraph banks about 11 string leaves, mostly
 * Lexical's own keys. 200 refused a 20-paragraph description; 2000 clears about 180.
 */
export const MAX_LEAVES = 2000
const MAX_DEPTH = 20
