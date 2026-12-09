-- Telegram conversation state, keyed by an HMAC of the chat id (the raw id is never stored).
-- Not tied to any response: it only remembers which survey and step a chat is on.
CREATE TABLE bot_chats (
  chat_hash        text PRIMARY KEY,
  survey_slug      text NOT NULL,
  source           text,
  stage            text NOT NULL CHECK (stage IN ('lang', 'consent', 'survey')),
  lang             text,
  multi_selection  uuid[] NOT NULL DEFAULT '{}',
  updated_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE bot_chats ENABLE ROW LEVEL SECURITY;
CREATE POLICY bot_chats_engine ON bot_chats USING (app_role() = 'engine') WITH CHECK (app_role() = 'engine');
GRANT SELECT, INSERT, UPDATE, DELETE ON bot_chats TO surveylab_app;
