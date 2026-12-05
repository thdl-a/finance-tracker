ALTER TABLE `credit_cards` ADD `statement_fees_cents` integer;--> statement-breakpoint
ALTER TABLE `credit_cards` ADD `pay_strategy` text;--> statement-breakpoint
ALTER TABLE `income_sources` ADD `pay_lag_days` integer;--> statement-breakpoint
ALTER TABLE `loans` ADD `federal_loan_type` text;