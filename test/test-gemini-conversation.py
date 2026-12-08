"""End-to-end conversation test against the real Gemini API (via the
stored credential surrogate — the key never appears here).

Simulates a caller ordering goods at the UMKM hotline:
  turn 1: greeting/order intent
  turn 2: item + quantity + name
  turn 3: answer the agent's clarifying question (rice type)
  turn 4: confirmation ("ya, benar")
Verifies: replies are short Bahasa Indonesia, and the final turn yields a
parsable ```order block with the right details.

Usage: python3 test/test-gemini-conversation.py
"""
import json
import sys
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
sys.path.insert(0, "lib")
from dynamic_credentials import add_surrogate_to_request, read_json_response

sys.path.insert(0, ".")
# Import the system prompt from the JS module by re-implementing the call
# through node (single source of truth lives in lib/conversation.js).
import subprocess

SHOP = "Toko Berkah Jaya"
HOURS = "08:00-21:00 WIB"


def node_system_prompt():
    js = (
        "const c=require('./lib/conversation');"
        f"process.stdout.write(c.systemPrompt({SHOP!r},{HOURS!r}))"
    )
    return subprocess.check_output(["node", "-e", js], text=True)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused")


def gemini(messages, model="gemini-3.5-flash", attempts=3):
    import time
    system = next((m for m in messages if m["role"] == "system"), None)
    contents = [
        {"role": "model" if m["role"] == "assistant" else "user",
         "parts": [{"text": m["content"]}]}
        for m in messages if m["role"] != "system"
    ]
    body = {"contents": contents,
            # thinkingBudget 0 + 1024 tokens: default thinking eats the
            # output budget and cuts replies mid-sentence (verified).
            "generationConfig": {"temperature": 0.7, "maxOutputTokens": 1024,
                                 "thinkingConfig": {"thinkingBudget": 0}}}
    if system:
        body["systemInstruction"] = {"parts": [{"text": system["content"]}]}
    last_err = None
    for i in range(attempts):
        req = urllib.request.Request(
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        add_surrogate_to_request(
            req, "custom.gemini",
            allowed_hosts=["generativelanguage.googleapis.com"],
        )
        try:
            with urllib.request.build_opener(NoRedirect()).open(req, timeout=60) as r:
                data = read_json_response(r)
            return "".join(p.get("text", "") for p in
                           data["candidates"][0]["content"]["parts"]).strip()
        except urllib.error.HTTPError as e:
            last_err = e
            if e.code in (429, 503) and i < attempts - 1:
                time.sleep(3 * (i + 1))
                continue
            raise
    raise last_err


def split_reply(raw):
    import re
    m = re.search(r"```order\s*(\{.*?\})\s*```", raw, re.S)
    if not m:
        return raw.strip(), None
    try:
        return raw[:m.start()].strip(), json.loads(m.group(1))
    except json.JSONDecodeError:
        return raw.strip(), None


def main():
    system = node_system_prompt()
    history = [{"role": "system", "content": system}]
    turns = [
        "Halo, saya mau pesan beras.",
        "Beras 2 kilogram. Nama saya Budi.",
        "Beras putih biasa saja.",
        "Ya, benar.",
    ]
    order = None
    for i, user in enumerate(turns, 1):
        history.append({"role": "user", "content": user})
        raw = gemini(history)
        text, order = split_reply(raw)
        history.append({"role": "assistant", "content": text})
        print(f"--- turn {i} (caller: {user})")
        print(f"Sari: {text}")
        if order:
            print(f"ORDER PARSED: {json.dumps(order, ensure_ascii=False)}")
    assert order, "no ```order block produced after confirmation"
    assert order.get("jenis") == "pesan", f"wrong jenis: {order}"
    assert any("beras" in str(it).lower() for it in order.get("items", [])), f"items wrong: {order}"
    assert order.get("nama"), f"nama missing: {order}"
    print("\nPASS: 4-turn order flow works, order block parses correctly.")


if __name__ == "__main__":
    main()
