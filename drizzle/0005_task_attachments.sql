CREATE TABLE `task_attachments` (
	`id` varchar(36) NOT NULL,
	`taskId` int NOT NULL,
	`userId` int NOT NULL,
	`storagePath` varchar(512) NOT NULL,
	`originalName` varchar(255) NOT NULL,
	`mimeType` varchar(127) NOT NULL,
	`sizeBytes` bigint NOT NULL,
	`status` enum('pending','confirmed') NOT NULL DEFAULT 'pending',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `task_attachments_id` PRIMARY KEY(`id`),
	CONSTRAINT `task_attachments_storagePath_unique` UNIQUE(`storagePath`)
);
--> statement-breakpoint
ALTER TABLE `task_attachments` ADD CONSTRAINT `task_attachments_taskId_tasks_id_fk` FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `task_attachments` ADD CONSTRAINT `task_attachments_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `task_attachments_task_id_idx` ON `task_attachments` (`taskId`);--> statement-breakpoint
CREATE INDEX `task_attachments_user_id_idx` ON `task_attachments` (`userId`);--> statement-breakpoint
CREATE INDEX `task_attachments_user_created_idx` ON `task_attachments` (`userId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `task_attachments_quota_idx` ON `task_attachments` (`userId`,`status`);