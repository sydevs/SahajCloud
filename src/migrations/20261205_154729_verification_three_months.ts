import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "managers" ALTER COLUMN "notification_preferences" SET DEFAULT '{"invitation":{"frequency":"Immediate","method":"email"},"event_verification":{"frequency":"3 Months","method":"email"},"event_registration":{"frequency":"Daily","method":"email"},"new_proposals":{"frequency":"Daily","method":"email"},"open_items":{"frequency":"Monthly","method":"email"},"refused_signups":{"frequency":"Daily","method":"email"},"statistics":{"frequency":"Monthly","method":"email"}}'::jsonb;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "managers" ALTER COLUMN "notification_preferences" SET DEFAULT '{"invitation":{"frequency":"Immediate","method":"email"},"event_verification":{"frequency":"Monthly","method":"email"},"event_registration":{"frequency":"Daily","method":"email"},"new_proposals":{"frequency":"Daily","method":"email"},"open_items":{"frequency":"Monthly","method":"email"},"refused_signups":{"frequency":"Daily","method":"email"},"statistics":{"frequency":"Monthly","method":"email"}}'::jsonb;`)
}
