import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// Data only — no DDL; the `.json` is the prior snapshot re-stamped
// (`src/migrations/AGENTS.md`).
//
// A hidden class on a reminder stage has no next check (#1120): nobody is chased about a class
// nobody can see. A save clears the date, so this clears it on the rows last saved before that
// rule, 29 in production on 2026-12-31. `ExpireEvents` does not check, so it would chase them.
//
// ⚠ Of the versions, only the "latest" row is cleared, and only where it is hidden at a reminder
// stage itself: an event's update loads the document it changes from that row.
//
// ⚠ **One way.** The down migration restores nothing: the next publish sets a new date.

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    WITH cleared AS (
      UPDATE "events" SET "next_check_at" = NULL
      WHERE "_status" = 'draft'
        AND "verification_stage" IN ('verified', 'reminded', 'escalated', 'urgent')
        AND "next_check_at" IS NOT NULL
      RETURNING "id"
    )
    UPDATE "_events_v" v SET "version_next_check_at" = NULL
    FROM cleared c
    WHERE v."parent_id" = c."id" AND v."latest" IS TRUE
      AND v."version__status" = 'draft'
      AND v."version_verification_stage" IN ('verified', 'reminded', 'escalated', 'urgent')`)
}

export async function down(_args: MigrateDownArgs): Promise<void> {}
