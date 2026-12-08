# Deploy — UMKM Hotline

The server is a plain Node.js app (one HTTP server + one WebSocket
endpoint). Any host that runs long-lived Node processes with a public
`https`/`wss` URL works. Recommended: **Render free tier** (no credit
card, native WebSocket support, public `https://….onrender.com` URL).

## Option A — Render (recommended, ~5 minutes)

1. Push this repo to GitHub (already done: `taufik52/twilio-umkm-hotline`).
2. In the Render dashboard, **New → Web Service → Build and deploy from
   a Git repository**, pick the repo. `render.yaml` in this repo
   pre-fills everything: Node, `npm install`, `npm start`, free plan.
3. Set these environment variables in the Render dashboard:
   - `TWILIO_ACCOUNT_SID` — from the Twilio console (Account Info)
   - `TWILIO_AUTH_TOKEN` — from the Twilio console (Account Info)
   - `GEMINI_API_KEY` — from Google AI Studio
   - `GEMINI_MODEL` — `gemini-3.5-flash` (verified working Dec 2026)
   - `RELAY_ENABLED` — `true` once the account has Conversation Relay,
     `false` while still on trial (uses the `<Gather>` fallback)
   - `OWNER_KEY` — a long random string (guards `GET /orders`)
   - `SHOP_NAME`, `SHOP_HOURS` — optional
4. Deploy. Render gives you `https://twilio-umkm-hotline.onrender.com`.
   Note: the free tier spins down after inactivity — the first call after
   a pause takes ~30–60 s to wake up. (Paid Starter keeps it always on.)

## Option B — any other Node host

Same requirements: Node ≥ 20, public `https` URL, WebSocket support,
`npm install && npm start`, same env vars as above. Deno Deploy,
Koyeb, or a VPS all work. Netlify/Vercel serverless functions do NOT
work for this app (no persistent WebSocket).

## Point Twilio at the server

In the Twilio console (or via the script):

```
./scripts/twilio-setup.sh webhook +15550001111 https://<your-host>/voice
```

Needs `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN` in `.env`. Then set
the number's **Voice URL** to `https://<your-host>/voice` (POST).
While on trial with `RELAY_ENABLED=false`, point it at
`https://<your-host>/voice-basic` instead (same server, Gather flow).

Trial numbers: a trial account includes one free phone number — claim
it in the Twilio console under **Phone Numbers → Buy a number** (the
trial number itself is free). Trial accounts can only call verified
numbers, so verify the owner's/test phone first.

## Verify the public URL (after deploy)

```bash
curl https://<your-host>/health
# -> {"status":"ok","relayEnabled":true,...}

# TwiML check (should return <ConversationRelay> XML):
curl -X POST https://<your-host>/voice -d "CallSid=CAtest&From=+6281&To=+1555"

# WebSocket check (needs wscat or the sim test pointed at the host):
PORT=443 node test/test-relay-sim.js   # set URL inside the test to wss://<host>/relay
```

## After the $25 promo code is applied

1. Confirm Conversation Relay is enabled on the account (console).
2. Set `RELAY_ENABLED=true` and redeploy (or restart).
3. Make a real test call to the Twilio number and speak in Bahasa
   Indonesia. Orders appear at `GET /orders?key=<OWNER_KEY>`.
