CREATE TABLE IF NOT EXISTS issue_reminders (
  openid TEXT NOT NULL,
  mag TEXT NOT NULL CHECK (mag IN ('qs','hqwg','djyj')),
  template TEXT NOT NULL,
  baseline INTEGER NOT NULL,
  claim TEXT,
  PRIMARY KEY (openid, mag, template)
);
CREATE INDEX IF NOT EXISTS reminder_pending ON issue_reminders(template,mag,claim,baseline);

CREATE TABLE IF NOT EXISTS paper_reminders (
  openid TEXT NOT NULL,
  mag TEXT NOT NULL CHECK (mag='studytimes'),
  template TEXT NOT NULL,
  baseline INTEGER NOT NULL,
  claim TEXT,
  PRIMARY KEY (openid, mag, template)
);
CREATE INDEX IF NOT EXISTS paper_pending ON paper_reminders(template,mag,claim,baseline);
