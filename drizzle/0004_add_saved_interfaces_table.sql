CREATE TABLE `saved_interfaces` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`elements_json` text NOT NULL,
	`created_at` integer NOT NULL
);
