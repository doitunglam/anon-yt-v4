CREATE TABLE "new_item_defaults" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"language" text DEFAULT 'English' NOT NULL,
	"episodes_per_series" integer DEFAULT 5 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "new_item_defaults_episodes_per_series_check" CHECK ("new_item_defaults"."episodes_per_series" between 1 and 20)
);
