ALTER TABLE `transactions` ADD `description` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `raw_category` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `is_transfer` integer DEFAULT false NOT NULL;