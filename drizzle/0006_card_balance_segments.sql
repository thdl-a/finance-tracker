ALTER TABLE `card_promotions` ADD `balance_cents` integer;--> statement-breakpoint
ALTER TABLE `card_promotions` ADD `fee_cents` integer;--> statement-breakpoint
ALTER TABLE `card_promotions` ADD `original_amount_cents` integer;--> statement-breakpoint
ALTER TABLE `card_promotions` ADD `purchased_on` text;--> statement-breakpoint
ALTER TABLE `card_promotions` ADD `retro_apr` real;