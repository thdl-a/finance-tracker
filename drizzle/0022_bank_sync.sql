CREATE TABLE `sync_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`provider` text DEFAULT 'simplefin' NOT NULL,
	`remote_account_id` text NOT NULL,
	`remote_name` text NOT NULL,
	`remote_org` text,
	`flip_sign` integer DEFAULT false NOT NULL,
	`sync_transactions` integer DEFAULT true NOT NULL,
	`transactions_from` text,
	`last_synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_links_account` ON `sync_links` (`account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sync_links_remote` ON `sync_links` (`provider`,`remote_account_id`);--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`provider` text DEFAULT 'simplefin' NOT NULL,
	`trigger` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`ok` integer DEFAULT false NOT NULL,
	`transactions_added` integer DEFAULT 0 NOT NULL,
	`balances_added` integer DEFAULT 0 NOT NULL,
	`messages` text,
	`batch_id` integer
);
--> statement-breakpoint
CREATE TABLE `sync_seen` (
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`seen_at` text NOT NULL,
	PRIMARY KEY(`provider`, `external_id`)
);
--> statement-breakpoint
ALTER TABLE `balance_snapshots` ADD `source` text;--> statement-breakpoint
ALTER TABLE `change_batches` ADD `origin` text DEFAULT 'user' NOT NULL;