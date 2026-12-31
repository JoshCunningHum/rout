CREATE TABLE `screenshots` (
	`id` text PRIMARY KEY NOT NULL,
	`space_id` text NOT NULL,
	`file_name` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`captured_at` text NOT NULL,
	`source` text NOT NULL,
	FOREIGN KEY (`space_id`) REFERENCES `spaces`(`id`) ON UPDATE no action ON DELETE no action
);
