-- H3 (server half): reserve assistant names at registration. A client that
-- calls itself Claude/ChatGPT (or close variants) keeps that name only when
-- every registered redirect host is a family host (claude.ai / chatgpt.com);
-- otherwise the name is replaced with its own redirect host, so the consent
-- screen and the connections list can never show a stranger as Claude.
-- Rule parity with clientNameAllowed in
-- src/server/modules/connect/preapprovals.ts.
CREATE OR REPLACE FUNCTION reserved_oauth_client_name() RETURNS trigger AS $$
DECLARE
  uri text;
  host text;
  first_host text := NULL;
  all_family boolean := true;
BEGIN
  IF NEW.name IS NULL OR NEW.name !~* 'claude|anthropic|chatgpt|openai' THEN
    RETURN NEW;
  END IF;
  IF NEW."redirectUris" IS NULL OR jsonb_typeof(NEW."redirectUris") <> 'array'
     OR jsonb_array_length(NEW."redirectUris") = 0 THEN
    NEW.name := NEW."clientId";
    RETURN NEW;
  END IF;
  FOR uri IN SELECT jsonb_array_elements_text(NEW."redirectUris") LOOP
    host := lower(split_part(split_part(uri, '://', 2), '/', 1));
    IF first_host IS NULL THEN first_host := NULLIF(host, ''); END IF;
    IF host NOT IN ('claude.ai', 'chatgpt.com') THEN all_family := false; END IF;
  END LOOP;
  IF NOT all_family THEN
    NEW.name := COALESCE(first_host, NEW."clientId");
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS oauth_client_name_reservation ON "oauthClient";
CREATE TRIGGER oauth_client_name_reservation
  BEFORE INSERT OR UPDATE OF name, "redirectUris" ON "oauthClient"
  FOR EACH ROW EXECUTE FUNCTION reserved_oauth_client_name();
