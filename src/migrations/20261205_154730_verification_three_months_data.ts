import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

// Data only — no DDL; the `.json` is the prior snapshot re-stamped
// (`src/migrations/AGENTS.md`).
//
// The re-verification period's default moves from Monthly to 3 Months, and every manager still
// on Monthly moves with it (owner decision, 2026-12-05). A manager who chose 3 or 6 months keeps
// it, and one with no value stored already resolves to the new default.
//
// Their verified classes move too: a class verified on the 30-day cadence is next checked 30 days
// after its confirmation, so its pending check moves 60 days on, to where the 90-day cadence would
// have put it — capped at the schedule's end, which is what the watermark rule does on a verify.
// A class whose check is the schedule's end already is left alone, and so is one past "verified":
// its reminders have gone out, and confirming answers them.
//
// ⚠ **Events first.** They find their managers by the stored Monthly the second statement
// rewrites. Of the versions, only the "latest" row moves, and only where it held the same date:
// an event's update loads the document it changes from that row.
//
// ⚠ **One way.** The down migration restores nothing: a manager moved here cannot be told from one
// who chose 3 months since.

const MOVING_MANAGERS = sql`
  SELECT "id" FROM "managers"
  WHERE coalesce("notification_preferences" -> 'event_verification' ->> 'frequency', '') IN ('', 'Monthly')`

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    WITH targets AS (
      SELECT
        e."id",
        e."next_check_at" AS old_at,
        LEAST(
          e."next_check_at" + interval '60 days',
          CASE WHEN e."inactive" IS TRUE THEN NULL ELSE e."schedule_last_date" END
        ) AS new_at
      FROM "events" e
      WHERE e."manager_id" IN (${MOVING_MANAGERS})
        AND e."verification_stage" = 'verified'
        AND e."next_check_at" IS NOT NULL
        AND (
          e."inactive" IS TRUE
          OR e."schedule_last_date" IS NULL
          OR e."next_check_at" < e."schedule_last_date"
        )
    ),
    moved AS (
      UPDATE "events" e SET "next_check_at" = t.new_at
      FROM targets t WHERE e."id" = t."id"
      RETURNING e."id"
    )
    UPDATE "_events_v" v SET "version_next_check_at" = t.new_at
    FROM targets t
    WHERE v."parent_id" = t."id" AND v."latest" IS TRUE AND v."version_next_check_at" = t.old_at`)

  await db.execute(sql`
    UPDATE "managers"
    SET "notification_preferences" = jsonb_set(
      "notification_preferences",
      '{event_verification,frequency}',
      '"3 Months"'::jsonb
    )
    WHERE jsonb_typeof("notification_preferences" -> 'event_verification') = 'object'
      AND "notification_preferences" -> 'event_verification' ->> 'frequency' = 'Monthly'`)
}

export async function down(_args: MigrateDownArgs): Promise<void> {}
