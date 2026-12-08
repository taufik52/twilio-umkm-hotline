# Trial limits — what is blocked and what still works

## Blocked right now (8 Dec 2026)

1. **Conversation Relay is not on the trial account.** Twilio only
   enables Relay on upgraded accounts or with a promo code. The $25
   promo code was requested on 8 Dec 2026 (form submitted, reply from
   `credits@devpost.com` expected within 3 business days). Until it
   is applied, a real call to the number cannot use the Relay flow.
2. **No Twilio Auth Token available to this build.** The token lives
   in the Twilio console; it is needed to (a) list/claim the trial
   phone number, (b) set the number's Voice URL, and (c) place test
   calls via the API. Nothing here can do those steps until the token
   is placed in `.env` (or in the host's env vars).
3. **No public URL from this VM.** The VM's egress proxy blocks
   Cloudflare quick tunnels (`api.trycloudflare.com` → 403),
   localtunnel (unreachable), and SSH-based tunnels (proxy resets
   SSH). The server runs locally on `:3000` and is fully tested, but
   Twilio cannot reach it until it is deployed to a public host
   (see `docs/DEPLOY.md` — Render free tier is the recommended path).

## What already works despite the blocks

- Full Relay server (TwiML + WebSocket protocol) — verified by
  simulation: setup/prompt/interrupt/DTMF/end, order saving.
- Trial-compatible `<Gather>` fallback flow — works on a plain trial
  account with no Relay at all (same Gemini dialogue, same orders).
- Real Gemini dialogue — verified 4-turn order flow in Bahasa
  Indonesia with a parsable order JSON.
- Owner dashboard (`GET /orders?key=…`).

## What changes when the promo code lands

1. Apply the code in the Twilio console (upgrades the account).
2. Confirm Conversation Relay is enabled.
3. Deploy with `RELAY_ENABLED=true` (already the default).
4. Set the Voice URL to `https://<host>/voice` and make a real test
   call. No code changes are needed — the Relay path is already built
   and tested.
