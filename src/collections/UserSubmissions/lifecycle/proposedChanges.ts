import type { FlattenedField } from 'payload'

import { diffArrays, diffWords } from 'diff'
import diff from 'microdiff'
import { toWords } from 'payload/shared'

import { formatDateTime } from '@/lib/datetime'
import { lexicalToPlainText } from '@/lib/richEditor/lexicalToPlainText'
import { describeSchedule } from '@/lib/schedule/summary'
import { isTranslationReader, translationRowsOf } from '@/plugins/translatableFields'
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
  /** A group line's field label, indented by depth; `text` is then its value. */
  label?: string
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
   * A group or schedule line by line: each line whole, so an edit never reads
   * as old and new fragments run together (`1915 Jan`).
   */
  lines?: DiffSegment[]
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
  /** What aligns the two sides: the field's path, or the schedule line's role. */
  key: string
  label?: string
  text: string
}

const display = (line: Line): string =>
  line.label === undefined ? line.text : `${line.label}:${line.text ? ` ${line.text}` : ''}`

const asSegment = (line: Line, kind: DiffSegment['kind']): DiffSegment => ({
  kind,
  text: line.text,
  ...(line.label === undefined ? {} : { label: line.label }),
})

/**
 * Line-level diff that pairs each changed line with its replacement. jsdiff, like
 * `git diff`, emits a changed run as all its removals then all its additions, so
 * two edited fields read as two blocks apart. Its `comparator` aligns the sides by
 * `key` instead, and a matched pair whose text differs is emitted old over new.
 */
function lineSegments(old: Line[], next: Line[]): DiffSegment[] {
  let oldPos = 0
  let newPos = 0
  return diffArrays(old, next, { comparator: (a, b) => a.key === b.key }).flatMap(
    (part): DiffSegment[] => {
      if (part.removed) {
        oldPos += part.count
        return part.value.map((line) => asSegment(line, 'removed'))
      }
      if (part.added) {
        newPos += part.count
        return part.value.map((line) => asSegment(line, 'added'))
      }
      const pairs = part.value.flatMap((_, offset): DiffSegment[] => {
        const was = old[oldPos + offset]!
        const now = next[newPos + offset]!
        return display(was) === display(now)
          ? [asSegment(now, 'same')]
          : [asSegment(was, 'removed'), asSegment(now, 'added')]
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

function fieldNamed(
  fields: FlattenedField[] | undefined,
  name: string,
): FlattenedField | undefined {
  return fields?.find((entry) => 'name' in entry && entry.name === name)
}

function nestedFields(field: FlattenedField | undefined): FlattenedField[] | undefined {
  return field && 'flattenedFields' in field
    ? (field.flattenedFields as FlattenedField[])
    : undefined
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
    const field = fieldNamed(current, segment)
    parts.push(fieldLabel(field, segment))
    current = nestedFields(field)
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
function isNoiseField(field: FlattenedField | undefined, key: string): boolean {
  if (key === 'mapboxId') return true
  if (!field) return false
  // A translatable field: its rows print as row ids, and a proposal writes the
  // reader beside them, so the reader is shown.
  if (translationRowsOf(field)) return true
  if ('virtual' in field && field.virtual) return !isTranslationReader(field)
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

/**
 * Render a group as `label: value` lines: the Events field labels and
 * `formatValue` renderings the reviewer already reads elsewhere in the diff.
 * Empty leaves are dropped.
 */
function renderLines(
  value: Record<string, unknown>,
  path: string,
  fields: FlattenedField[] | undefined,
  /** The whole document, for `admin.condition` — which reads both. */
  data: Record<string, unknown>,
  depth: number,
  respectConditions: boolean,
): Line[] {
  const pad = '  '.repeat(depth)
  const lines: Line[] = []

  // Ordered by the collection, not by the object's own keys: a proposal's patch
  // and a stored event enumerate theirs in different orders, so insertion order
  // rendered one group two ways across a new submission and an update — and the
  // word diff reported the reshuffle as a change.
  const keys = fields
    ? byDeclaration(Object.keys(value), (name) => name, declarationRank(fields))
    : Object.keys(value)

  for (const key of keys) {
    const child = value[key]
    const field = fieldNamed(fields, key)
    if (isNoiseField(field, key)) continue
    // Only inside a rendered group, where an inapplicable key is noise in a
    // block the reviewer still sees. Hiding a top-level field would drop a
    // proposed change from the diff entirely.
    if (respectConditions && isInapplicable(field, data, value)) continue
    const label = `${pad}${fieldLabel(field, key)}`
    const childPath = `${path}.${key}`

    if (isBlockValue(child)) {
      const nested = renderLines(
        child,
        childPath,
        nestedFields(field),
        data,
        depth + 1,
        respectConditions,
      )
      if (nested.length > 0) lines.push({ key: childPath, label, text: '' }, ...nested)
      continue
    }
    const rendered = formatValue(child, field)
    if (rendered !== null) lines.push({ key: childPath, label, text: rendered })
  }

  return lines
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
    found = fieldNamed(current, segment)
    if (!found) return undefined
    current = nestedFields(found)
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
    const field = fieldNamed(args.fields, key)
    // A group renders as labelled lines; a list or a reference renders as one
    // value, which is already the shortest honest way to show it.
    const grouped =
      !isReference(field) && (isBlockValue(args.before[key]) || isBlockValue(args.after[key]))
    const labelled = (side: Record<string, unknown>): Line[] => {
      const value = side[key]
      if (!isBlockValue(value)) {
        const text = formatValue(value, field)
        return text === null ? [] : [{ key, text }]
      }
      const groupFields = nestedFields(field)
      const applicable = renderLines(value, key, groupFields, side, 0, true)
      if (applicable.length > 0) return applicable
      // Not every condition means "does not apply" — the address group's mean
      // "don't reveal these until a place is picked", so a hand-typed submission
      // (no `mapboxId`) had its whole address filtered away. A condition trims
      // noise; it is never a reason to show the reviewer nothing.
      return renderLines(value, key, groupFields, side, 0, false)
    }
    const render = (side: Record<string, unknown>): Line[] => {
      const value = side[key]
      const schedule =
        isBlockValue(value) &&
        key === 'schedule' &&
        describeSchedule(value as Partial<EventSchedule>)
      if (!schedule) return labelled(side)
      return [
        { key: 'sentence', text: schedule.sentence },
        { key: 'notes', text: [schedule.zone, ...schedule.notes].join(' · ') },
      ]
    }
    const joined = (lines: Line[]) => (lines.length > 0 ? lines.map(display).join('\n') : null)
    let beforeLines = grouped ? render(args.before) : []
    let afterLines = grouped ? render(args.after) : []
    let before = grouped ? joined(beforeLines) : formatValue(args.before[key], field)
    let after = grouped ? joined(afterLines) : formatValue(args.after[key], field)
    // The patch reported this key, so something stored under it differs. Where
    // the rendering says otherwise, show the fields themselves: a schedule
    // sentence names no anchor for a running series, and `firstDate` is what the
    // rule and `lastDate` are computed from. Accept writes it either way.
    if (grouped && before === after) {
      beforeLines = labelled(args.before)
      afterLines = labelled(args.after)
      before = joined(beforeLines)
      after = joined(afterLines)
    }
    if (before === after) continue

    changes.push({
      path: key,
      label: labelForPath([key], args.fields),
      kind: before === null ? 'added' : after === null ? 'removed' : 'changed',
      before,
      after,
      ...(grouped
        ? { lines: lineSegments(beforeLines, afterLines) }
        : before !== null && after !== null
          ? { segments: wordSegments(before, after) }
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
