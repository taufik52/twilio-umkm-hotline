'use strict';
/**
 * Minimal Gemini client (REST, no SDK) + a deterministic mock provider
 * for protocol tests that must not spend API calls.
 *
 * Real calls: POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
 * with header x-goog-api-key: GEMINI_API_KEY.
 * The key is read from process.env only — never hardcode it.
 */

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

/** fetch with retries on 429/503 (Gemini overloads briefly under load). */
async function fetchWithRetry(url, opts, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, opts);
      if (res.status === 429 || res.status === 503) {
        lastErr = new Error(`Gemini ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
        continue;
      }
      return res;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw lastErr;
}

async function geminiChat(messages, { model = MODEL } = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const system = messages.find((m) => m.role === 'system');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
  const body = {
    contents,
    // thinkingBudget 0: the model must not burn the output budget on
    // hidden reasoning (with the default budget, replies were cut off
    // mid-sentence at maxOutputTokens). 1024 leaves ample room.
    generationConfig: {
      temperature: 0.7,
      maxOutputTokens: 1024,
      thinkingConfig: { thinkingBudget: 0 },
    },
  };
  if (system) body.systemInstruction = { parts: [{ text: system.content }] };
  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Gemini ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((p) => p.text || '')
    .join('')
    .trim();
  if (!text) throw new Error('Gemini returned an empty reply');
  return text;
}

/** Deterministic canned replies, driven by keywords. For protocol tests. */
function mockChat(messages) {
  const lastRaw = (messages[messages.length - 1]?.content || '').trim();
  const last = lastRaw.toLowerCase();
  const history = messages.map((m) => m.content).join(' ').toLowerCase();
  const confirmed = /^(ya|iya|benar|betul|oke|ok|setuju)\b/.test(last)
    && /pesan|booking|jadwal/.test(history);
  if (/(terima kasih|makasih|dadah|sampai jumpa)/.test(last)) {
    return 'Sama-sama, terima kasih sudah menghubungi. Sampai jumpa!';
  }
  if (confirmed) {
    return 'Baik, pesanan sudah saya catat. Pemilik toko akan segera menghubungi untuk konfirmasi akhir. Terima kasih sudah menghubungi!\n```order\n{"type": "order", "nama": "Budi", "telepon": "+6281234567890", "jenis": "pesan", "items": [{"nama": "beras", "jumlah": "2 kg"}], "jadwal": "", "catatan": "tes mock"}\n```';
  }
  if (/pesan|beli|order/.test(last)) {
    return 'Baik, mau pesan apa dan berapa jumlahnya? Boleh sebutkan nama Anda juga.';
  }
  if (/booking|janji|jadwal|reservasi/.test(last)) {
    return 'Baik, untuk booking, layanan apa yang diinginkan, dan tanggal serta jam berapa?';
  }
  if (/jam buka|buka jam|tutup jam/.test(last)) {
    return 'Toko kami buka setiap hari pukul 08:00 sampai 21:00 WIB. Ada lagi yang bisa saya bantu?';
  }
  if (/manusia|pemilik|orang asli|cs/.test(last)) {
    return 'Baik, saya teruskan pesan Anda ke pemilik toko dan beliau akan menelepon balik. Terima kasih!';
  }
  return 'Halo, selamat datang. Ada yang bisa saya bantu? Mau pesan barang, booking jadwal, atau bertanya dulu?';
}

async function chat(messages, opts = {}) {
  const provider = process.env.LLM_PROVIDER || 'gemini';
  if (provider === 'mock') return mockChat(messages);
  return geminiChat(messages, opts);
}

module.exports = { chat, geminiChat, mockChat };
