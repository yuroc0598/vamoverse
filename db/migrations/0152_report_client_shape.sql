-- Report back-compat: flag which client shape wrote the row. v3 reports always
-- carry >=1 evidence row, so evidence-less rows are legacy (6.5) shapes.
ALTER TABLE message_reports
  ADD COLUMN client_shape text NOT NULL DEFAULT 'v3' CHECK (client_shape IN ('v3', 'legacy'));
UPDATE message_reports SET client_shape = 'legacy'
  WHERE NOT EXISTS (SELECT 1 FROM message_report_evidence e WHERE e.report_id = message_reports.id);
