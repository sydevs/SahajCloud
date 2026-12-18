import type { FlattenedField } from 'payload'

import { diffArrays, diffWords } from 'diff'
import diff from 'microdiff'
import { toWords } from 'payload/shared'

import { formatDateTime } from '@/lib/datetime'
import { lexicalToPlainText } from '@/lib/richEditor/lexicalToPlainText'
import { describeSchedule } from '@/lib/schedule/summary'
import type { EventSchedule } from '@/types/schedule'

/**
 * What a submission would change, field by field — the reviewer's whole job in
 * one list. `microdiff` reports the typed entries; everything here is what it
 * cannot know. Computed in the `proposedChanges` virtual field's `afterRead`,
 * the only place both sides exist: the browser holds no copy of the target.
 */

/** A run of text within a word-level diff, or one line of a line-level diff. */
export interface DiffSegment {
  text: string
  kind: 'same' | 'added' | 'removed'
}

/** One field's before/after, already formatted for display. */
export interface ProposedChange {
  /** Dotted path, e.g. `schedule.firstDate`. Stable key for React. */
  path: string
  /** Human label from the Events field config, e.g. `Schedule › First Date`. */
  label: string
  kind: 'added' | 'changed' | 'removed'
  before: string | null
  after: string | null
  /**
   * Word-level diff of `before` → `after`, for values long enough that showing
   * both in full buries the edit. Absent for short values, where two lines are
   * already the clearest thing to read.
   */
  segments?: DiffSegment[]
  /**
   * Line-level diff of a two-sided group or schedule: each line whole, so an
   * edit never reads as old and new fragments run together (`1915 Jan`).
   */
  lines?: DiffSegment[]
  /**
   * This entry is a rendered group (`key: value` lines), not prose — so the
   * renderer can emphasise the keys. Flagged here rather than sniffed from the
   * text, which would mistake any multi-line description for a group.
   */
  block?: true
}

/**
 * Values at least this long get a word-level diff instead of two whole lines.
 * A phone number or a venue name is quicker to compare side by side; a
 * paragraph of description is not.
 */
const WORD_DIFF_MIN_LENGTH = 60

/**
 * `diffWords` from `diff` (jsdiff), never a character-level differ: those shred
 * prose into single letters — "main hall" to "annexe building" came back as
 * `m`/`a`/`i`/`n`/`n`/`exe`. Runs server-side in the `proposedChanges`
 * afterRead, so the package never reaches the admin bundle.
 */
function wordSegments(before: string, after: string): DiffSegment[] {
  return diffWords(before, after).map((part) => ({
    text: part.value,
    kind: part.added ? 'added' : part.removed ? 'removed' : 'same',
  }))
}

interface Line {
  /** What aligns the two sides: a group line's `Label:`, or a schedule line's position. */
  key: string
  text: string
}

/**
 * Line-level diff that pairs each changed line with its replacement. jsdiff, like
 * `git diff`, emits a changed run as all its removals then all its additions, so
 * two edited fields read as two blocks apart. Its `comparator` aligns the sides by
 * `key` instead, and a matched pair whose text differs is emitted old over new.
 */
function lineSegments(before: string, after: string, block: boolean): DiffSegment[] {
  const keyed = (text: string): Line[] =>
    text.split('\n').map((line, index) => ({
      // A line with no label, such as a multi-line value's continuation, aligns only with itself.
      key: block ? (/^(\s*[^:]+):/.exec(line)?.[1] ?? line) : String(index),
      text: line,
    }))
  const old = keyed(before)
  const next = keyed(after)

  let oldPos = 0
  let newPos = 0
  return diffArrays(old, next, { comparator: (a, b) => a.key === b.key }).flatMap(
    (part): DiffSegment[] => {
      if (part.removed) {
        oldPos += part.count
        return part.value.map(({ text }) => ({ kind: 'removed', text }))
      }
      if (part.added) {
        newPos += part.count
        return part.value.map(({ text }) => ({ kind: 'added', text }))
      }
      const pairs = part.value.flatMap((_, offset): DiffSegment[] => {
        const was = old[oldPos + offset]!.text
        const now = next[newPos + offset]!.text
        return was === now
          ? [{ kind: 'same', text: now }]
          : [
              { kind: 'removed', text: was },
              { kind: 'added', text: now },
            ]
      })
      oldPos += part.count
      newPos += part.count
      return pairs
    },
  )
}

