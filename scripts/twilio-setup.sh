#!/usr/bin/env bash
# Twilio-side setup via the REST API. Needs TWILIO_ACCOUNT_SID and
# TWILIO_AUTH_TOKEN in .env (copy the Auth Token from the Twilio console:
# https://console.twilio.com — Account Info. Never commit .env).
#
# Usage:
#   ./scripts/twilio-setup.sh numbers     # list phone numbers on the account
#   ./scripts/twilio-setup.sh webhook <E.164 number> <public voice URL>
#       # set VoiceUrl + StatusCallback on a number (e.g. https://xxx.onrender.com/voice)
#   ./scripts/twilio-setup.sh testcall <from Twilio number> <to phone>
#       # place a test call from the Twilio number to a real phone
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; [ -f .env ] && . .env; set +a

SID="${TWILIO_ACCOUNT_SID:-}"
TOKEN="${TWILIO_AUTH_TOKEN:-}"
[ -n "$SID" ] && [ -n "$TOKEN" ] || { echo "ERROR: set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in .env first." >&2; exit 1; }

API="https://api.twilio.com/2010-04-01/Accounts/$SID"
cmd="${1:-}"; shift || true

case "$cmd" in
  numbers)
    curl -s -u "$SID:$TOKEN" "$API/IncomingPhoneNumbers.json?PageSize=20" | python3 -m json.tool
    ;;
  webhook)
    NUMBER="${1:-}"; URL="${2:-}"
    [ -n "$NUMBER" ] && [ -n "$URL" ] || { echo "usage: $0 webhook <number> <voice-url>" >&2; exit 1; }
    # Find the number's SID
    NSID=$(curl -s -u "$SID:$TOKEN" "$API/IncomingPhoneNumbers.json?PhoneNumber=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$NUMBER")" \
      | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['incoming_phone_numbers'][0]['sid'] if d['incoming_phone_numbers'] else '')")
    [ -n "$NSID" ] || { echo "ERROR: number $NUMBER not found on this account." >&2; exit 1; }
    curl -s -u "$SID:$TOKEN" -X POST "$API/IncomingPhoneNumbers/$NSID.json" \
      --data-urlencode "VoiceUrl=$URL" \
      --data-urlencode "VoiceMethod=POST" \
      --data-urlencode "StatusCallback=$URL" \
      --data-urlencode "StatusCallbackMethod=POST" | python3 -m json.tool
    echo "VoiceUrl set to $URL for $NUMBER"
    ;;
  testcall)
    FROM="${1:-}"; TO="${2:-}"
    [ -n "$FROM" ] && [ -n "$TO" ] || { echo "usage: $0 testcall <from> <to>" >&2; exit 1; }
    curl -s -u "$SID:$TOKEN" -X POST "$API/Calls.json" \
      --data-urlencode "From=$FROM" --data-urlencode "To=$TO" \
      --data-urlencode "Url=https://demo.twilio.com/docs/voice.xml" | python3 -m json.tool
    ;;
  *)
    echo "usage: $0 {numbers|webhook <number> <voice-url>|testcall <from> <to>}" >&2
    exit 1
    ;;
esac
