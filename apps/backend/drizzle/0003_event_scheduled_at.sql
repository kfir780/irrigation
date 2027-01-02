ALTER TABLE `events` ADD `scheduled_at` text;--> statement-breakpoint
CREATE INDEX `events_at` ON `events` (`at`);--> statement-breakpoint
CREATE INDEX `events_tap_id` ON `events` (`tap_id`);