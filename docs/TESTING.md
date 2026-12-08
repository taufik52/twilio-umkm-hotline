# Testing

## 1. Gemini conversation test (real API)

```bash
python3 test/test-gemini-conversation.py
```

Uses the stored Gemini credential through the surrogate helper (the
key never appears in code or logs). Simulates a caller ordering 2 kg
of rice and confirming; asserts the replies are short Bahasa Indonesia
and the final turn yields a parsable ` ```order ` JSON block.

Verified 8 Dec 2026 — PASS (4 turns). Notes from the run:

- Model: `gemini-3.5-flash`. (`gemini-flash-latest` and
  `gemini-3.8-flash` returned 503 "high demand" that day;
  `gemini-2.0-flash` / `gemini-2.5-flash` are retired — 404.)
- The default Gemini "thinking" budget eats the output budget:
  with `maxOutputTokens: 300` replies were cut off mid-sentence.
  Fixed with `thinkingBudget: 0` + `maxOutputTokens: 1024`
  (see `lib/llm.js`). If replies ever truncate again, check
  `finishReason` in the raw response first.

## 2. Relay protocol simulation (no API calls, no Twilio)

```bash
LLM_PROVIDER=mock node server.js &
node test/test-relay-sim.js
```

Simulates Twilio's WebSocket sequence (setup → prompt → interrupt →
prompt → confirm) and asserts: `text` tokens arrive with a final
`last: true`, the interrupt is honoured, and exactly one order is
saved to `data/orders.json` with the right `callSid`.

Verified 8 Dec 2026 — PASS. The delayed `end` message (sent 4 s
after an order completes, so the spoken goodbye finishes first) was
verified separately and fires with
`handoffData: {"reason":"order-complete","orderId":"HB-…"}.

## 3. HTTP endpoints (curl)

```bash
curl localhost:3000/health
curl -X POST localhost:3000/voice -d "CallSid=CAtest&From=+6281&To=+1555"
# -> TwiML with <ConversationRelay url="wss://<host>/relay" ...>
curl -X POST localhost:3000/voice-basic -d "CallSid=CAtest&From=+6281&To=+1555"
# -> TwiML with <Gather input="speech" language="id-ID">
curl -X POST localhost:3000/gather -d "CallSid=CAtest&From=+6281&To=+1555&SpeechResult=Halo%20saya%20mau%20pesan%20beras"
# -> TwiML <Say> reply + next <Gather> (or <Hangup> once an order completes)
curl localhost:3000/orders                  # -> 403 without key
curl "localhost:3000/orders?key=$OWNER_KEY"  # -> JSON array of orders
```

Verified 8 Dec 2026 — all endpoints return as documented.

## 4. Real call test (needs Twilio account access)

Blocked until the Twilio Auth Token + trial number are configured
(see `docs/TRIAL-LIMITS.md`). Steps once unblocked:

1. Deploy (docs/DEPLOY.md) and set the number's Voice URL.
2. Call the Twilio number from a real phone, speak Bahasa Indonesia.
3. Check `GET /orders?key=…` — the order should appear.
4. Check the server log for `[relay] setup/prompt` lines.
