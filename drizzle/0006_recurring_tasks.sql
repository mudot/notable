ALTER TABLE `tasks` ADD `recurrenceRule` json;--> statement-breakpoint
ALTER TABLE `tasks` ADD `parentTaskId` int;--> statement-breakpoint
ALTER TABLE `tasks` ADD CONSTRAINT `tasks_parentTaskId_tasks_id_fk` FOREIGN KEY (`parentTaskId`) REFERENCES `tasks`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `tasks_parent_task_id_idx` ON `tasks` (`parentTaskId`);