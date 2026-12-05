CREATE TABLE `paycheck_adjustments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`income_source_id` integer NOT NULL,
	`pay_date` text NOT NULL,
	`net_cents` integer NOT NULL,
	`note` text,
	FOREIGN KEY (`income_source_id`) REFERENCES `income_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `paycheck_adjustments_income_date` ON `paycheck_adjustments` (`income_source_id`,`pay_date`);--> statement-breakpoint
ALTER TABLE `income_sources` ADD `start_date` text;--> statement-breakpoint
ALTER TABLE `income_sources` ADD `payday_shift` text DEFAULT 'before' NOT NULL;