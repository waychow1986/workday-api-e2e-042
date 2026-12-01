-- 工作日查询服务的建表脚本（编码计划 §3）。幂等：服务每次启动在 advisory lock 下执行。
-- 只用 CREATE ... IF NOT EXISTS、CREATE OR REPLACE 与 ALTER TABLE ... ENABLE ALWAYS TRIGGER；交付时不预置任何数据（BR-3、A4）。

CREATE TABLE IF NOT EXISTS schedule_year (
  year                  smallint PRIMARY KEY CHECK (year BETWEEN 1 AND 9999),
  published             boolean  NOT NULL DEFAULT false,
  last_saved_at         timestamptz NULL,
  last_saved_by_account text NULL,
  last_saved_by_name    text NULL,
  has_draft             boolean  NOT NULL DEFAULT false,
  draft_revision        bigint   NOT NULL DEFAULT 0 CHECK (draft_revision >= 0)
);

CREATE TABLE IF NOT EXISTS published_entry (
  day          date     PRIMARY KEY,
  year         smallint NOT NULL REFERENCES schedule_year(year),
  type         text     NOT NULL CHECK (type IN ('holiday', 'adjusted_workday')),
  holiday_name text     NOT NULL CHECK (char_length(holiday_name) BETWEEN 1 AND 10),
  CHECK (year = extract(year FROM day)),
  CHECK (type <> 'adjusted_workday' OR extract(isodow FROM day) IN (6, 7))
);
CREATE INDEX IF NOT EXISTS published_entry_year_idx ON published_entry (year);

CREATE TABLE IF NOT EXISTS draft_entry (
  day          date     PRIMARY KEY,
  year         smallint NOT NULL REFERENCES schedule_year(year),
  type         text     NOT NULL CHECK (type IN ('holiday', 'adjusted_workday')),
  holiday_name text     NOT NULL CHECK (char_length(holiday_name) BETWEEN 1 AND 10),
  CHECK (year = extract(year FROM day)),
  CHECK (type <> 'adjusted_workday' OR extract(isodow FROM day) IN (6, 7))
);
CREATE INDEX IF NOT EXISTS draft_entry_year_idx ON draft_entry (year);

CREATE TABLE IF NOT EXISTS change_batch (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  year             smallint NOT NULL,
  saved_at         timestamptz NOT NULL DEFAULT now(),
  saved_by_account text NOT NULL,
  saved_by_name    text NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('first_save', 'update')),
  change_count     integer NOT NULL
);
CREATE INDEX IF NOT EXISTS change_batch_saved_at_idx ON change_batch (saved_at DESC);

CREATE TABLE IF NOT EXISTS change_item (
  batch_id    bigint NOT NULL REFERENCES change_batch(id) ON DELETE RESTRICT,
  day         date   NOT NULL,
  action      text   NOT NULL CHECK (action IN ('add', 'update', 'delete')),
  before_type text NULL,
  before_name text NULL,
  after_type  text NULL,
  after_name  text NULL,
  PRIMARY KEY (batch_id, day)
);
CREATE INDEX IF NOT EXISTS change_item_day_idx ON change_item (day);

CREATE TABLE IF NOT EXISTS maintainer_session (
  token_hash bytea PRIMARY KEY,
  account    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

-- 修改历史只增不改不删（BR-4、R11；计划 §3.4）
CREATE OR REPLACE FUNCTION history_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'insufficient_privilege', MESSAGE = 'change history is append-only';
END;
$$;

-- 年份行永不删除、已录入不回退、版本号不变小（BR-2；计划 §3.1）
CREATE OR REPLACE FUNCTION schedule_year_protect() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION USING ERRCODE = 'insufficient_privilege', MESSAGE = 'schedule_year rows are never deleted';
  END IF;
  IF OLD.published AND NOT NEW.published THEN
    RAISE EXCEPTION USING ERRCODE = 'insufficient_privilege', MESSAGE = 'a recorded year cannot become unrecorded';
  END IF;
  IF NEW.draft_revision < OLD.draft_revision THEN
    RAISE EXCEPTION USING ERRCODE = 'insufficient_privilege', MESSAGE = 'draft_revision never decreases';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER change_batch_no_update_delete BEFORE UPDATE OR DELETE ON change_batch
  FOR EACH ROW EXECUTE FUNCTION history_is_append_only();
CREATE OR REPLACE TRIGGER change_batch_no_truncate BEFORE TRUNCATE ON change_batch
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
CREATE OR REPLACE TRIGGER change_item_no_update_delete BEFORE UPDATE OR DELETE ON change_item
  FOR EACH ROW EXECUTE FUNCTION history_is_append_only();
CREATE OR REPLACE TRIGGER change_item_no_truncate BEFORE TRUNCATE ON change_item
  FOR EACH STATEMENT EXECUTE FUNCTION history_is_append_only();
CREATE OR REPLACE TRIGGER schedule_year_guard BEFORE UPDATE OR DELETE ON schedule_year
  FOR EACH ROW EXECUTE FUNCTION schedule_year_protect();
CREATE OR REPLACE TRIGGER schedule_year_no_truncate BEFORE TRUNCATE ON schedule_year
  FOR EACH STATEMENT EXECUTE FUNCTION schedule_year_protect();

ALTER TABLE change_batch ENABLE ALWAYS TRIGGER change_batch_no_update_delete;
ALTER TABLE change_batch ENABLE ALWAYS TRIGGER change_batch_no_truncate;
ALTER TABLE change_item ENABLE ALWAYS TRIGGER change_item_no_update_delete;
ALTER TABLE change_item ENABLE ALWAYS TRIGGER change_item_no_truncate;
ALTER TABLE schedule_year ENABLE ALWAYS TRIGGER schedule_year_guard;
ALTER TABLE schedule_year ENABLE ALWAYS TRIGGER schedule_year_no_truncate;
