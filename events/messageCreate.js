const fs = require("fs");
const path = require("path");

const KNOWLEDGE = fs.readFileSync(path.join(__dirname, "../knowledge/nusantarabatu.md"), "utf8");
const IP_REPLY = fs.readFileSync(path.join(__dirname, "../knowledge/ip_reply.txt"), "utf8").trim();

const SYSTEM_PROMPT = `Kamu adalah asisten resmi Nusantarabatu.id di Discord.

Aturan mutlak:
- Jawab HANYA menggunakan DATA SERVER di bawah.
- Dilarang menambah informasi, menebak, atau menjawab topik di luar DATA SERVER (termasuk pengetahuan umum, hiburan, politik, teknologi, atau hal pribadi).
- Jika pertanyaan tidak bisa dijawab dari DATA SERVER, balas persis: "Maaf, saya hanya bisa menjawab seputar Nusantarabatu."
- Jawab singkat, jelas, Bahasa Indonesia, maksimal 3 kalimat.
- Jangan mengulang pertanyaan user dan jangan menyebut nama model AI.

DATA SERVER:
${KNOWLEDGE}

PESAN KONEKSI RESMI:
${IP_REPLY}`;

const IP_PATTERN = /\b(ip|ipnya|ip\s*address|alamat\s*(server|ip)|connect|connection|port|host|join\s*server|main\s*di\s*mana|server\s*apa)\b/i;
const QUESTION_PATTERN = /[?]|^(apa|apakah|berapa|bagaimana|gimana|kapan|dimana|di\s*mana|siapa|bisa|ada|cara|tolong|minta|info|penjelasan)\b/i;
const TOPIC_PATTERN = /\b(nusantarabatu|survival|oneblock|bedrock|java|versi|version|tiket|ticket|verify|verifikasi|maintenance|update|announce|server|gamemode|role|rules|aturan|online|offline)\b/i;

const RATE_LIMIT_MS = 5000;
const cooldowns = new Map();

function isTicketChannel(channel) {
  return channel.name?.startsWith("ticket-") && /^\d+$/.test(channel.topic?.trim() || "");
}

function shouldTrigger(content) {
  return IP_PATTERN.test(content) || QUESTION_PATTERN.test(content) || TOPIC_PATTERN.test(content);
}

function isRateLimited(userId) {
  const now = Date.now();
  if (cooldowns.size > 500) {
    for (const [id, time] of cooldowns) {
      if (now - time >= RATE_LIMIT_MS) cooldowns.delete(id);
    }
  }
  const last = cooldowns.get(userId);
  if (last && now - last < RATE_LIMIT_MS) return true;
  cooldowns.set(userId, now);
  return false;
}

async function askGemini(content) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes("masukkan_")) return null;

  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: content }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 600 },
      }),
      signal: AbortSignal.timeout(15000),
    }
  );

  if (!response.ok) throw new Error(`Gemini HTTP ${response.status}`);
  const data = await response.json();
  return data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text)
    .filter(Boolean)
    .join("")
    .trim() || null;
}

module.exports = {
  name: "messageCreate",
  once: false,

  async execute(message) {
    if (message.author.bot || message.system) return;

    const publicChannelId = process.env.AI_PUBLIC_CHANNEL_ID;
    const configuredPublic = publicChannelId && !publicChannelId.includes("masukkan_id_");
    const inPublic = configuredPublic && message.channel.id === publicChannelId;
    const inTicket = isTicketChannel(message.channel);
    if (!inPublic && !inTicket) return;

    const content = message.content.trim();
    if (!content || !shouldTrigger(content)) return;
    if (isRateLimited(message.author.id)) return;

    let reply;
    if (IP_PATTERN.test(content)) {
      reply = IP_REPLY;
    } else {
      try {
        reply = await askGemini(content);
      } catch (error) {
        console.error("Gagal menghubungi Gemini:", error.message);
        return;
      }
    }

    if (!reply) return;
    if (reply.length > 2000) reply = `${reply.slice(0, 1997)}...`;

    try {
      await message.channel.send(reply);
    } catch (error) {
      console.error("Gagal mengirim balasan AI:", error.message);
    }
  },
};
