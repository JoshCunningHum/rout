CREATE TABLE `mouse_paths` (
	`id` text PRIMARY KEY NOT NULL,
	`space_id` text NOT NULL,
	`origin` text NOT NULL,
	`rate` integer NOT NULL,
	`points` text NOT NULL,
	FOREIGN KEY (`space_id`) REFERENCES `spaces`(`id`) ON UPDATE no action ON DELETE no action
);