/**
 * Bookkeeping a reviewer can't act on. `id`/`_status` are not proposable
 * (see `validateProposal`), and the timestamps differ on every read.
 */
const OMITTED_ROOTS = new Set(['id', '_status', 'createdAt', 'updatedAt', 'deletedAt'])

function isLexicalValue(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'root' in value
}

/**
 * Render a stored value as something a manager can compare at a glance.
 * Returns `null` for "no value", so an added field reads as blank → value
 * rather than `"undefined" → value`.
 */
export function formatValue(value: unknown, field?: FlattenedField): string | null {
  if (value == null || value === '') return null
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'

  const option = optionLabel(field, value)
  if (option !== null) return option

  // A stored instant is unreadable as `2026-09-03T16:30:00.000Z`, and diffing
  // it word by word produces nonsense like `2026-«-07»«+09»-«-18T16»«+03T16»`.
  // Formatted first, the diff lands on whole date parts a human can compare.
  if (field?.type === 'date' && typeof value === 'string') {
    const formatted = formatInstant(value)
    if (formatted) return formatted
  }

  if (Array.isArray(value)) {
    const parts = value
      .map((entry) => formatValue(entry, field))
      .filter((part): part is string => part != null)
    return parts.length > 0 ? parts.join(', ') : null
  }

  // Rich text — compare what a reader would actually see, not the node tree.
  if (isLexicalValue(value)) return lexicalToPlainText(value) || null

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    // A populated relationship: name it rather than printing its row.
    if (typeof record.title === 'string') return record.title
    if (typeof record.name === 'string') return record.name
    if (record.id != null) return `#${String(record.id)}`
    return JSON.stringify(value)
  }

  return String(value)
}

/**
 * `3 Sep 2026, 16:30 UTC` — fixed locale and zone on purpose. Server-side,
 * anything locale- or machine-timezone-dependent renders differently per
 * deploy. The one dated group with a zone of its own, the schedule, is read
 * by `describeSchedule` instead.
 */
function formatInstant(value: string): string | null {
  const text = formatDateTime(value, 'UTC')
  return text ? `${text} UTC` : null
}

/**
 * Only a string label is readable here. A label function needs an i18n context,
 * and this module is pure — it takes the field list, never a `req`.
 */
function fieldLabel(field: FlattenedField | undefined, fallback: string): string {
  const label = field && 'label' in field ? field.label : undefined
  return typeof label === 'string' ? label : toWords(fallback)
}

/**
 * A select stores its option's *value*, which is rarely what the option is
 * called: a schedule read `Repeats: WEEKLY / On Days: TH / Day: MO`, three
 * different vocabularies for a reviewer to decode. The field already carries
 * the wording the admin form shows — use it.
 */
function optionLabel(field: FlattenedField | undefined, value: unknown): string | null {
  // `options` is guaranteed by Payload's own types but not by the shape of a
  // hand-built field list, and a select with none simply has no label to give.
  if (!field || field.type !== 'select' || !Array.isArray(field.options)) return null
  const match = field.options.find((option) =>
    typeof option === 'string' ? option === value : option.value === value,
  )
  if (match == null) return null
  if (typeof match === 'string') return match
  return typeof match.label === 'string' ? match.label : match.value
}

/**
 * Label a diff path from the Events config, so the reviewer reads
 * "Online URL" rather than `onlineUrl` — and so the wording can never drift
 * from the collection, because it *is* the collection's.
 */
