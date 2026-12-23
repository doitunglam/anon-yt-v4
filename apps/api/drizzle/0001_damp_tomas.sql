CREATE TABLE "channels" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"niche" text DEFAULT 'custom' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"language" text DEFAULT 'English' NOT NULL,
	"salvage" text DEFAULT 'ai' NOT NULL,
	"output_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"field_definitions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "custom_field_values" (
	"id" text PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"entity_level" text NOT NULL,
	"entity_id" text NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "custom_field_values_channel_level_entity_uidx" ON "custom_field_values" USING btree ("channel_id","entity_level","entity_id");--> statement-breakpoint
CREATE INDEX "custom_field_values_channel_id_idx" ON "custom_field_values" USING btree ("channel_id");