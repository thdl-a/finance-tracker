CREATE TABLE `ira_contributions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`date` text NOT NULL,
	`tax_year` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`note` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ira_contributions_account_year` ON `ira_contributions` (`account_id`,`tax_year`);
--> statement-breakpoint
-- Carry over the old single "contributed this year" number as one contribution for the current tax year.
INSERT INTO `ira_contributions` (`account_id`, `date`, `tax_year`, `amount_cents`, `note`)
SELECT `account_id`, date('now'), CAST(strftime('%Y', 'now') AS INTEGER), `contributed_this_year_cents`, 'Carried over from setup'
FROM `retirement_settings` WHERE `contributed_this_year_cents` > 0;
