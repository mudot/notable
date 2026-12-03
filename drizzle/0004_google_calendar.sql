CREATE TABLE `google_calendar_connections` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`accessTokenCiphertext` text NOT NULL,
	`refreshTokenCiphertext` text NOT NULL,
	`expiresAt` datetime NOT NULL,
	`scope` varchar(512) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `google_calendar_connections_id` PRIMARY KEY(`id`),
	CONSTRAINT `google_calendar_connections_user_unique` UNIQUE(`userId`)
);
--> statement-breakpoint
CREATE TABLE `task_calendar_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`taskId` int NOT NULL,
	`eventId` varchar(512) NOT NULL,
	`syncedTitle` varchar(240) NOT NULL,
	`syncedDescription` text,
	`syncedStartAt` datetime NOT NULL,
	`syncedEndAt` datetime NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `task_calendar_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `task_calendar_events_user_task_unique` UNIQUE(`userId`,`taskId`)
);
--> statement-breakpoint
ALTER TABLE `google_calendar_connections` ADD CONSTRAINT `google_calendar_connections_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_calendar_events` ADD CONSTRAINT `task_calendar_events_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_calendar_events` ADD CONSTRAINT `task_calendar_events_taskId_tasks_id_fk` FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `task_calendar_events_user_id_idx` ON `task_calendar_events` (`userId`);