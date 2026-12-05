import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "_app_cards_v_locales" DROP CONSTRAINT "_app_cards_v_locales_version_default_meditation_id_meditations_id_fk";
  
  ALTER TABLE "_app_cards_v_locales" DROP CONSTRAINT "_app_cards_v_locales_version_starting_soon_meditation_id_meditations_id_fk";
  
  ALTER TABLE "_app_cards_v_locales" DROP CONSTRAINT "_app_cards_v_locales_version_live_now_meditation_id_meditations_id_fk";
  
  ALTER TABLE "wm_app_config_locales" DROP CONSTRAINT "wm_app_config_locales_self_realization_meditation_id_meditations_id_fk";
  
  ALTER TABLE "wm_app_config_locales" DROP CONSTRAINT "wm_app_config_locales_post_realization_lecture_id_lectures_id_fk";
  
  ALTER TABLE "_app_cards_v_locales" ADD CONSTRAINT "_app_cards_v_locales_version_default_meditation_id__a3f0a486_fk" FOREIGN KEY ("version_default_meditation_id") REFERENCES "public"."meditations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_app_cards_v_locales" ADD CONSTRAINT "_app_cards_v_locales_version_starting_soon_meditati_8b5ff625_fk" FOREIGN KEY ("version_starting_soon_meditation_id") REFERENCES "public"."meditations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_app_cards_v_locales" ADD CONSTRAINT "_app_cards_v_locales_version_live_now_meditation_id_82256d0a_fk" FOREIGN KEY ("version_live_now_meditation_id") REFERENCES "public"."meditations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "wm_app_config_locales" ADD CONSTRAINT "wm_app_config_locales_self_realization_meditation_i_0f16873f_fk" FOREIGN KEY ("self_realization_meditation_id") REFERENCES "public"."meditations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "wm_app_config_locales" ADD CONSTRAINT "wm_app_config_locales_post_realization_lecture_id_l_d17a1c89_fk" FOREIGN KEY ("post_realization_lecture_id") REFERENCES "public"."lectures"("id") ON DELETE set null ON UPDATE no action;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "_app_cards_v_locales" DROP CONSTRAINT "_app_cards_v_locales_version_default_meditation_id__a3f0a486_fk";
  
  ALTER TABLE "_app_cards_v_locales" DROP CONSTRAINT "_app_cards_v_locales_version_starting_soon_meditati_8b5ff625_fk";
  
  ALTER TABLE "_app_cards_v_locales" DROP CONSTRAINT "_app_cards_v_locales_version_live_now_meditation_id_82256d0a_fk";
  
  ALTER TABLE "wm_app_config_locales" DROP CONSTRAINT "wm_app_config_locales_self_realization_meditation_i_0f16873f_fk";
  
  ALTER TABLE "wm_app_config_locales" DROP CONSTRAINT "wm_app_config_locales_post_realization_lecture_id_l_d17a1c89_fk";
  
  ALTER TABLE "_app_cards_v_locales" ADD CONSTRAINT "_app_cards_v_locales_version_default_meditation_id_meditations_id_fk" FOREIGN KEY ("version_default_meditation_id") REFERENCES "public"."meditations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_app_cards_v_locales" ADD CONSTRAINT "_app_cards_v_locales_version_starting_soon_meditation_id_meditations_id_fk" FOREIGN KEY ("version_starting_soon_meditation_id") REFERENCES "public"."meditations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_app_cards_v_locales" ADD CONSTRAINT "_app_cards_v_locales_version_live_now_meditation_id_meditations_id_fk" FOREIGN KEY ("version_live_now_meditation_id") REFERENCES "public"."meditations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "wm_app_config_locales" ADD CONSTRAINT "wm_app_config_locales_self_realization_meditation_id_meditations_id_fk" FOREIGN KEY ("self_realization_meditation_id") REFERENCES "public"."meditations"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "wm_app_config_locales" ADD CONSTRAINT "wm_app_config_locales_post_realization_lecture_id_lectures_id_fk" FOREIGN KEY ("post_realization_lecture_id") REFERENCES "public"."lectures"("id") ON DELETE set null ON UPDATE no action;`)
}
