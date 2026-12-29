CREATE TABLE `overlay_widgets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`capability_id` text NOT NULL,
	`slots_json` text NOT NULL,
	`x` real DEFAULT 20 NOT NULL,
	`y` real DEFAULT 40 NOT NULL,
	`size` integer DEFAULT 44 NOT NULL,
	`color` text DEFAULT '#3dff73' NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`hidden` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
