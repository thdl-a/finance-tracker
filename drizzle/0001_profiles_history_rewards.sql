CREATE TABLE `change_batches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`label` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`reverted_by_batch_id` integer,
	`revert_of_batch_id` integer
);
--> statement-breakpoint
CREATE TABLE `change_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`batch_id` integer NOT NULL,
	`table_name` text NOT NULL,
	`row_pk` text NOT NULL,
	`action` text NOT NULL,
	`before` text,
	`after` text,
	FOREIGN KEY (`batch_id`) REFERENCES `change_batches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `change_log_batch` ON `change_log` (`batch_id`);--> statement-breakpoint
ALTER TABLE `card_products` ADD `confidence` text;--> statement-breakpoint
ALTER TABLE `card_products` ADD `open_to_new_applicants` integer;--> statement-breakpoint
ALTER TABLE `card_products` ADD `notes` text;--> statement-breakpoint
ALTER TABLE `reward_rules` ADD `kind` text DEFAULT 'fixed' NOT NULL;--> statement-breakpoint
ALTER TABLE `reward_rules` ADD `eligible_categories` text;--> statement-breakpoint
ALTER TABLE `reward_rules` ADD `cap_group` text;