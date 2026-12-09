-- SurveyLab initial schema.
-- Runs as the owner role. The API connects as `surveylab_app`, which is not the table owner
-- and has no BYPASSRLS, so every query it makes passes through the policies below.
--
-- Each API transaction sets, with SET LOCAL:
--   app.role         'researcher' | 'super_admin' | 'engine' (anonymous respondent flow) | 'auth' (login lookup)
--   app.user_id      the signed-in user (researcher / super_admin)
--   app.response_id  the respondent's own response (engine, after start)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION app_role() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('app.role', true), ''), 'none') $$;

CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION app_response_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.response_id', true), '')::uuid $$;

-- Plans: limits are enforced in one place in the API; payments come later.
CREATE TABLE plans (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  limits      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO plans (id, name, limits) VALUES
  ('free', 'Free', '{"maxSurveys": null, "maxResponsesPerSurvey": null}');

CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text NOT NULL,
  password_hash      text NOT NULL,
  role               text NOT NULL DEFAULT 'researcher' CHECK (role IN ('researcher', 'super_admin')),
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'blocked')),
  plan_id            text NOT NULL DEFAULT 'free' REFERENCES plans(id),
  ui_language        text NOT NULL DEFAULT 'uz' CHECK (ui_language IN ('uz', 'ru', 'en', 'kaa')),
  email_verified_at  timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE surveys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title         text NOT NULL,
  slug          text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,31}$'),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'closed')),
  channels      text[] NOT NULL DEFAULT '{telegram,web}' CHECK (channels <@ ARRAY['telegram', 'web']),
  languages     text[] NOT NULL DEFAULT '{uz}' CHECK (languages <@ ARRAY['uz', 'ru', 'en', 'kaa']),
  consent_text  jsonb NOT NULL DEFAULT '{}'::jsonb,
  settings      jsonb NOT NULL DEFAULT '{}'::jsonb, -- e.g. {"kAnonymity": 5}
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX surveys_owner_idx ON surveys (owner_id);

-- Questions are frozen per published version, so every answer stays tied to the exact wording.
CREATE TABLE survey_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id     uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  version       int  NOT NULL,
  published_at  timestamptz,
  UNIQUE (survey_id, version)
);

CREATE TABLE questions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id   uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  version_id  uuid NOT NULL REFERENCES survey_versions(id) ON DELETE CASCADE,
  position    int  NOT NULL,
  section     text,
  type        text NOT NULL CHECK (type IN ('single', 'dropdown', 'multi', 'scale', 'number', 'text', 'date')),
  code        text NOT NULL,
  text        jsonb NOT NULL,
  required    boolean NOT NULL DEFAULT true,
  config      jsonb NOT NULL DEFAULT '{}'::jsonb, -- type-specific settings (min, max, maxLength, ...)
  show_if     jsonb,                               -- skip logic condition (packages/core Condition)
  UNIQUE (version_id, position),
  UNIQUE (version_id, code)
);

CREATE TABLE options (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id    uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  question_id  uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  position     int  NOT NULL,
  code         text NOT NULL,
  label        jsonb NOT NULL,
  UNIQUE (question_id, position),
  UNIQUE (question_id, code)
);

-- One row per respondent attempt. No name, phone, username or IP is ever stored.
CREATE TABLE responses (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id        uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  version_id       uuid NOT NULL REFERENCES survey_versions(id),
  respondent_hash  text NOT NULL, -- HMAC-SHA256(telegram id or browser token, secret)
  channel          text NOT NULL CHECK (channel IN ('telegram', 'web')),
  source           text CHECK (source ~ '^[A-Za-z0-9_-]{1,32}$'),
  lang             text NOT NULL CHECK (lang IN ('uz', 'ru', 'en', 'kaa')),
  status           text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'dropped')),
  current_question uuid REFERENCES questions(id),
  flags            text[] NOT NULL DEFAULT '{}', -- speeder, straight_lining, gibberish
  excluded         boolean NOT NULL DEFAULT false, -- excluded from analysis, never deleted
  started_at       timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz,
  UNIQUE (survey_id, respondent_hash)
);
CREATE INDEX responses_survey_status_idx ON responses (survey_id, status);

CREATE TABLE answers (
  response_id  uuid NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  question_id  uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  survey_id    uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  option_ids   uuid[],
  num_value    numeric,
  text_value   text,
  extra        jsonb,
  answered_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (response_id, question_id)
);
CREATE INDEX answers_question_idx ON answers (question_id);
CREATE INDEX answers_survey_idx ON answers (survey_id);

CREATE TABLE events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  response_id  uuid NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  survey_id    uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  type         text NOT NULL CHECK (type IN ('start', 'view', 'answer', 'back', 'drop', 'complete')),
  question_id  uuid REFERENCES questions(id) ON DELETE CASCADE,
  ts           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_survey_ts_idx ON events (survey_id, ts);

-- ---------------------------------------------------------------------------
-- Row-Level Security
-- ---------------------------------------------------------------------------
ALTER TABLE users            ENABLE ROW LEVEL SECURITY;
ALTER TABLE surveys          ENABLE ROW LEVEL SECURITY;
ALTER TABLE survey_versions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE options          ENABLE ROW LEVEL SECURITY;
ALTER TABLE responses        ENABLE ROW LEVEL SECURITY;
ALTER TABLE answers          ENABLE ROW LEVEL SECURITY;
ALTER TABLE events           ENABLE ROW LEVEL SECURITY;