export function labelForPath(path: (string | number)[], fields?: FlattenedField[]): string {
  const parts: string[] = []
  let current = fields

  for (const segment of path) {
    if (typeof segment === 'number') {
      // An array index — nothing to descend into, just number the row.
      parts.push(`#${segment + 1}`)
      current = undefined
      continue
    }
    const field = current?.find((entry) => 'name' in entry && entry.name === segment)
    parts.push(fieldLabel(field, segment))
    current =
      field && 'flattenedFields' in field ? (field.flattenedFields as FlattenedField[]) : undefined
  }

  return parts.join(' › ')
}

/**
 * Lexical rich text is a plain object too, and emphatically not a block to
 * render: YAML-ing a description turned it into `Root: / Type: root /
 * Children: [{...}]`. `formatValue` already renders it as the words a reader
 * would see, so it stays on the scalar path.
 */
function isBlockValue(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && !Array.isArray(value) && !isLexicalValue(value)
  )
}

/**
 * A relationship or upload value is a **reference to name**, never a group to
 * expand. A populated one is a plain object like any group, so without this a
 * proposed manager rendered as their entire row — id, roles, email, every
 * notification preference — instead of `Manager: Jane Doe`.
 */
function isReference(field: FlattenedField | undefined): boolean {
  return field?.type === 'relationship' || field?.type === 'upload'
}

/**
 * Values the system computes or the UI hides — noise inside a rendered group.
 * The schedule alone carries `icalRule`, `upcomingDates` and `lastDate`, all
 * derived from the dates beside them, plus the opaque Mapbox id behind the
 * address search box.
 */
function isNoiseField(
  field: FlattenedField | undefined,
  key: string,
  fields: FlattenedField[] | undefined,
): boolean {
  if (key === 'mapboxId') return true
  if (!field) return false
  // A translatable field (`translatableFieldsPlugin`): its rows print as row ids,
  // and a proposal writes the computed field beside them, so the computed one is shown.
  const declares = (name: string) => fields?.some((entry) => 'name' in entry && entry.name === name)
  if (key.endsWith('Translations') && declares(key.slice(0, -'Translations'.length))) return true
  if ('virtual' in field && field.virtual) return !declares(`${key}Translations`)
  return Boolean(field.admin?.hidden)
}

/**
 * A schedule keeps every recurrence sub-field in one row of columns, so a weekly
 * event still carries whatever was last typed into the monthly ones — nine
 * unrelated keys describing state with no effect. `admin.condition` is the rule
 * the admin form hides them by, so ask it rather than pairing keys up here.
 */
function isInapplicable(
  field: FlattenedField | undefined,
  data: Record<string, unknown>,
  siblingData: Record<string, unknown>,
): boolean {
  const condition = field?.admin?.condition
  if (typeof condition !== 'function') return false
  try {
    return !condition(data, siblingData, {
      blockData: {},
      operation: 'update',
      path: [],
      user: null,
    })
  } catch {
    // A condition wanting more context than a diff has (a signed-in user, a
    // block's own data) is no reason to hide a value the reviewer may need.
    return false
  }
}

/** Rank of a name the field list doesn't declare — sorted last, order kept. */
const UNRANKED = Number.MAX_SAFE_INTEGER

/**
 * Where the collection declares each field, by name. `flattenedFields` is
 * depth-first in declaration order — the order a manager reads down the Events
 * form, tabs and collapsibles flattened away. Re-derived from the live config
 * on every call, so moving a field in `Events.ts` moves it in the diff.
 */
function declarationRank(fields?: FlattenedField[]): Map<string, number> {
  const rank = new Map<string, number>()
  fields?.forEach((field, index) => {
    if ('name' in field && !rank.has(field.name)) rank.set(field.name, index)
  })
  return rank
}

/**
 * Sort by where the collection declares each name. A name the config doesn't
 * know about sorts last in its own order rather than being dropped — an
 * unrecognised key is exactly the kind of thing a reviewer should see.
 */
