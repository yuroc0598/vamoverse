RECORD_COMPLETION = """INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command)
         SELECT $1, x.item_id, x.kind, x.title, x.context, x.detail, x.path, x.at::timestamptz, x.outcome, $3
         FROM jsonb_to_recordset($2::jsonb) AS x(item_id text, kind text, title text, context text, detail text, path text, at text, outcome text)
         ON CONFLICT (user_id, item_id) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title, context = EXCLUDED.context, detail = EXCLUDED.detail,
           path = EXCLUDED.path, at = EXCLUDED.at, outcome = EXCLUDED.outcome, command = EXCLUDED.command, completed_at = now()"""
