ALTER TABLE `spaces` ADD `versions` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `spaces` ADD `changed` integer DEFAULT true NOT NULL;