-- A survey the current session may manage (owner or super admin).
CREATE OR REPLACE FUNCTION can_manage_survey(sid uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT app_role() = 'super_admin'
        OR (app_role() = 'researcher' AND EXISTS (SELECT 1 FROM surveys s WHERE s.id = sid AND s.owner_id = app_user_id()))
  $$;

-- A live survey the anonymous respondent flow may read and answer.
CREATE OR REPLACE FUNCTION is_live_survey(sid uuid) RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT app_role() = 'engine' AND EXISTS (SELECT 1 FROM surveys s WHERE s.id = sid AND s.status = 'live')
  $$;

-- users: own row; super admin all; 'auth' may look up and register accounts.
CREATE POLICY users_self ON users
  USING (id = app_user_id() OR app_role() IN ('super_admin', 'auth'))
  WITH CHECK (app_role() IN ('super_admin', 'auth') OR (id = app_user_id() AND role = 'researcher'));

-- surveys
CREATE POLICY surveys_manage ON surveys
  USING (app_role() = 'super_admin' OR (app_role() = 'researcher' AND owner_id = app_user_id()))
  WITH CHECK (app_role() = 'super_admin' OR (app_role() = 'researcher' AND owner_id = app_user_id()));
CREATE POLICY surveys_engine_read ON surveys FOR SELECT
  USING (app_role() = 'engine' AND status = 'live');

-- survey content: managed by the owner, readable by the engine while live
CREATE POLICY versions_manage  ON survey_versions USING (can_manage_survey(survey_id)) WITH CHECK (can_manage_survey(survey_id));
CREATE POLICY versions_engine  ON survey_versions FOR SELECT USING (is_live_survey(survey_id) AND published_at IS NOT NULL);
CREATE POLICY questions_manage ON questions USING (can_manage_survey(survey_id)) WITH CHECK (can_manage_survey(survey_id));
CREATE POLICY questions_engine ON questions FOR SELECT USING (is_live_survey(survey_id));
CREATE POLICY options_manage   ON options USING (can_manage_survey(survey_id)) WITH CHECK (can_manage_survey(survey_id));
CREATE POLICY options_engine   ON options FOR SELECT USING (is_live_survey(survey_id));

-- responses, answers, events: researchers read and flag their own; the engine writes and reads only
-- the respondent's own response, and only while the survey is live.
CREATE POLICY responses_manage ON responses USING (can_manage_survey(survey_id)) WITH CHECK (can_manage_survey(survey_id));
CREATE POLICY responses_engine_insert ON responses FOR INSERT WITH CHECK (is_live_survey(survey_id));
-- The engine may look up a respondent by hash to resume; the hash is a keyed HMAC, so it cannot be enumerated.
CREATE POLICY responses_engine_select ON responses FOR SELECT USING (is_live_survey(survey_id));
CREATE POLICY responses_engine_update ON responses FOR UPDATE
  USING (is_live_survey(survey_id) AND id = app_response_id())
  WITH CHECK (is_live_survey(survey_id) AND id = app_response_id());

CREATE POLICY answers_manage ON answers FOR SELECT USING (can_manage_survey(survey_id));
CREATE POLICY answers_engine ON answers
  USING (is_live_survey(survey_id) AND response_id = app_response_id())
  WITH CHECK (is_live_survey(survey_id) AND response_id = app_response_id());

CREATE POLICY events_manage ON events FOR SELECT USING (can_manage_survey(survey_id));
CREATE POLICY events_engine ON events FOR INSERT
  WITH CHECK (is_live_survey(survey_id) AND response_id = app_response_id());

-- Keep denormalised survey_id consistent with its parent row.
-- SECURITY DEFINER: the parent lookup must not be hidden by RLS; it only compares ids and raises.
CREATE OR REPLACE FUNCTION check_survey_id() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE parent uuid;
BEGIN
  IF TG_TABLE_NAME = 'questions' THEN
    SELECT survey_id INTO parent FROM survey_versions WHERE id = NEW.version_id;
  ELSIF TG_TABLE_NAME = 'options' THEN
    SELECT survey_id INTO parent FROM questions WHERE id = NEW.question_id;
  ELSE
    SELECT survey_id INTO parent FROM responses WHERE id = NEW.response_id;
  END IF;
  IF parent IS DISTINCT FROM NEW.survey_id THEN
    RAISE EXCEPTION '% survey_id does not match its parent', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER questions_survey_id BEFORE INSERT OR UPDATE ON questions FOR EACH ROW EXECUTE FUNCTION check_survey_id();
CREATE TRIGGER options_survey_id   BEFORE INSERT OR UPDATE ON options   FOR EACH ROW EXECUTE FUNCTION check_survey_id();
CREATE TRIGGER answers_survey_id   BEFORE INSERT OR UPDATE ON answers   FOR EACH ROW EXECUTE FUNCTION check_survey_id();
CREATE TRIGGER events_survey_id    BEFORE INSERT OR UPDATE ON events    FOR EACH ROW EXECUTE FUNCTION check_survey_id();

-- ---------------------------------------------------------------------------
-- Application role (password is set by scripts/migrate.ts from APP_DB_PASSWORD)
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'surveylab_app') THEN
    CREATE ROLE surveylab_app LOGIN NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO surveylab_app;
GRANT SELECT ON plans TO surveylab_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, surveys, survey_versions, questions, options, responses, answers TO surveylab_app;
GRANT SELECT, INSERT ON events TO surveylab_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO surveylab_app;
