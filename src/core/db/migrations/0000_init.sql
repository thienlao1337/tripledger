CREATE TABLE `app_meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `exchange_rates` (
	`base_currency` text NOT NULL,
	`quote_currency` text NOT NULL,
	`rate` text NOT NULL,
	`fetched_at` integer NOT NULL,
	`origin` text NOT NULL,
	PRIMARY KEY(`base_currency`, `quote_currency`),
	CONSTRAINT "exchange_rates_base_chk" CHECK(length("exchange_rates"."base_currency") = 3 AND "exchange_rates"."base_currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "exchange_rates_quote_chk" CHECK(length("exchange_rates"."quote_currency") = 3 AND "exchange_rates"."quote_currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "exchange_rates_rate_pos_chk" CHECK(CAST("exchange_rates"."rate" AS REAL) > 0),
	CONSTRAINT "exchange_rates_origin_chk" CHECK("exchange_rates"."origin" IN ('BUNDLED', 'REMOTE'))
);
--> statement-breakpoint
CREATE TABLE `expense_splits` (
	`id` text PRIMARY KEY NOT NULL,
	`expense_id` text NOT NULL,
	`participant_id` text NOT NULL,
	`input_value` integer,
	`owed_minor` integer NOT NULL,
	`owed_base_minor` integer NOT NULL,
	FOREIGN KEY (`expense_id`) REFERENCES `expenses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`participant_id`) REFERENCES `participants`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "expense_splits_owed_nonneg_chk" CHECK("expense_splits"."owed_minor" >= 0 AND "expense_splits"."owed_base_minor" >= 0),
	CONSTRAINT "expense_splits_input_nonneg_chk" CHECK("expense_splits"."input_value" IS NULL OR "expense_splits"."input_value" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `expense_splits_expense_participant_uq` ON `expense_splits` (`expense_id`,`participant_id`);--> statement-breakpoint
CREATE INDEX `expense_splits_participant_idx` ON `expense_splits` (`participant_id`);--> statement-breakpoint
CREATE TABLE `expenses` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`payer_id` text NOT NULL,
	`kind` text DEFAULT 'EXPENSE' NOT NULL,
	`description` text NOT NULL,
	`category` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`fx_rate` text NOT NULL,
	`fx_rate_source` text NOT NULL,
	`base_amount_minor` integer NOT NULL,
	`split_mode` text NOT NULL,
	`occurred_on` text NOT NULL,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`origin_device_id` text NOT NULL,
	`sync_state` text DEFAULT 'PENDING' NOT NULL,
	`server_updated_at` integer,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`payer_id`) REFERENCES `participants`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "expenses_amount_pos_chk" CHECK("expenses"."amount_minor" > 0),
	CONSTRAINT "expenses_base_amount_pos_chk" CHECK("expenses"."base_amount_minor" > 0),
	CONSTRAINT "expenses_currency_chk" CHECK(length("expenses"."currency") = 3 AND "expenses"."currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "expenses_fx_rate_pos_chk" CHECK(CAST("expenses"."fx_rate" AS REAL) > 0),
	CONSTRAINT "expenses_identity_rate_chk" CHECK("expenses"."fx_rate_source" <> 'IDENTITY' OR "expenses"."fx_rate" = '1'),
	CONSTRAINT "expenses_description_len_chk" CHECK(length(trim("expenses"."description")) BETWEEN 1 AND 120),
	CONSTRAINT "expenses_occurred_on_chk" CHECK("expenses"."occurred_on" GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
	CONSTRAINT "expenses_kind_chk" CHECK("expenses"."kind" IN ('EXPENSE', 'SETTLEMENT')),
	CONSTRAINT "expenses_category_chk" CHECK("expenses"."category" IN ('FOOD', 'GROCERIES', 'TRANSPORT', 'LODGING', 'ACTIVITIES', 'SHOPPING', 'OTHER')),
	CONSTRAINT "expenses_fx_rate_source_chk" CHECK("expenses"."fx_rate_source" IN ('IDENTITY', 'CACHED', 'MANUAL')),
	CONSTRAINT "expenses_split_mode_chk" CHECK("expenses"."split_mode" IN ('EQUAL', 'EXACT', 'PERCENTAGE')),
	CONSTRAINT "expenses_sync_state_chk" CHECK("expenses"."sync_state" IN ('PENDING', 'SYNCED')),
	CONSTRAINT "expenses_clock_chk" CHECK("expenses"."updated_at" >= "expenses"."created_at")
);
--> statement-breakpoint
CREATE INDEX `expenses_trip_feed_idx` ON `expenses` (`trip_id`,`deleted_at`,`occurred_on`);--> statement-breakpoint
CREATE INDEX `expenses_payer_idx` ON `expenses` (`payer_id`);--> statement-breakpoint
CREATE TABLE `participants` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`display_name` text NOT NULL,
	`kind` text NOT NULL,
	`remote_user_ref` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`origin_device_id` text NOT NULL,
	`sync_state` text DEFAULT 'PENDING' NOT NULL,
	`server_updated_at` integer,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "participants_name_len_chk" CHECK(length(trim("participants"."display_name")) BETWEEN 1 AND 40),
	CONSTRAINT "participants_kind_chk" CHECK("participants"."kind" IN ('SELF', 'LOCAL', 'INVITED')),
	CONSTRAINT "participants_sync_state_chk" CHECK("participants"."sync_state" IN ('PENDING', 'SYNCED')),
	CONSTRAINT "participants_clock_chk" CHECK("participants"."updated_at" >= "participants"."created_at")
);
--> statement-breakpoint
CREATE INDEX `participants_trip_idx` ON `participants` (`trip_id`);--> statement-breakpoint
CREATE INDEX `participants_trip_name_idx` ON `participants` (`trip_id`,lower("display_name"));--> statement-breakpoint
CREATE TABLE `sync_queue` (
	`id` text PRIMARY KEY NOT NULL,
	`seq` integer NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`operation` text NOT NULL,
	`payload` text NOT NULL,
	`client_timestamp` integer NOT NULL,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`next_attempt_at` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL,
	CONSTRAINT "sync_queue_retry_nonneg_chk" CHECK("sync_queue"."retry_count" >= 0),
	CONSTRAINT "sync_queue_payload_json_chk" CHECK(json_valid("sync_queue"."payload")),
	CONSTRAINT "sync_queue_entity_type_chk" CHECK("sync_queue"."entity_type" IN ('TRIP', 'PARTICIPANT', 'EXPENSE')),
	CONSTRAINT "sync_queue_operation_chk" CHECK("sync_queue"."operation" IN ('CREATE', 'UPDATE', 'DELETE')),
	CONSTRAINT "sync_queue_status_chk" CHECK("sync_queue"."status" IN ('PENDING', 'IN_FLIGHT', 'FAILED'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_queue_seq_uq` ON `sync_queue` (`seq`);--> statement-breakpoint
CREATE INDEX `sync_queue_ready_idx` ON `sync_queue` (`status`,`next_attempt_at`,`seq`);--> statement-breakpoint
CREATE INDEX `sync_queue_entity_idx` ON `sync_queue` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE TABLE `trips` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`base_currency` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`origin_device_id` text NOT NULL,
	`sync_state` text DEFAULT 'PENDING' NOT NULL,
	`server_updated_at` integer,
	CONSTRAINT "trips_name_len_chk" CHECK(length(trim("trips"."name")) BETWEEN 1 AND 80),
	CONSTRAINT "trips_base_currency_chk" CHECK(length("trips"."base_currency") = 3 AND "trips"."base_currency" GLOB '[A-Z][A-Z][A-Z]'),
	CONSTRAINT "trips_sync_state_chk" CHECK("trips"."sync_state" IN ('PENDING', 'SYNCED')),
	CONSTRAINT "trips_clock_chk" CHECK("trips"."updated_at" >= "trips"."created_at")
);
--> statement-breakpoint
CREATE INDEX `trips_active_updated_idx` ON `trips` (`deleted_at`,`updated_at`);