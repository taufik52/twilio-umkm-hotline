# UMKM Hotline — Voice AI for Small Indonesian Shops

A real-time voice AI hotline in **Bahasa Indonesia** for small businesses
(UMKM). Callers phone in, talk to an AI assistant named **Sari**, place
orders or book appointments, and the shop owner sees every order in a
simple dashboard. Built with **Twilio Conversation Relay** + **Google
Gemini**.

Built for the **Twilio Voice AI Hackathon 2027** (Devpost, Track 1:
The Voice AI Agent). Submission deadline: 26 January 2027.

## What it does

- Answers incoming calls in Bahasa Indonesia (greeting, order taking,
  booking, questions about opening hours).
- Collects order details — item, quantity, name — reads them back for
  confirmation, and saves the order with a reference code
  (e.g. `HB-0001`).
- Handles interruptions (barge-in): if the caller talks over the AI,
  the AI stops and listens.
- Owner dashboard: `GET /orders?key=<OWNER_KEY>` lists all orders.
- If the caller presses `0` or asks for a human, the call is closed
  with a handoff note for the shop owner.

## Architecture

```
Caller ──phone──▶ Twilio number ──webhook──▶ POST /voice
                                            (TwiML: <Connect><ConversationRelay>)
Twilio ◀── wss://<host>/relay ──▶ Node server (server.js)
   │  STT/TTS + barge-in handled by Twilio
   ▼
Gemini (gemini-3.5-flash) — Bahasa Indonesia dialogue, order JSON
   ▼
data/orders.json — order store, read via GET /orders
```

Two call flows in one server:

| Flow | Endpoint | When |
| --- | --- | --- |
| Conversation Relay (full) | `POST /voice` → `wss://…/relay` | `RELAY_ENABLED=true` (needs Relay on the account) |
| Trial fallback (`<Gather>`) | `POST /voice-basic` → `POST /gather` | `RELAY_ENABLED=false` (works on a plain trial account) |

Conversation Relay is **not** available on Twilio trial accounts — the
fallback flow exists so the agent can be tested end-to-end before the
$25 promo code is applied. See `docs/TRIAL-LIMITS.md`.

## Quick start (local)

```bash
cp .env.example .env   # fill in GEMINI_API_KEY (and Twilio keys when ready)
npm install
npm start              # listens on :3000
curl localhost:3000/health
```

Without a Gemini key, start with `LLM_PROVIDER=mock` for protocol
tests (canned replies, no API calls).

## Deploy

See [`docs/DEPLOY.md`](docs/DEPLOY.md) — Render free tier is the
recommended path (one-click via `render.yaml`, no credit card). Then
point the Twilio number's Voice URL at `https://<your-host>/voice`
(or use `scripts/twilio-setup.sh`).

## Tests

```bash
# Real Gemini conversation test (3-turn order flow, needs the vault-backed
# helper; uses the stored Gemini credential, no key in the repo):
python3 test/test-gemini-conversation.py

# Relay protocol simulation against a local server (mock LLM):
LLM_PROVIDER=mock node server.js &
node test/test-relay-sim.js
```

Verified 8 Dec 2026: 4-turn Gemini order flow passes (Indonesian
replies, order JSON parses); Relay sim passes (setup/prompt/interrupt/
order save/delayed `end`); all HTTP endpoints verified with curl.

## Project structure

```
server.js              HTTP + WebSocket server, TwiML, session handling
lib/conversation.js    System prompt (Bahasa Indonesia), order parsing
lib/llm.js             Gemini REST client (retry on 429/503) + mock
lib/store.js           JSON order store
scripts/twilio-setup.sh  Twilio API: list numbers, set webhook, test call
test/                  Conversation + Relay protocol tests
docs/                  DEPLOY.md, TESTING.md, TRIAL-LIMITS.md
render.yaml            Render free-tier blueprint
```

## Cost to run

- Twilio trial: 30 days, 75 voice minutes + 100 SMS free; $25 promo
  code (requested) unlocks Conversation Relay.
- Gemini `gemini-3.5-flash`: pennies per call at hackathon volume
  (a 3-minute call is roughly a few hundred input + output tokens).
- Render free tier: $0 (spins down after inactivity).
- No other paid services. Total running cost for the demo: ~$0.

## Known limitations

- Orders are stored in a local JSON file — fine for a demo, not for
  production (use a database for real traffic).
- No live-agent transfer (trial has no second line); "talk to a human"
  ends with a callback promise instead.
- Free-tier hosts sleep after inactivity (first call wakes ~30–60 s).
- Indonesian TTS voice is `id-ID-Standard-A` (Google); if Twilio
  reports error 64106 for the voice, remove the `voice` attribute in
  `server.js` to fall back to the default voice for `id-ID`.

## License

MIT — see [LICENSE](LICENSE).
