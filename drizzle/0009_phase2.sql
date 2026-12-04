CREATE TABLE `category_budgets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`category` text NOT NULL,
	`monthly_limit_cents` integer NOT NULL,
	`active` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `category_budgets_category` ON `category_budgets` (`category`);--> statement-breakpoint
CREATE TABLE `roth_eligibility` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`year` integer NOT NULL,
	`filing_status` text NOT NULL,
	`magi_cents` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `roth_eligibility_year` ON `roth_eligibility` (`year`);--> statement-breakpoint
CREATE TABLE `roth_phaseouts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`year` integer NOT NULL,
	`filing_status` text NOT NULL,
	`lower_cents` integer NOT NULL,
	`upper_cents` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `roth_phaseouts_year_status` ON `roth_phaseouts` (`year`,`filing_status`);--> statement-breakpoint
ALTER TABLE `credit_cards` ADD `statement_balance_cents` integer;--> statement-breakpoint
ALTER TABLE `credit_cards` ADD `statement_date` text;