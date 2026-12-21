import assert from "node:assert/strict";
import test from "node:test";
import { sendTelegramAlert, telegramStatus } from "./telegram.ts";

test("Telegram stays disabled without credentials", async () => {
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHAT_ID;
  assert.equal(telegramStatus().configured, false);
  assert.equal(await sendTelegramAlert("test"), false);
});

test("Telegram alerts send server-side credentials to the documented endpoint", async (t) => {
  const previousToken = process.env.TELEGRAM_BOT_TOKEN;
  const previousChat = process.env.TELEGRAM_CHAT_ID;
  const previousFetch = globalThis.fetch;
  process.env.TELEGRAM_BOT_TOKEN = "secret-token";
  process.env.TELEGRAM_CHAT_ID = "chat-id";
  let url = "";
  let body = "";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    url = String(input);
    body = String(init?.body);
    return { ok: true } as Response;
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = previousToken;
    if (previousChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = previousChat;
  });
  assert.equal(await sendTelegramAlert("Launch completed"), true);
  assert.equal(url, "https://api.telegram.org/botsecret-token/sendMessage");
  assert.equal(JSON.parse(body).chat_id, "chat-id");
  assert.equal(JSON.parse(body).text, "Launch completed");
});
