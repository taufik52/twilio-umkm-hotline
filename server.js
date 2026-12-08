'use strict';
/**
 * UMKM Hotline — voice AI agent for a small Indonesian shop.
 *
 * Two call flows:
 *  1. Conversation Relay (default, RELAY_ENABLED=true): POST /voice returns
 *     TwiML with <Connect><ConversationRelay>, and the real-time dialogue
 *     runs over WebSocket /relay (Twilio handles STT/TTS + barge-in).
 *     Requires a Twilio account with Conversation Relay (promo code).
 *  2. Trial fallback (RELAY_ENABLED=false): POST /voice-basic returns
 *     <Say> + <Gather input="speech">, and POST /gather answers each
 *     utterance with Gemini. Works on a plain trial account.
 *
 * Orders are saved to data/orders.json and listed at GET /orders?key=...
 * No secrets are ever logged. Twilio request signatures are validated
 * whenever TWILIO_AUTH_TOKEN is set.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const { chat } = require('./lib/llm');
const { systemPrompt, splitReply, toTokens } = require('./lib/conversation');
const store = require('./lib/store');

// ---- minimal .env loader (no dependency) -------------------------------
(function loadEnv() {
  const envFile = path.join(__dirname, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
})();

const PORT = Number(process.env.PORT || 3000);
const SHOP_NAME = process.env.SHOP_NAME || 'Toko Berkah Jaya';
const SHOP_HOURS = process.env.SHOP_HOURS || '08:00-21:00 WIB';
const RELAY_ENABLED = (process.env.RELAY_ENABLED || 'true') !== 'false';
const AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN || '';
const OWNER_KEY = process.env.OWNER_KEY || '';

const log = (...a) => console.log(new Date().toISOString(), ...a);
const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// ---- sessions (in-memory, keyed by CallSid) ----------------------------
const sessions = new Map();
function getSession(callSid, from, to) {
  if (!sessions.has(callSid)) {
    sessions.set(callSid, {
      callSid,
      from: from || '',
      to: to || '',
      history: [
        { role: 'system', content: systemPrompt(SHOP_NAME, SHOP_HOURS, from || '') },
      ],
      turns: 0,
      orderSaved: null,
      ended: false,
    });
  }
  return sessions.get(callSid);
}

// ---- Twilio signature validation (HMAC-SHA1, standard algorithm) -------
function validSignature(req, params) {
  if (!AUTH_TOKEN) return true; // nothing to validate against; warn at boot
  const sig = req.headers['x-twilio-signature'];
  if (!sig) return false;
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const url = `${proto}://${req.headers.host}${req.url.split('?')[0]}`;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', AUTH_TOKEN).update(data).digest('base64');
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

function parseBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const out = {};
      for (const pair of raw.split('&')) {
        const [k, v] = pair.split('=');
        if (k) out[decodeURIComponent(k)] = decodeURIComponent((v || '').replace(/\+/g, ' '));
      }
      resolve(out);
    });
  });
}

function send(res, status, body, type = 'text/plain') {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8` });
  res.end(body);
}
const twiml = (inner) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;

// ---- LLM turn -----------------------------------------------------------
async function runTurn(session, userText) {
  session.history.push({ role: 'user', content: userText });
  const raw = await chat(session.history);
  const { text, order } = splitReply(raw);
  session.history.push({ role: 'assistant', content: text });
  session.turns += 1;
  let saved = null;
  if (order) {
    const phone = order.telepon || session.from || '';
    saved = store.save({ ...order, telepon: phone, callSid: session.callSid });
    session.orderSaved = saved;
    log(`[order] ${saved.id} call=${session.callSid} type=${order.jenis} name=${order.nama || '-'}`);
  }
  return { text, order: saved };
}

const GREETING = `Halo, selamat datang di ${SHOP_NAME}. Saya Sari, asisten hotline. Ada yang bisa saya bantu? Mau pesan barang, booking jadwal, atau bertanya dulu?`;

// ---- HTTP server --------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, JSON.stringify({
        status: 'ok',
        shop: SHOP_NAME,
        relayEnabled: RELAY_ENABLED,
        llmProvider: process.env.LLM_PROVIDER || 'gemini',
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        twilioSignatureCheck: Boolean(AUTH_TOKEN),
        sessions: sessions.size,
        orders: store.readAll().length,
      }), 'application/json');
    }

    if (req.method === 'GET' && url.pathname === '/') {
      return send(res, 200, `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${esc(SHOP_NAME)} — Hotline AI</title></head><body style="font-family:sans-serif;max-width:640px;margin:40px auto;padding:0 16px">
<h1>${esc(SHOP_NAME)} — Hotline AI</h1>
<p>Hotline suara berbahasa Indonesia (Twilio Conversation Relay + Gemini). Dibangun untuk Twilio Voice AI Hackathon 2027, Track 1.</p>
<ul>
<li><a href="/health">/health</a> — status server</li>
<li><code>POST /voice</code> — TwiML Conversation Relay</li>
<li><code>POST /voice-basic</code> — TwiML fallback &lt;Gather&gt; (trial)</li>
<li><code>GET /orders?key=...</code> — daftar pesanan (pemilik toko)</li>
</ul>
<p>Mode Relay: <b>${RELAY_ENABLED ? 'AKTIF' : 'NONAKTIF (fallback Gather)'}</b>. Pesanan tercatat: <b>${store.readAll().length}</b>.</p>
</body></html>`, 'text/html');
    }

    if (req.method === 'GET' && url.pathname === '/orders') {
      if (!OWNER_KEY || url.searchParams.get('key') !== OWNER_KEY) {
        return send(res, 403, JSON.stringify({ error: 'forbidden' }), 'application/json');
      }
      return send(res, 200, JSON.stringify(store.readAll(), null, 2), 'application/json');
    }

    if (req.method === 'POST' && url.pathname === '/voice') {
      const params = await parseBody(req);
      if (!validSignature(req, params)) return send(res, 403, 'Forbidden');
      const base = (process.env.PUBLIC_URL || '').replace(/\/$/, '')
        || `https://${req.headers.host}`;
      const relayUrl = base.replace(/^http/, 'ws') + '/relay';
      if (!RELAY_ENABLED) {
        return send(res, 200, twiml(
          `<Say language="id-ID">${esc(GREETING)}</Say>` +
          `<Redirect method="POST">/voice-basic</Redirect>`), 'text/xml');
      }
      return send(res, 200, twiml(
        `<Connect action="/connect-action" method="POST">` +
        `<ConversationRelay url="${esc(relayUrl)}" ` +
        `language="id-ID" transcriptionLanguage="id-ID" ttsLanguage="id-ID" ` +
        `transcriptionProvider="Google" ttsProvider="Google" ` +
        `voice="id-ID-Standard-A" speechModel="telephony" ` +
        `welcomeGreeting="${esc(GREETING)}" interruptible="true" ` +
        `dtmfDetection="true" partialPrompts="false" applicationReconnect="true" />` +
        `</Connect>`), 'text/xml');
    }

    if (req.method === 'POST' && url.pathname === '/voice-basic') {
      const params = await parseBody(req);
      if (!validSignature(req, params)) return send(res, 403, 'Forbidden');
      getSession(params.CallSid, params.From, params.To);
      return send(res, 200, twiml(
        `<Gather input="speech" language="id-ID" speechTimeout="auto" timeout="10" action="/gather" method="POST">` +
        `<Say language="id-ID">${esc(GREETING)}</Say></Gather>` +
        `<Say language="id-ID">Maaf, saya tidak mendengar jawaban. Silakan hubungi kami lagi. Terima kasih.</Say><Hangup/>`), 'text/xml');
    }

    if (req.method === 'POST' && url.pathname === '/gather') {
      const params = await parseBody(req);
      if (!validSignature(req, params)) return send(res, 403, 'Forbidden');
      const session = getSession(params.CallSid, params.From, params.To);
      const said = (params.SpeechResult || '').trim();
      if (!said) {
        return send(res, 200, twiml(
          `<Say language="id-ID">Maaf, saya tidak menangkap ucapan Anda. Bisa diulang?</Say>` +
          `<Gather input="speech" language="id-ID" speechTimeout="auto" timeout="10" action="/gather" method="POST"><Say language="id-ID">Silakan bicara setelah bunyi.</Say></Gather>` +
          `<Say language="id-ID">Terima kasih sudah menghubungi ${esc(SHOP_NAME)}.</Say><Hangup/>`), 'text/xml');
      }
      log(`[gather] ${params.CallSid} caller=${params.From} said="${said}"`);
      try {
        const { text, order } = await runTurn(session, said);
        if (order) {
          return send(res, 200, twiml(
            `<Say language="id-ID">${esc(text)} Nomor pesanan Anda ${esc(order.id)}.</Say><Hangup/>`), 'text/xml');
        }
        return send(res, 200, twiml(
          `<Gather input="speech" language="id-ID" speechTimeout="auto" timeout="10" action="/gather" method="POST">` +
          `<Say language="id-ID">${esc(text)}</Say></Gather>` +
          `<Say language="id-ID">Terima kasih sudah menghubungi ${esc(SHOP_NAME)}.</Say><Hangup/>`), 'text/xml');
      } catch (e) {
        log('[gather] LLM error:', e.message);
        return send(res, 200, twiml(
          `<Say language="id-ID">Maaf, ada gangguan sebentar. Bisa diulangi?</Say>` +
          `<Gather input="speech" language="id-ID" speechTimeout="auto" timeout="10" action="/gather" method="POST"><Say language="id-ID">Silakan bicara setelah bunyi.</Say></Gather>` +
          `<Say language="id-ID">Terima kasih sudah menghubungi ${esc(SHOP_NAME)}.</Say><Hangup/>`), 'text/xml');
      }
    }

    if (req.method === 'POST' && url.pathname === '/connect-action') {
      const params = await parseBody(req);
      if (!validSignature(req, params)) return send(res, 403, 'Forbidden');
      log(`[connect-action] ${params.CallSid} DialCallStatus=${params.DialCallStatus || '-'} handoff=${params.HandoffData || '-'}`);
      return send(res, 200, twiml(
        `<Say language="id-ID">Terima kasih sudah menghubungi ${esc(SHOP_NAME)}. Pesan Anda sudah kami teruskan, pemilik toko akan segera menghubungi Anda kembali.</Say><Hangup/>`), 'text/xml');
    }

    return send(res, 404, 'Not found');
  } catch (e) {
    log('[http] error:', e);
    return send(res, 500, 'Internal error');
  }
});

// ---- Conversation Relay WebSocket --------------------------------------
const wss = new WebSocketServer({ server, path: '/relay' });

wss.on('connection', (ws, req) => {
  log('[relay] WS connected', req.headers['x-twilio-signature'] ? '(signed)' : '(no signature header)');
  let callSid = '';
  let generation = 0; // bumped on interrupt to cancel in-flight TTS

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
    try {
      if (msg.type === 'setup') {
        callSid = msg.callSid || '';
        const session = getSession(callSid, msg.from, msg.to);
        session.reconnect = msg.connectionType === 'reconnect';
        log(`[relay] setup call=${callSid} from=${msg.from} to=${msg.to} type=${msg.connectionType || 'initial'}`);
        // If this is a reconnect, remind the caller briefly.
        if (msg.connectionType === 'reconnect') {
          ws.send(JSON.stringify({ type: 'text', token: 'Maaf, sambungan sempat terputus. Kita lanjutkan ya. ', last: true }));
        }
        return;
      }
      if (msg.type === 'prompt') {
        if (!msg.last) return; // wait for the final transcript of the turn
        const text = (msg.voicePrompt || '').trim();
        if (!text) return;
        const session = getSession(callSid, msg.from, msg.to);
        log(`[relay] prompt call=${callSid} lang=${msg.lang || '-'} text="${text}"`);
        const myGen = ++generation;
        try {
          const { text: reply, order } = await runTurn(session, text);
          if (myGen !== generation) return; // interrupted meanwhile
          const tokens = toTokens(reply);
          tokens.forEach((token, i) => {
            if (myGen !== generation) return;
            ws.send(JSON.stringify({
              type: 'text',
              token: token + ' ',
              last: i === tokens.length - 1,
              interruptible: true,
              preemptible: true,
            }));
          });
          if (order) {
            // Order is saved; let the spoken goodbye finish, then end
            // the session so <Connect> action can close the call politely.
            setTimeout(() => {
              if (ws.readyState === ws.OPEN) {
                ws.send(JSON.stringify({ type: 'end', handoffData: JSON.stringify({ reason: 'order-complete', orderId: order.id }) }));
              }
            }, 4000);
          }
        } catch (e) {
          log('[relay] LLM error:', e.message);
          if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'text', token: 'Maaf, ada gangguan sebentar. Bisa diulangi? ', last: true }));
          }
        }
        return;
      }
      if (msg.type === 'dtmf') {
        log(`[relay] dtmf call=${callSid} digit=${msg.digit}`);
        if (msg.digit === '0') {
          ws.send(JSON.stringify({ type: 'text', token: 'Baik, saya teruskan ke pemilik toko. Beliau akan menelepon Anda kembali. Terima kasih! ', last: true }));
          setTimeout(() => {
            if (ws.readyState === ws.OPEN) {
              ws.send(JSON.stringify({ type: 'end', handoffData: JSON.stringify({ reason: 'live-agent-handoff' }) }));
            }
          }, 4000);
        }
        return;
      }
      if (msg.type === 'interrupt') {
        generation++; // cancel in-flight generation/TTS
        log(`[relay] interrupt call=${callSid} cut="${(msg.utteranceUntilInterrupt || '').slice(0, 60)}"`);
        return;
      }
      if (msg.type === 'error') {
        log(`[relay] error call=${callSid}: ${msg.description || JSON.stringify(msg)}`);
        return;
      }
      log(`[relay] unknown message type: ${msg.type}`);
    } catch (e) {
      log('[relay] handler error:', e);
    }
  });

  ws.on('close', () => {
    const s = sessions.get(callSid);
    log(`[relay] WS closed call=${callSid} turns=${s ? s.turns : '?'} order=${s && s.orderSaved ? s.orderSaved.id : '-'}`);
  });
});

server.listen(PORT, () => {
  log(`UMKM Hotline listening on :${PORT} (relay=${RELAY_ENABLED ? 'on' : 'off'}, llm=${process.env.LLM_PROVIDER || 'gemini'}, shop="${SHOP_NAME}")`);
  if (!AUTH_TOKEN) log('WARN: TWILIO_AUTH_TOKEN not set — request signatures are NOT validated');
  if (!process.env.GEMINI_API_KEY) log('WARN: GEMINI_API_KEY not set — Gemini calls will fail (use LLM_PROVIDER=mock for tests)');
  if (!OWNER_KEY) log('WARN: OWNER_KEY not set — /orders is disabled');
});
