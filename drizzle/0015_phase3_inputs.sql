CREATE TABLE `credit_scores` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`checked_on` text NOT NULL,
	`score` integer NOT NULL,
	`bureau` text,
	`model` text,
	`source` text
);
--> statement-breakpoint
CREATE TABLE `income_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`income_source_id` integer NOT NULL,
	`effective_on` text NOT NULL,
	`net_per_paycheck_cents` integer NOT NULL,
	`gross_annual_cents` integer,
	`note` text,
	FOREIGN KEY (`income_source_id`) REFERENCES `income_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `income_changes_income_date` ON `income_changes` (`income_source_id`,`effective_on`);--> statement-breakpoint
ALTER TABLE `credit_cards` ADD `annual_fee_month` integer;--> statement-breakpoint
ALTER TABLE `credit_cards` ADD `annual_fee_cents` integer;--> statement-breakpoint
ALTER TABLE `credit_cards` ADD `rewards_balance` integer;--> statement-breakpoint
ALTER TABLE `credit_cards` ADD `rewards_as_of` text;--> statement-breakpoint
ALTER TABLE `income_sources` ADD `irregular` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `retirement_settings` ADD `vesting_schedule` text;--> statement-breakpoint
ALTER TABLE `retirement_settings` ADD `vesting_years` integer;--> statement-breakpoint
ALTER TABLE `retirement_settings` ADD `vesting_start_date` text;--> statement-breakpoint
ALTER TABLE `retirement_settings` ADD `employer_balance_cents` integer;