-- Report v3: review status + evidence rows.
ALTER TABLE message_reports
  ADD COLUMN status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'reviewed', 'actioned', 'dismissed'));

CREATE TABLE message_report_evidence (
  report_id  text NOT NULL REFERENCES message_reports(id) ON DELETE CASCADE,
  message_id text NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (report_id, message_id)
);
