CREATE TABLE `skipped_fields` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`record_id` integer NOT NULL,
	`field` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `skipped_fields_unique` ON `skipped_fields` (`kind`,`record_id`,`field`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_credit_cards` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`card_product_id` integer,
	`last4` text NOT NULL,
	`credit_limit_cents` integer,
	`apr` real,
	`statement_day` integer,
	`due_day` integer,
	`min_payment_cents` integer,
	`autopay` integer DEFAULT false NOT NULL,
	`opened_on` text,
	`statement_balance_cents` integer,
	`statement_date` text,
	`statement_fees_cents` integer,
	`pay_strategy` text,
	`extra_payment_cents` integer,
	`extra_payment_until` text,
	`annual_fee_month` integer,
	`annual_fee_cents` integer,
	`rewards_balance` integer,
	`rewards_as_of` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_product_id`) REFERENCES `card_products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_credit_cards`("id", "account_id", "card_product_id", "last4", "credit_limit_cents", "apr", "statement_day", "due_day", "min_payment_cents", "autopay", "opened_on", "statement_balance_cents", "statement_date", "statement_fees_cents", "pay_strategy", "extra_payment_cents", "extra_payment_until", "annual_fee_month", "annual_fee_cents", "rewards_balance", "rewards_as_of") SELECT "id", "account_id", "card_product_id", "last4", "credit_limit_cents", "apr", "statement_day", "due_day", "min_payment_cents", "autopay", "opened_on", "statement_balance_cents", "statement_date", "statement_fees_cents", "pay_strategy", "extra_payment_cents", "extra_payment_until", "annual_fee_month", "annual_fee_cents", "rewards_balance", "rewards_as_of" FROM `credit_cards`;--> statement-breakpoint
DROP TABLE `credit_cards`;--> statement-breakpoint
ALTER TABLE `__new_credit_cards` RENAME TO `credit_cards`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `credit_cards_account_id_unique` ON `credit_cards` (`account_id`);--> statement-breakpoint
CREATE TABLE `__new_loans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`loan_type` text DEFAULT 'other' NOT NULL,
	`rate` real,
	`monthly_payment_cents` integer,
	`extra_payment_cents` integer DEFAULT 0 NOT NULL,
	`due_day` integer,
	`original_principal_cents` integer,
	`term_months` integer,
	`start_date` text,
	`student_loan_kind` text,
	`repayment_plan` text,
	`rate_type` text,
	`pursuing_pslf` integer DEFAULT false NOT NULL,
	`federal_loan_type` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_loans`("id", "account_id", "loan_type", "rate", "monthly_payment_cents", "extra_payment_cents", "due_day", "original_principal_cents", "term_months", "start_date", "student_loan_kind", "repayment_plan", "rate_type", "pursuing_pslf", "federal_loan_type") SELECT "id", "account_id", "loan_type", "rate", "monthly_payment_cents", "extra_payment_cents", "due_day", "original_principal_cents", "term_months", "start_date", "student_loan_kind", "repayment_plan", "rate_type", "pursuing_pslf", "federal_loan_type" FROM `loans`;--> statement-breakpoint
DROP TABLE `loans`;--> statement-breakpoint
ALTER TABLE `__new_loans` RENAME TO `loans`;--> statement-breakpoint
CREATE UNIQUE INDEX `loans_account_id_unique` ON `loans` (`account_id`);--> statement-breakpoint
CREATE TABLE `__new_recurring_expenses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'subscription' NOT NULL,
	`amount_cents` integer,
	`currency` text DEFAULT 'USD' NOT NULL,
	`frequency` text DEFAULT 'monthly' NOT NULL,
	`next_charge_on` text,
	`paid_with_account_id` integer,
	`category` text DEFAULT 'other' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`paid_with_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_recurring_expenses`("id", "name", "kind", "amount_cents", "currency", "frequency", "next_charge_on", "paid_with_account_id", "category", "active") SELECT "id", "name", "kind", "amount_cents", "currency", "frequency", "next_charge_on", "paid_with_account_id", "category", "active" FROM `recurring_expenses`;--> statement-breakpoint
DROP TABLE `recurring_expenses`;--> statement-breakpoint
ALTER TABLE `__new_recurring_expenses` RENAME TO `recurring_expenses`;--> statement-breakpoint
CREATE TABLE `__new_savings_goals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`target_cents` integer,
	`target_date` text,
	`linked_account_id` integer,
	`monthly_contribution_cents` integer,
	`priority` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`linked_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_savings_goals`("id", "name", "target_cents", "target_date", "linked_account_id", "monthly_contribution_cents", "priority") SELECT "id", "name", "target_cents", "target_date", "linked_account_id", "monthly_contribution_cents", "priority" FROM `savings_goals`;--> statement-breakpoint
DROP TABLE `savings_goals`;--> statement-breakpoint
ALTER TABLE `__new_savings_goals` RENAME TO `savings_goals`;