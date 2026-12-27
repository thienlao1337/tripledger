CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"secret_hash" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entities" (
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"trip_id" text NOT NULL,
	"data" jsonb NOT NULL,
	"change_seq" integer NOT NULL,
	"server_updated_at" bigint NOT NULL,
	CONSTRAINT "entities_entity_type_entity_id_pk" PRIMARY KEY("entity_type","entity_id")
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"device_id" text NOT NULL,
	"trip_id" text NOT NULL,
	"joined_at" bigint NOT NULL,
	CONSTRAINT "memberships_device_id_trip_id_pk" PRIMARY KEY("device_id","trip_id")
);
--> statement-breakpoint
CREATE TABLE "processed_mutations" (
	"device_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"processed_at" bigint NOT NULL,
	CONSTRAINT "processed_mutations_device_id_idempotency_key_pk" PRIMARY KEY("device_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "rates" (
	"base_currency" text NOT NULL,
	"quote_currency" text NOT NULL,
	"rate" text NOT NULL,
	"fetched_at" bigint NOT NULL,
	CONSTRAINT "rates_base_currency_quote_currency_pk" PRIMARY KEY("base_currency","quote_currency")
);
--> statement-breakpoint
CREATE TABLE "server_info" (
	"id" integer PRIMARY KEY NOT NULL,
	"server_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trip_feeds" (
	"trip_id" text PRIMARY KEY NOT NULL,
	"change_seq" integer DEFAULT 0 NOT NULL,
	"entity_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_trip_id_trip_feeds_trip_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trip_feeds"("trip_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_trip_id_trip_feeds_trip_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trip_feeds"("trip_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processed_mutations" ADD CONSTRAINT "processed_mutations_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entities_feed_uq" ON "entities" USING btree ("trip_id","change_seq");--> statement-breakpoint
CREATE INDEX "memberships_trip_idx" ON "memberships" USING btree ("trip_id");--> statement-breakpoint
CREATE INDEX "processed_mutations_age_idx" ON "processed_mutations" USING btree ("processed_at");