function byDeclaration<T>(items: T[], nameOf: (item: T) => string, rank: Map<string, number>): T[] {
  // `sort` is stable, so equal ranks (two unknown names) keep their order.
  return [...items].sort(
    (a, b) => (rank.get(nameOf(a)) ?? UNRANKED) - (rank.get(nameOf(b)) ?? UNRANKED),
  )
}

/** The group's keys in the order the collection declares them. */
function orderedKeys(value: Record<string, unknown>, fields?: FlattenedField[]): string[] {
  if (!fields) return Object.keys(value)
  return byDeclaration(Object.keys(value), (key) => key, declarationRank(fields))
}

/**
 * Render a group as YAML-ish `label: value` lines. Hand-rolled, not a YAML
 * library: the point is not to serialise the stored object but to print the
 * Events field labels and `formatValue` renderings the reviewer already reads
 * elsewhere in the diff. Empty leaves are dropped.
 */
function renderGroupYaml(
  value: unknown,
  fields?: FlattenedField[],
  /** The whole document, for `admin.condition` — which reads both. */
  data: Record<string, unknown> = {},
  depth = 0,
): string {
  const filtered = renderLines(value, fields, data, depth, true)
  if (filtered) return filtered
  // Not every condition means "does not apply" — the address group's mean
  // "don't reveal these until a place is picked", so a hand-typed submission
  // (no `mapboxId`) had its whole address filtered away. A condition trims
  // noise; it is never a reason to show the reviewer nothing.
  return renderLines(value, fields, data, depth, false)
}

function renderLines(
  value: unknown,
  fields: FlattenedField[] | undefined,
  data: Record<string, unknown>,
  depth: number,
  respectConditions: boolean,
): string {
  if (!isBlockValue(value)) return formatValue(value) ?? ''
  const pad = '  '.repeat(depth)
  const lines: string[] = []

  // Ordered by the collection, not by the object's own keys: a proposal's patch
  // and a stored event enumerate theirs in different orders, so insertion order
  // rendered one group two ways across a new submission and an update — and the
  // word diff reported the reshuffle as a change.
  for (const key of orderedKeys(value, fields)) {
    const child = value[key]
    const field = fields?.find((entry) => 'name' in entry && entry.name === key)
    if (isNoiseField(field, key, fields)) continue
    // Only inside a rendered group, where an inapplicable key is noise in a
    // block the reviewer still sees. Hiding a top-level field would drop a
    // proposed change from the diff entirely.
    // A translatable reader carries no condition; its rows hold the declared one.
    const rows = fields?.find((entry) => 'name' in entry && entry.name === `${key}Translations`)
    if (respectConditions && isInapplicable(rows ?? field, data, value)) continue
    const label = fieldLabel(field, key)
    const nested =
      field && 'flattenedFields' in field ? (field.flattenedFields as FlattenedField[]) : undefined

    if (isBlockValue(child)) {
      const block = renderLines(child, nested, data, depth + 1, respectConditions)
      if (block.trim()) lines.push(`${pad}${label}:`, block)
      continue
    }
    const rendered = formatValue(child, field)
    if (rendered !== null) lines.push(`${pad}${label}: ${rendered}`)
  }

  return lines.join('\n')
}

/**
 * Diff the target event against what it would become. `before` is the existing
 * event for an update proposal, or the new-event defaults for a fresh listing —
 * in which case every entry naturally reads as an addition.
 */
/** The field a diff path lands on, for type-aware formatting. */
function fieldAtPath(
  path: (string | number)[],
  fields?: FlattenedField[],
): FlattenedField | undefined {
  let current = fields
  let found: FlattenedField | undefined
  for (const segment of path) {
    if (typeof segment === 'number') continue
    found = current?.find((entry) => 'name' in entry && entry.name === segment)
    if (!found) return undefined
    current = 'flattenedFields' in found ? (found.flattenedFields as FlattenedField[]) : undefined
  }
  return found
}

