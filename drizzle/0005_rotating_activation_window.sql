ALTER TABLE `card_promotions` ADD `activated_on` text;--> statement-breakpoint
ALTER TABLE `reward_rules` ADD `activation_opens_on` text;--> statement-breakpoint
ALTER TABLE `reward_rules` ADD `activate_by` text;--> statement-breakpoint
ALTER TABLE `reward_rules` ADD `activation_retroactive` integer DEFAULT true NOT NULL;