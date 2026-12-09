CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tap_id` integer,
	`type` text NOT NULL,
	`source` text NOT NULL,
	`schedule_id` integer,
	`occurrence_date` text,
	`reason` text,
	`at` text NOT NULL,
	FOREIGN KEY (`tap_id`) REFERENCES `taps`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `events_occurrence_unique` ON `events` (`schedule_id`,`occurrence_date`) WHERE "events"."type" IN ('opened', 'skipped');--> statement-breakpoint
CREATE TABLE `schedules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tap_id` integer NOT NULL,
	`days` text NOT NULL,
	`start_time` text NOT NULL,
	`duration_sec` integer NOT NULL,
	`enabled` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`tap_id`) REFERENCES `taps`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `system` (
	`id` integer PRIMARY KEY NOT NULL,
	`active` integer NOT NULL,
	CONSTRAINT "system_single_row" CHECK("system"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `taps` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
-- Seed, added by hand (DESIGN.md §6): 6 zone taps, and the system starts inactive.
INSERT INTO `taps` (`id`, `name`) VALUES (1, 'Tap 1'), (2, 'Tap 2'), (3, 'Tap 3'), (4, 'Tap 4'), (5, 'Tap 5'), (6, 'Tap 6');
--> statement-breakpoint
INSERT INTO `system` (`id`, `active`) VALUES (1, 0);
