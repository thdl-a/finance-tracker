CREATE TABLE `housing` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`mode` text NOT NULL,
	`monthly_rent_cents` integer,
	`renters_insurance_monthly_cents` integer,
	`lease_ends_on` text,
	`paid_with_account_id` integer,
	`mortgage_loan_id` integer,
	`escrow_monthly_cents` integer,
	`property_tax_annual_cents` integer,
	`home_insurance_annual_cents` integer,
	`hoa_monthly_cents` integer,
	`home_value_account_id` integer,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`paid_with_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`mortgage_loan_id`) REFERENCES `loans`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`home_value_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null
);
