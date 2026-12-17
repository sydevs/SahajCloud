import type { CollectionBeforeOperationHook, Where } from 'payload'

import { isVersionsRead } from '@/lib/utilities/versionsRead'

/**
 * Filters `find` and `count` to the requested locale.
 *
 * A meditation document belongs to a single locale through its own `locale`
 * field, rather than PayloadCMS's field-level localization, so the scope is a
 * `where` clause rather than a translation layer.
 *
 * Skipped for a versions read, where `locale` is not a queryable path (#745),
 * for `findByID`, for `locale=all`, and for every write.
 */
export const filterMeditationsByLocale: CollectionBeforeOperationHook = ({ operation, args }) => {
  // Only filter find, count, and deprecated 'read' operations
  if (operation !== 'find' && operation !== 'count' && operation !== 'read') {
    return args
  }

  // A versions read arrives as `read` too, and cannot carry a document filter.
  if (isVersionsRead(operation, args)) {
    return args
  }

  const locale = args.req?.locale

  // Skip filtering when locale is 'all' or not specified
  if (!locale || locale === 'all') {
    return args
  }

  // For deprecated 'read' operation, args could be find or findByID.
  // findByID args have an `id` property — skip filtering for those.
  if ('id' in args) {
    return args
  }

  // Build locale filter
  const localeFilter: Where = { locale: { equals: locale } }

  // Merge with existing where clause using AND logic
  const existingWhere = args.where
  if (existingWhere && Object.keys(existingWhere).length > 0) {
    args.where = {
      and: [existingWhere, localeFilter],
    }
  } else {
    args.where = localeFilter
  }

  return args
}
