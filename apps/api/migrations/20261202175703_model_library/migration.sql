PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_artifact` (
	`id` text PRIMARY KEY,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`visibility` text DEFAULT 'private' NOT NULL,
	`latest_version` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_seq` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_artifact`(`id`, `owner_id`, `title`, `kind`, `visibility`, `latest_version`, `created_at`, `updated_at`) SELECT `id`, `owner_id`, `title`, `kind`, `visibility`, `latest_version`, `created_at`, `updated_at` FROM `artifact`;--> statement-breakpoint
DROP TABLE `artifact`;--> statement-breakpoint
ALTER TABLE `__new_artifact` RENAME TO `artifact`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `artifact_owner_updated_idx` ON `artifact` (`owner_id`,`updated_at`);--> statement-breakpoint
DROP TABLE `artifact_version`;