ALTER TABLE `credit_cards` ADD `extra_payment_cents` integer;--> statement-breakpoint
ALTER TABLE `credit_cards` ADD `extra_payment_until` text;--> statement-breakpoint
-- Every card starts on Automatic: the minimum while a 0% rate runs, else the statement balance.
UPDATE `credit_cards` SET `pay_strategy` = 'auto';
