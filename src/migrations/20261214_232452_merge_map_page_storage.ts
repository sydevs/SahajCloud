import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

import type { LegacyLanguagePage } from '@/lib/migrations/mapPageStorage'
import { mergeMapPageStorage } from '@/lib/migrations/mapPageStorage'

/**
 * Move every service's map-page state into one record per page (#1396).
 *
 * The atlas address's ladder lived in `canonical_verification` and every other page's in a
 * flatter `canonical_pages` entry. `mergeMapPageStorage` turns the pair into one keyed record,
 * so ownership, the routing verdict and the search results survive under the address the checks
 * key them by. The column is dropped once every row is moved.
 *
 * ⚠ **One way.** The down migration restores the column empty: a record merged under a key
 * cannot be told from one the checks wrote there afterwards, and guessing would hand a service
 * another page's verdict. A rollback leaves the atlas address reading as unchecked, which the
 * next nightly run settles.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  const { rows } = await db.execute<{
    id: number
    site_domain: null | string
    site_page: null | string
    canonical_pages: Record<string, LegacyLanguagePage> | null
    canonical_verification: Record<string, unknown> | null
  }>(sql`
    SELECT "id", "site_domain", "site_page", "canonical_pages", "canonical_verification"
    FROM "clients"
    WHERE "canonical_verification" IS NOT NULL OR "canonical_pages" IS NOT NULL
  `)

  for (const row of rows) {
    const merged = mergeMapPageStorage({
      domain: row.site_domain,
      page: row.site_page,
      pages: row.canonical_pages,
      verification: row.canonical_verification,
    })
    await db.execute(sql`
      UPDATE "clients" SET "canonical_pages" = ${merged === null ? null : JSON.stringify(merged)}::jsonb
      WHERE "id" = ${row.id}
    `)
  }

  await db.execute(sql`
   ALTER TABLE "clients" DROP COLUMN "canonical_verification";`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "clients" ADD COLUMN "canonical_verification" jsonb;`)
}