export function buildProposedChanges(args: {
  before: Record<string, unknown>
  after: Record<string, unknown>
  fields?: FlattenedField[]
}): ProposedChange[] {
  const entries = diff(args.before, args.after).filter(
    (entry) => !OMITTED_ROOTS.has(String(entry.path[0])),
  )

  // Two kinds of root are judged whole rather than key by key. **Groups**: seven
  // separate "Address › …" rows said which keys moved, never what the address
  // now reads as. **Arrays**: microdiff reports a hasMany list per index, so one
  // added language surfaced as `Languages › #2`, a row number relating to nothing.
  const wholeKeys = new Set<string>()
  const isWhole = (value: unknown) => isBlockValue(value) || Array.isArray(value)
  for (const entry of entries) {
    const key = String(entry.path[0])
    if (isWhole(args.before[key]) || isWhole(args.after[key])) wholeKeys.add(key)
  }

  const changes: ProposedChange[] = []

  for (const key of wholeKeys) {
    const field = args.fields?.find((entry) => 'name' in entry && entry.name === key)
    const nested =
      field && 'flattenedFields' in field ? (field.flattenedFields as FlattenedField[]) : undefined
    // A group renders as labelled lines; a list or a reference renders as one
    // value, which is already the shortest honest way to show it.
    const expandable = !isReference(field)
    const render = (side: Record<string, unknown>) => {
      const value = side[key]
      if (!expandable || !isBlockValue(value)) return formatValue(value, field)
      if (key === 'schedule') {
        const described = describeSchedule(value as Partial<EventSchedule>)
        if (described) return [described.sentence, described.notes.join(' · ')].join('\n')
      }
      return renderGroupYaml(value, nested, side) || null
    }
    const before = render(args.before)
    const after = render(args.after)
    if (before === after) continue

    const grouped = expandable && (isBlockValue(args.before[key]) || isBlockValue(args.after[key]))
    // A schedule sentence is prose: bolding up to its first colon would split `7:30`.
    const block = grouped && key !== 'schedule'
    changes.push({
      path: key,
      label: labelForPath([key], args.fields),
      kind: before === null ? 'added' : after === null ? 'removed' : 'changed',
      before,
      after,
      ...(block ? { block: true as const } : {}),
      // Only a two-sided edit is diffed. An addition or a removal is one whole
      // `+`/`−` side with nothing to compare it against.
      ...(before !== null && after !== null
        ? grouped
          ? { lines: lineSegments(before, after, block) }
          : { segments: wordSegments(before, after) }
        : {}),
    })
  }

  const scalars = entries
    .filter((entry) => !wholeKeys.has(String(entry.path[0])))
    .map((entry): ProposedChange => {
      const field = fieldAtPath(entry.path, args.fields)
      const before = 'oldValue' in entry ? formatValue(entry.oldValue, field) : null
      const after = 'value' in entry ? formatValue(entry.value, field) : null

      const longEdit =
        before !== null &&
        after !== null &&
        (before.length >= WORD_DIFF_MIN_LENGTH || after.length >= WORD_DIFF_MIN_LENGTH)

      return {
        path: entry.path.join('.'),
        label: labelForPath(entry.path, args.fields),
        ...(longEdit ? { segments: wordSegments(before, after) } : {}),
        // Classify by what the reviewer sees, not by microdiff's key-level
        // verdict. A column that held `null` and now holds a value is a
        // CHANGE to microdiff, but plainly an addition to a human.
        kind: before === null ? 'added' : after === null ? 'removed' : 'changed',
        before,
        after,
      }
    })
    // Formatting can collapse a raw difference to no visible difference at all
    // (`null` vs `''`, an unchanged relationship rendered by title). Showing
    // those would tell a reviewer something changed when nothing they can see did.
    .filter((change) => change.before !== change.after)

  // Read in the order the Events form reads. Blocks were emitted before
  // scalars and each set in whatever order microdiff walked them, so the same
  // event's diff listed Languages, Address, Schedule, then the contact row —
  // an order matching neither the form nor anything else the reviewer knows.
  return byDeclaration(
    [...changes, ...scalars],
    (change) => change.path.split('.')[0]!,
    declarationRank(args.fields),
  )
}
