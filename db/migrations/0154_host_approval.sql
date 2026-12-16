-- 77-3: co-host approval gate. A new user who registers on an invite and
-- accepts waits as pending_host_approval until the host allows them.
ALTER TABLE event_hosts DROP CONSTRAINT event_hosts_status_check;
ALTER TABLE event_hosts ADD CONSTRAINT event_hosts_status_check
  CHECK (status IN ('invited', 'accepted', 'declined', 'removed', 'pending_host_approval'));
DROP INDEX event_hosts_one_per_user;
CREATE UNIQUE INDEX event_hosts_one_per_user ON event_hosts (event_id, user_id)
  WHERE user_id IS NOT NULL AND status IN ('invited', 'accepted', 'pending_host_approval');
