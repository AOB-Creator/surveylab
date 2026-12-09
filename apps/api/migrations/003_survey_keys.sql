-- Stable keys that survive new survey versions.
-- `qkey` / `okey` are the ids the builder (packages/core Question.id / Option.id) uses: a question keeps its key
-- when a survey is edited and republished, so answers can be compared across versions.
-- Skip-logic conditions (questions.show_if) and answers.option_ids refer to these keys.

ALTER TABLE questions ADD COLUMN qkey uuid;
UPDATE questions SET qkey = id WHERE qkey IS NULL;
ALTER TABLE questions ALTER COLUMN qkey SET NOT NULL, ALTER COLUMN qkey SET DEFAULT gen_random_uuid();
ALTER TABLE questions ADD CONSTRAINT questions_version_qkey_key UNIQUE (version_id, qkey);

ALTER TABLE options ADD COLUMN okey uuid;
UPDATE options SET okey = id WHERE okey IS NULL;
ALTER TABLE options ALTER COLUMN okey SET NOT NULL, ALTER COLUMN okey SET DEFAULT gen_random_uuid();
ALTER TABLE options ADD CONSTRAINT options_question_okey_key UNIQUE (question_id, okey);

COMMENT ON COLUMN answers.option_ids IS 'option keys (options.okey), stable across survey versions';

-- Position must be free to move when the builder reorders questions; enforce uniqueness at commit time.
ALTER TABLE questions DROP CONSTRAINT questions_version_id_position_key;
ALTER TABLE questions ADD CONSTRAINT questions_version_position_key UNIQUE (version_id, position) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE options DROP CONSTRAINT options_question_id_position_key;
ALTER TABLE options ADD CONSTRAINT options_question_position_key UNIQUE (question_id, position) DEFERRABLE INITIALLY DEFERRED;
