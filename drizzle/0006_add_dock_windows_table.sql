CREATE TABLE `dock_windows` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`slots_json` text NOT NULL,
	`thumb_glyph` text NOT NULL,
	`thumb_color` text NOT NULL,
	`thumb_anim` text NOT NULL,
	`created_at` integer NOT NULL
);
