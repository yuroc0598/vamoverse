-- Report v3 evidence table missed RLS in 0149 (lanes already applied it):
-- repo convention is bare ENABLE (service-role-only access, no policies).
ALTER TABLE message_report_evidence ENABLE ROW LEVEL SECURITY;
