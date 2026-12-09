CREATE TABLE task_boards (id serial PRIMARY KEY, owner_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE, name varchar(120) NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX task_boards_owner_unique ON task_boards(owner_id);
CREATE TABLE task_board_columns (id serial PRIMARY KEY, board_id integer NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE, name varchar(80) NOT NULL, position integer NOT NULL, color varchar(7) NOT NULL DEFAULT '#8B7CE8', status task_status);
CREATE UNIQUE INDEX task_board_columns_board_position_unique ON task_board_columns(board_id, position);
CREATE INDEX task_board_columns_board_id_idx ON task_board_columns(board_id);
ALTER TABLE tasks ADD COLUMN "columnId" integer REFERENCES task_board_columns(id) ON DELETE SET NULL;
CREATE INDEX tasks_column_id_idx ON tasks("columnId");
