CREATE TABLE "tyre_data_anomalies" (
	"id" serial PRIMARY KEY,
	"fleet_id" text NOT NULL,
	"asset_type" text NOT NULL,
	"source_file" text NOT NULL,
	"row_number" integer NOT NULL,
	"anomaly_type" text NOT NULL,
	"raw_value" text NOT NULL,
	"details" text NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tyre_mm_inspections" (
	"id" serial PRIMARY KEY,
	"fleet_id" text NOT NULL,
	"asset_type" text NOT NULL,
	"vehicle_type" text DEFAULT '' NOT NULL,
	"axle_config" text NOT NULL,
	"bushes_type" text,
	"inspection_date" date NOT NULL,
	"position" integer NOT NULL,
	"mm_in" real NOT NULL,
	"mm_out" real NOT NULL,
	"km" integer,
	"driver" text,
	"source_file" text NOT NULL,
	"uploaded_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tyre_mm_inspections_position_range" CHECK ("position" between 1 and 22),
	CONSTRAINT "tyre_mm_inspections_mm_range" CHECK ("mm_in" between 0 and 25 and "mm_out" between 0 and 25)
);
--> statement-breakpoint
CREATE TABLE "tyre_movements" (
	"id" serial PRIMARY KEY,
	"movement_at" timestamp NOT NULL,
	"movement_type" text NOT NULL,
	"from_fleet" text,
	"from_position" integer,
	"to_fleet" text,
	"to_position" integer,
	"visual_id" text NOT NULL,
	"brand" text,
	"tyre_size" text,
	"tyre_pattern" text,
	"tdm_inner" real,
	"tdm_outer" real,
	"uploaded_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tyre_tread_interventions" (
	"id" serial PRIMARY KEY,
	"fleet_id" text NOT NULL,
	"asset_type" text NOT NULL,
	"axle_key" text NOT NULL,
	"route_to" text NOT NULL,
	"severity" text NOT NULL,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"issue_summary" text NOT NULL,
	"dispatched_at" timestamp,
	"resolved_at" timestamp,
	"resolution_note" text,
	"baseline_reset_date" date,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tyre_upload_logs" (
	"id" serial PRIMARY KEY,
	"file_type" text NOT NULL,
	"file_name" text NOT NULL,
	"rows_imported" integer NOT NULL,
	"rows_skipped" integer NOT NULL,
	"anomalies_count" integer NOT NULL,
	"max_record_date" date,
	"uploaded_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "tyre_data_anomalies_dedupe_idx" ON "tyre_data_anomalies" ("fleet_id","source_file","row_number","anomaly_type","raw_value");--> statement-breakpoint
CREATE INDEX "tyre_data_anomalies_resolved_idx" ON "tyre_data_anomalies" ("resolved");--> statement-breakpoint
CREATE UNIQUE INDEX "tyre_mm_inspections_fleet_date_position_idx" ON "tyre_mm_inspections" ("fleet_id","inspection_date","position");--> statement-breakpoint
CREATE INDEX "tyre_mm_inspections_date_idx" ON "tyre_mm_inspections" ("inspection_date");--> statement-breakpoint
CREATE UNIQUE INDEX "tyre_movements_dedupe_idx" ON "tyre_movements" ("movement_at","visual_id","movement_type",coalesce("to_fleet", ''),coalesce("to_position", -1),coalesce("from_fleet", ''),coalesce("from_position", -1));--> statement-breakpoint
CREATE INDEX "tyre_movements_to_fleet_idx" ON "tyre_movements" ("to_fleet");--> statement-breakpoint
CREATE INDEX "tyre_movements_from_fleet_idx" ON "tyre_movements" ("from_fleet");--> statement-breakpoint
CREATE INDEX "tyre_tread_interventions_fleet_axle_idx" ON "tyre_tread_interventions" ("fleet_id","axle_key");--> statement-breakpoint
CREATE INDEX "tyre_tread_interventions_status_idx" ON "tyre_tread_interventions" ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "tyre_tread_interventions_active_axle_idx" ON "tyre_tread_interventions" ("fleet_id","axle_key") WHERE "status" <> 'RESOLVED';