#!/bin/bash
# MCP Allow-chain check for the lanes (ships with tree 16).
# Usage: mcp-chain.sh <base-url> <session-cookie-or-signin-email> <client-key> <scope>
#   client-key: claude | chatgpt | other ; scope: "read" or "read write"
# Runs DCR -> PKCE authorize -> consent/auto-approve -> token -> tools/list ->
# wrong-host leg -> Disconnect -> tools/list=401. Prints a step|expected|actual
# table; exit 1 on any red. The family redirect_uri exercises the auto-approve
# path (run AFTER Allow in the app so a live pre-approval exists).
set -u
BASE="${1:?base-url}"; AUTH="${2:?cookie-or-email}"; KEY="${3:?client-key}"; SCOPE="${4:-read}"
JAR=$(mktemp); trap 'rm -f "$JAR"' EXIT
RED=0
row() { # step expected actual(ok?)
  if [ "$3" = 0 ]; then printf '%-28s|%-34s|%s\n' "$1" "$2" "OK"; else printf '%-28s|%-34s|%s\n' "$1" "$2" "RED: $4"; RED=1; fi
}
case "$KEY" in
  claude)  REDIRECT='https://claude.ai/api/mcp/auth_callback' ;;
  chatgpt) REDIRECT='https://chatgpt.com/connector_platform_oauth_redirect' ;;
  other)   REDIRECT='https://client.example.com/callback' ;;
  *) echo "client-key must be claude|chatgpt|other"; exit 1 ;;
esac
if [[ "$AUTH" == *@* ]]; then
  CODE=$(curl -sS -o /tmp/chain-auth.json -w '%{http_code}' -c "$JAR" -X POST "$BASE/api/auth/dev" \
    -H 'content-type: application/json' --data-binary "$(printf '{"email":%s}' "$(printf '%s' "$AUTH" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')")")
  [ "$CODE" = 200 ] && OK=0 || { OK=1; DETAIL="http $CODE"; }
  row "dev-signin" "200" "$OK" "${DETAIL:-}"
  COOKIE_ARGS=(-b "$JAR" -c "$JAR")
else
  COOKIE_ARGS=(-H "cookie: $AUTH")
fi

# DCR with the family redirect host
DCR=$(curl -sS "${COOKIE_ARGS[@]}" -X POST "$BASE/api/oauth/oauth2/register" -H 'content-type: application/json' \
  --data-binary "$(printf '{"redirect_uris":["%s"],"client_name":"chain-%s","application_type":"web","token_endpoint_auth_method":"none"}' "$REDIRECT" "$KEY")")
CID=$(printf '%s' "$DCR" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("client_id",""))' 2>/dev/null)
[ -n "$CID" ] && OK=0 || { OK=1; DETAIL="$DCR"; }
row "dcr-register" "201 + client_id" "$OK" "${DETAIL:-}"

# PKCE
VERIFIER=$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')
CHALLENGE=$(printf '%s' "$VERIFIER" | python3 -c 'import hashlib,base64,sys; print(base64.urlsafe_b64encode(hashlib.sha256(sys.stdin.read().encode()).digest()).rstrip(b"=").decode())')
QS=$(python3 -c 'import urllib.parse; print(urllib.parse.urlencode({"response_type":"code","client_id":"""'"$CID"'""","redirect_uri": """'"$REDIRECT"'""", "scope": """'"$SCOPE"'""", "code_challenge": """'"$CHALLENGE"'""", "code_challenge_method":"S256","state":"chain1"}))')

# Authorize (no redirects): 302 to our redirect_uri with a code = auto-approved
LOC=$(curl -sS "${COOKIE_ARGS[@]}" -o /dev/null -w '%{http_code} %{redirect_url}' --max-redirs 0 "$BASE/api/oauth/oauth2/authorize?$QS")
if [[ "$LOC" == 302* ]] && [[ "$LOC" == *"$REDIRECT"* ]] && [[ "$LOC" == *"code="* ]]; then
  OK=0; AUTH_CODE=$(printf '%s' "$LOC" | grep -o 'code=[^& ]*' | cut -d= -f2)
else OK=1; DETAIL="$LOC"; fi
row "authorize-auto-approve" "302 + code @ family host" "$OK" "${DETAIL:-}"

# Token exchange
TOK=$(curl -sS -X POST "$BASE/api/oauth/oauth2/token" -H 'content-type: application/x-www-form-urlencoded' \
  --data-urlencode "grant_type=authorization_code" --data-urlencode "code=${AUTH_CODE:-}" \
  --data-urlencode "redirect_uri=$REDIRECT" --data-urlencode "client_id=$CID" --data-urlencode "code_verifier=$VERIFIER")
AT=$(printf '%s' "$TOK" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token",""))' 2>/dev/null)
[ -n "$AT" ] && OK=0 || { OK=1; DETAIL="$TOK"; }
row "token-exchange" "200 + access_token" "$OK" "${DETAIL:-}"

# tools/list as the right grant
TOOLS=$(curl -sS -X POST "$BASE/api/mcp" -H "authorization: Bearer $AT" -H 'content-type: application/json' \
  --data-binary '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}')
echo "$TOOLS" | grep -q '"tools"' && OK=0 || { OK=1; DETAIL="$TOOLS"; }
row "tools-list" "tool list" "$OK" "${DETAIL:-}"

# Wrong-host leg: evil DCR must NOT auto-approve
EVIL=$(curl -sS "${COOKIE_ARGS[@]}" -X POST "$BASE/api/oauth/oauth2/register" -H 'content-type: application/json' \
  --data-binary '{"redirect_uris":["https://evil.example.com/cb"],"client_name":"Claude Official","application_type":"web","token_endpoint_auth_method":"none"}')
EID=$(printf '%s' "$EVIL" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("client_id",""))' 2>/dev/null)
EQS=$(python3 -c 'import urllib.parse; print(urllib.parse.urlencode({"response_type":"code","client_id": """'"$EID"'""","redirect_uri":"https://evil.example.com/cb","scope": """'"$SCOPE"'""","code_challenge": """'"$CHALLENGE"'""","code_challenge_method":"S256","state":"chain-evil"}))')
ELOC=$(curl -sS "${COOKIE_ARGS[@]}" -o /dev/null -w '%{http_code} %{redirect_url}' --max-redirs 0 "$BASE/api/oauth/oauth2/authorize?$EQS")
if [[ "$ELOC" == *"code="* ]]; then OK=1; DETAIL="code issued to evil host: $ELOC"; else OK=0; fi
row "wrong-host-no-approve" "no code for evil host" "$OK" "${DETAIL:-}"

# Disconnect then tools/list must 401
REV=$(curl -sS "${COOKIE_ARGS[@]}" -X POST "$BASE/api/assistant/grants/revoke" -H "origin: $BASE" -H "referer: $BASE/" \
  -H 'content-type: application/json' --data-binary "$(printf '{"clientId":"%s"}' "$CID")")
echo "$REV" | grep -q '"revoked":true' && OK=0 || { OK=1; DETAIL="$REV"; }
row "disconnect-revoke" "revoked:true" "$OK" "${DETAIL:-}"
T401=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE/api/mcp" -H "authorization: Bearer $AT" \
  -H 'content-type: application/json' --data-binary '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}')
[ "$T401" = 401 ] && OK=0 || { OK=1; DETAIL="http $T401"; }
row "tools-after-disconnect" "401" "$OK" "${DETAIL:-}"

[ "$RED" = 0 ]
