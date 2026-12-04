CREATE TABLE `accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`institution` text,
	`is_liability` integer DEFAULT false NOT NULL,
	`annual_rate` real,
	`currency` text DEFAULT 'USD' NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `balance_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`as_of` text NOT NULL,
	`balance_cents` integer NOT NULL,
	`statement_balance_cents` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `balance_snapshots_account_date` ON `balance_snapshots` (`account_id`,`as_of`);--> statement-breakpoint
CREATE TABLE `card_products` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text,
	`issuer` text NOT NULL,
	`name` text NOT NULL,
	`network` text NOT NULL,
	`annual_fee_cents` integer DEFAULT 0 NOT NULL,
	`reward_currency` text DEFAULT 'cash' NOT NULL,
	`cents_per_point` real DEFAULT 1 NOT NULL,
	`base_rate` real DEFAULT 0.01 NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`verified_at` text,
	`source_url` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `card_products_slug` ON `card_products` (`slug`);--> statement-breakpoint
CREATE TABLE `card_promotions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`credit_card_id` integer NOT NULL,
	`kind` text NOT NULL,
	`description` text,
	`promo_apr` real,
	`spend_target_cents` integer,
	`spend_progress_cents` integer,
	`bonus_value_cents` integer,
	`reward_rule_id` integer,
	`activated` integer,
	`starts_on` text,
	`ends_on` text,
	`completed` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`credit_card_id`) REFERENCES `credit_cards`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reward_rule_id`) REFERENCES `reward_rules`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `credit_cards` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`card_product_id` integer,
	`last4` text NOT NULL,
	`credit_limit_cents` integer NOT NULL,
	`apr` real NOT NULL,
	`statement_day` integer,
	`due_day` integer,
	`min_payment_cents` integer,
	`autopay` integer DEFAULT false NOT NULL,
	`opened_on` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_product_id`) REFERENCES `card_products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `credit_cards_account_id_unique` ON `credit_cards` (`account_id`);--> statement-breakpoint
CREATE TABLE `fx_rates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`base` text NOT NULL,
	`quote` text NOT NULL,
	`rate` real NOT NULL,
	`as_of` text NOT NULL,
	`provider` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fx_rates_pair_asof` ON `fx_rates` (`base`,`quote`,`as_of`);--> statement-breakpoint
CREATE TABLE `income_sources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'salary' NOT NULL,
	`gross_annual_cents` integer,
	`pay_frequency` text DEFAULT 'biweekly' NOT NULL,
	`next_payday` text,
	`net_per_paycheck_cents` integer,
	`pretax_401k_cents` integer,
	`roth_401k_cents` integer,
	`health_cents` integer,
	`hsa_fsa_cents` integer,
	`taxes_cents` integer,
	`other_deductions_cents` integer,
	`deposit_account_id` integer,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`deposit_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `loans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`loan_type` text DEFAULT 'other' NOT NULL,
	`rate` real NOT NULL,
	`monthly_payment_cents` integer NOT NULL,
	`extra_payment_cents` integer DEFAULT 0 NOT NULL,
	`due_day` integer,
	`original_principal_cents` integer,
	`term_months` integer,
	`start_date` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loans_account_id_unique` ON `loans` (`account_id`);--> statement-breakpoint
CREATE TABLE `paychecks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`income_source_id` integer NOT NULL,
	`pay_date` text NOT NULL,
	`gross_cents` integer NOT NULL,
	`net_cents` integer NOT NULL,
	`pretax_401k_cents` integer,
	`roth_401k_cents` integer,
	`employer_match_cents` integer,
	`taxes_cents` integer,
	`other_deductions_cents` integer,
	FOREIGN KEY (`income_source_id`) REFERENCES `income_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `recurring_expenses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'subscription' NOT NULL,
	`amount_cents` integer NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`frequency` text DEFAULT 'monthly' NOT NULL,
	`next_charge_on` text,
	`paid_with_account_id` integer,
	`category` text DEFAULT 'other' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`paid_with_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `retirement_settings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`traditional_pct` real,
	`roth_pct` real,
	`match_rate` real,
	`match_up_to_pct` real,
	`annual_contribution_cents` integer,
	`contributed_this_year_cents` integer,
	`goal_cents` integer,
	`goal_date` text,
	`expected_return` real DEFAULT 0.07 NOT NULL,
	`vested_pct` real,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `retirement_settings_account_id_unique` ON `retirement_settings` (`account_id`);--> statement-breakpoint
CREATE TABLE `reward_rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`card_product_id` integer NOT NULL,
	`category` text NOT NULL,
	`rate` real NOT NULL,
	`cap_cents` integer,
	`cap_period` text,
	`starts_on` text,
	`ends_on` text,
	`requires_activation` integer DEFAULT false NOT NULL,
	`notes` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`verified_at` text,
	FOREIGN KEY (`card_product_id`) REFERENCES `card_products`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `savings_goals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`target_cents` integer NOT NULL,
	`target_date` text,
	`linked_account_id` integer,
	`monthly_contribution_cents` integer,
	`priority` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`linked_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`amount_usd_cents` integer NOT NULL,
	`fx_rate` real,
	`merchant` text,
	`category` text DEFAULT 'other' NOT NULL,
	`account_id` integer,
	`source` text DEFAULT 'manual' NOT NULL,
	`external_id` text,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `transactions_date` ON `transactions` (`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_source_external` ON `transactions` (`source`,`external_id`);--> statement-breakpoint
CREATE TABLE `yearly_limits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`year` integer NOT NULL,
	`kind` text NOT NULL,
	`amount_cents` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `yearly_limits_year_kind` ON `yearly_limits` (`year`,`kind`);