ALTER TABLE `income_sources` ADD `deposit2_account_id` integer REFERENCES accounts(id);--> statement-breakpoint
ALTER TABLE `income_sources` ADD `deposit2_amount_cents` integer;--> statement-breakpoint
ALTER TABLE `income_sources` ADD `deposit2_pct` real;--> statement-breakpoint
ALTER TABLE `income_sources` ADD `deposit3_account_id` integer REFERENCES accounts(id);--> statement-breakpoint
ALTER TABLE `income_sources` ADD `deposit3_amount_cents` integer;--> statement-breakpoint
ALTER TABLE `income_sources` ADD `deposit3_pct` real;