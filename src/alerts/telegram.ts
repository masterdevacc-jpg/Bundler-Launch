import "dotenv/config";

export function telegramStatus(): { configured: boolean; message: string } {
  const configured = Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim());
  return { configured, message: configured ? "Telegram launch and failure alerts are connected." : "Connect TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID for launch and failure alerts." };
}

export async function sendTelegramAlert(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return false;
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4_000), disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Telegram alert returned HTTP ${response.status}`);
  return true;
}
