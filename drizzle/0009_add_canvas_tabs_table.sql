CREATE TABLE `canvas_tabs` (
	`id` integer PRIMARY KEY NOT NULL,
	`tabs_json` text NOT NULL,
	`active_tab_id` text,
	`updated_at` integer NOT NULL
);
