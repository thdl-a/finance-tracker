ALTER TABLE `loans` ADD `student_loan_kind` text;--> statement-breakpoint
ALTER TABLE `loans` ADD `repayment_plan` text;--> statement-breakpoint
ALTER TABLE `loans` ADD `rate_type` text;--> statement-breakpoint
ALTER TABLE `loans` ADD `pursuing_pslf` integer DEFAULT false NOT NULL;