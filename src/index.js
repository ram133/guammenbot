/**
 * GuammenBot — Free Telegram U-Report style bot for Guam/Pacific youth
 * Cloudflare Workers + D1. Zero runtime dependencies.
 *
 * Features: guided onboarding with village quick-picks, 12 rotating Guam polls with real
 * poll_answer tracking, daily Guam trivia, ChST daily streaks + Streak Freeze power-ups,
 * badges, weekly community challenge, Chamorro word of the day, segmented leaderboards,
 * UTM-style referral links with channel tracking, aggregate results, /settings, admin tools.
 *
 * Free-tier guardrails (keep future changes inside these):
 *   Cloudflare Workers free: 100,000 requests/day, 10 ms CPU per request.
 *   D1 free: 5,000,000 rows read/day, 100,000 rows written/day, 5 GB storage.
 *   Telegram: ~1 message/second per chat, ~30 messages/second global.
 * Hot paths use one user read, batched writes, and indexed lookups. No paid APIs.
 *
 * UX note: copy follows Self-Determination Theory — participation is always optional,
 * feedback is specific and progress-oriented, and community/village contribution comes first.
 */

import { UREPORT_COMMANDS, handleUreportCommand, handleUreportPendingText, handleUreportCallback, handleUreportApi } from "./ureport.js";

const DAILY_POINT_CAP = 15;
const POLL_COOLDOWN_MS = 4 * 3600 * 1000;
const REDEEM_MIN_POLLS = 5;
const REDEEM_MIN_POINTS = 5;
const FREEZE_COST = 2;
const MAX_FREEZES = 3;
const RANK_COOLDOWN_MS = 20000;
const DEFAULT_PUBLIC_URL = "https://guammenbot.3659745.workers.dev";
const MAX_REFERRALS_PER_DAY = 5;
const FAST_REFERRAL_SECONDS = 30;
const REFERRAL_MILESTONES = [
  { count: 3, badge: "referrals_3", points: 5, freezes: 0, label: "3 referrals" },
  { count: 5, badge: "referrals_5", points: 10, freezes: 1, label: "5 referrals" },
  { count: 10, badge: "referrals_10", points: 20, freezes: 1, label: "10 referrals" },
];

const POLLS = [
  { id: "cost_of_living", question: "Biggest cost-of-living pressure on Guam right now?", options: ["Housing / rent", "Groceries & food", "Utilities & power", "Transportation", "Other"] },
  { id: "jobs_youth", question: "What would help young people find better jobs on Guam?", options: ["More local training", "Remote work opportunities", "Entrepreneurship support", "Better wages", "Other"] },
  { id: "typhoon_prep", question: "How prepared do you feel for the next typhoon?", options: ["Very prepared", "Somewhat prepared", "Not very prepared", "Need more info", "Other"] },
  { id: "mental_health", question: "How easy is it to access mental health support for youth on Guam?", options: ["Easy", "Okay", "Difficult", "Very difficult", "Not sure"] },
  { id: "chamorro_language", question: "How important is preserving the Chamorro language to you?", options: ["Extremely important", "Important", "Somewhat", "Not a priority", "Other"] },
  { id: "weekend_hangouts", question: "Where do you and your friends like to hang out on weekends?", options: ["Beach", "Mall / Tumon", "Sports courts or fields", "Home / online", "Village events"] },
  { id: "transit_roads", question: "What would improve getting around the island for youth?", options: ["More reliable buses", "Safer walking & biking routes", "Better road conditions", "Rideshare options", "Other"] },
  { id: "education_careers", question: "What career path interests you most after high school?", options: ["UOG / GCC programs", "Trades & apprenticeships", "Military", "Starting a business", "Off-island college"] },
  { id: "reef_environment", question: "Which island environment issue matters most to you?", options: ["Coral reef health", "Trash & recycling", "Coastal erosion", "Invasive species", "Clean water"] },
  { id: "digital_skills", question: "Which digital skill would you most like to learn?", options: ["Coding", "Graphic design / video", "Social media for business", "Remote work tools", "Cybersecurity basics"] },
  { id: "sports_community", question: "Which community activity would you join if it were easier to find?", options: ["Basketball / volleyball", "Paddling or ocean sports", "Music & dance", "Volunteering", "Cultural workshops"] },
  { id: "power_reliability", question: "How often do power outages affect your week?", options: ["Rarely", "A few times a month", "Weekly", "Several times a week", "Not sure"] },
];

const TRIVIA = [
  { q: "What is the capital of Guam?", a: ["Hagåtña", "Dededo", "Tumon", "Yigo"], correct: 0, fact: "Hagåtña has been Guam's capital for centuries and sits on the island's western coast." },
  { q: "Guam is an unincorporated territory of which country?", a: ["United States", "Japan", "Spain", "Philippines"], correct: 0, fact: "Guam is the largest and southernmost of the Mariana Islands." },
  { q: "What is the traditional Chamorro greeting?", a: ["Håfa Adai", "Aloha", "Talofa", "Bula"], correct: 0, fact: "Håfa Adai is a warm hello used across Guam and the Marianas." },
  { q: "What are the ancient Chamorro stone pillars called?", a: ["Latte stones", "Moai", "Menhirs", "Dolmens"], correct: 0, fact: "Latte stones have a tasa (capstone) set on a haligi (pillar) and supported village homes." },
  { q: "What is the highest peak on Guam?", a: ["Mount Lamlam", "Mount Tapochau", "Mount Alutom", "Mount Santa Rosa"], correct: 0, fact: "Mount Lamlam rises about 406 m (1,332 ft) in southern Guam." },
  { q: "Which ocean borders Guam?", a: ["Pacific Ocean", "Atlantic Ocean", "Indian Ocean", "Arctic Ocean"], correct: 0, fact: "Guam sits in the western Pacific, in the region known as Micronesia." },
  { q: "What is the Chamorro name for Guam?", a: ["Guåhan", "Saipan", "Luta", "Tinian"], correct: 0, fact: "Guåhan is often explained as meaning 'we have', reflecting the island's abundance." },
  { q: "Liberation Day on Guam is celebrated on which date?", a: ["July 21", "March 6", "December 8", "June 12"], correct: 0, fact: "July 21 marks the 1944 landing that began the liberation of Guam in World War II." },
  { q: "What time zone is Guam in?", a: ["Chamorro Standard Time (UTC+10)", "Hawaii Time", "Japan Time", "UTC"], correct: 0, fact: "Guam is 10 hours ahead of UTC, and 15 hours ahead of US Eastern Standard Time." },
  { q: "Which flightless bird is a symbol of Guam's conservation story?", a: ["Ko'ko' (Guam rail)", "Kiwi", "Penguin", "Ostrich"], correct: 0, fact: "The ko'ko' was nearly lost to the brown tree snake and has been bred for recovery." },
  { q: "What is the traditional Chamorro sailing canoe called?", a: ["Sakman", "Kayak", "Gondola", "Junk"], correct: 0, fact: "The sakman, a fast outrigger canoe, is part of a proud seafaring tradition." },
  { q: "Which is the largest village on Guam by population?", a: ["Dededo", "Hagåtña", "Umatac", "Merizo"], correct: 0, fact: "Dededo in northern Guam is the island's most populous village." },
  { q: "What does 'Inafa'maolek' describe?", a: ["Making things good for each other", "A type of fish", "A dance step", "A weather pattern"], correct: 0, fact: "Inafa'maolek is the Chamorro value of interdependence and restoring harmony." },
  { q: "Which university is Guam's public university?", a: ["University of Guam", "University of Hawaii", "University of the South Pacific", "Guam Tech"], correct: 0, fact: "The University of Guam in Mangilao serves students from across the region." },
  { q: "CHamoru and English are...", a: ["Official languages of Guam", "Only spoken by elders", "Not used on Guam", "The same language"], correct: 0, fact: "Both CHamoru and English are official languages of Guam." },
  { q: "What is a fiesta on Guam usually centered around?", a: ["A village patron saint", "A sports final", "A new mall", "A school exam"], correct: 0, fact: "Village fiestas bring families together with food, music, and faith traditions." },
  { q: "Two Lovers Point overlooks which bay?", a: ["Tumon Bay", "Apra Harbor", "Pago Bay", "Talofofo Bay"], correct: 0, fact: "Puntan Dos Amantes is tied to a famous Chamorro legend of two lovers." },
  { q: "Which invasive species caused major bird losses on Guam?", a: ["Brown tree snake", "Cane toad", "Mongoose", "Feral goat"], correct: 0, fact: "The brown tree snake arrived after World War II and devastated native forest birds." },
];

const CHAMORRO = [
  { word: "Håfa Adai", say: "HAH-fah ah-DYE", meaning: "Hello / greetings" },
  { word: "Si Yu'os Ma'åse'", say: "see YOO-os mah-AH-see", meaning: "Thank you" },
  { word: "Inafa'maolek", say: "ee-nah-fah-mah-OH-lek", meaning: "Making things good for one another; interdependence" },
  { word: "Biba", say: "BEE-bah", meaning: "Hooray! / Long live!" },
  { word: "Che'lu", say: "CHEH-loo", meaning: "Sibling, or a close friend" },
  { word: "Tåno'", say: "TAH-noh", meaning: "Land / earth" },
  { word: "På'go", say: "PAH-goh", meaning: "Now / today" },
  { word: "Mångge", say: "MAHNG-geh", meaning: "Where?" },
  { word: "Guåhan", say: "GWAH-han", meaning: "Guam" },
  { word: "Adios", say: "ah-DEE-ohs", meaning: "Goodbye" },
  { word: "Håfa tatatmanu hao?", say: "HAH-fah tah-taht-MAH-noo how", meaning: "How are you?" },
  { word: "Maolek ha'", say: "mah-OH-lek hah", meaning: "I'm fine / it's good" },
  { word: "Buenas", say: "BWEH-nahs", meaning: "Good day" },
  { word: "Put fabot", say: "poot fah-BOHT", meaning: "Please" },
  { word: "Despensa", say: "des-PEN-sah", meaning: "Excuse me / sorry" },
  { word: "Gof måolek", say: "gohf MAH-oh-lek", meaning: "Very good" },
  { word: "Famagu'on", say: "fah-mah-GOO-on", meaning: "Children" },
  { word: "Taotao tåno'", say: "TAOW-taow TAH-noh", meaning: "People of the land" },
];

const VILLAGES = ["Dededo", "Tamuning / Tumon", "Yigo", "Mangilao", "Barrigada", "Hagåtña", "Saipan"];

const BADGES = {
  first_poll: "🗳️ First Poll",
  polls_5: "🏅 5 Polls",
  trivia_starter: "🧠 Trivia Starter",
  streak_7: "🔥 7-Day Streak",
  streak_30: "🌟 30-Day Streak",
  first_referral: "🤝 First Referral",
  referrals_3: "🌱 Island Connector (3 Referrals)",
  referrals_5: "🌊 Community Builder (5 Referrals)",
  referrals_10: "🌺 Guam Ambassador (10 Referrals)",
};

const STREAK_MILESTONES = { 3: 2, 7: 4, 14: 6, 30: 10 };

const CHANNELS = { tg: "Telegram", ig: "Instagram", wa: "WhatsApp", fb: "Facebook", tt: "TikTok" };

// Per-isolate caches (no D1 writes).
let cachedBotUsername = null;
const rankCooldown = new Map();
const chatLastSent = new Map();
let globalLastSent = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function publicBaseUrl(env) {
  return String(env.PUBLIC_URL || DEFAULT_PUBLIC_URL).replace(/\/+$/, "");
}

function shortUaHash(ua) {
  const s = String(ua || "").slice(0, 200);
  if (!s) return null;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

async function handleReferralRedirect(request, env, code, channel) {
  const cleanCode = code.toUpperCase();
  const cleanChannel = (channel || "link").toLowerCase();
  try {
    const owner = await env.DB.prepare("SELECT user_id FROM users WHERE referral_code = ?").bind(cleanCode).first();
    if (owner) {
      await env.DB.prepare(
        "INSERT INTO referral_clicks (referral_code, referrer_id, channel, ua_hash, clicked_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(cleanCode, owner.user_id, cleanChannel, shortUaHash(request.headers.get("user-agent")), nowIso()).run();
    }
  } catch (e) {
    console.error("referral click log error:", e);
  }
  let username = env.BOT_USERNAME || cachedBotUsername;
  if (!username) {
    try { username = await getBotUsername(env); } catch { username = "guammenbot"; }
  }
  const target = `https://t.me/${username}?start=ref_${cleanCode}_${cleanChannel}`;
  return new Response(null, {
    status: 302,
    headers: { Location: target, "Cache-Control": "no-store" },
  });
}

export default {
  async fetch(request, env) {
    // uReport hub JSON API (/api/feed, /api/status, /api/signup, /api/report, /api/vote).
    // Handled before the Telegram webhook secret check; the webhook path itself is unchanged.
    {
      const apiUrl = new URL(request.url);
      if (apiUrl.pathname === "/api" || apiUrl.pathname.startsWith("/api/")) return handleUreportApi(request, env, apiUrl);
    }
    if (request.method === "GET") {
      const url = new URL(request.url);
      const refMatch = url.pathname.match(/^\/r\/([A-Za-z0-9]{3,40})(?:\/([A-Za-z0-9_-]{1,12}))?\/?$/);
      if (refMatch) return handleReferralRedirect(request, env, refMatch[1], refMatch[2] || "link");
      return new Response("GuammenBot running.", { status: 200 });
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) return new Response("Unauthorized", { status: 401 });
    try {
      const update = await request.json();
      await handleUpdate(update, env);
      return new Response("OK");
    } catch (e) {
      console.error(e);
      // Always acknowledge so Telegram does not retry and duplicate work.
      return new Response("OK");
    }
  },
};

// ---------- Telegram helpers ----------

async function tg(env, method, body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    let data;
    try { data = await res.json(); } catch { data = { ok: false }; }
    const retryAfter = data && data.parameters ? data.parameters.retry_after : undefined;
    if (attempt === 0 && (res.status === 429 || data.error_code === 429) && retryAfter != null) {
      await sleep(Math.min(Number(retryAfter) || 0, 5) * 1000);
      continue;
    }
    if (!data.ok) console.error("TG error", method, data.description || data.error_code);
    return data;
  }
  return { ok: false };
}

// Lightweight send spacing: ~1 msg/sec per chat, ~35 ms between sends globally.
async function paceSend(chatId) {
  const now = Date.now();
  let wait = globalLastSent + 35 - now;
  const key = chatId == null ? null : String(chatId);
  if (key) wait = Math.max(wait, (chatLastSent.get(key) || 0) + 1000 - now);
  if (wait > 0) await sleep(Math.min(wait, 2000));
  const t = Date.now();
  globalLastSent = t;
  if (key) {
    chatLastSent.set(key, t);
    if (chatLastSent.size > 5000) chatLastSent.clear();
  }
}

async function sendMessage(env, chatId, text, extra = {}) {
  await paceSend(chatId);
  return tg(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });
}

async function sendPoll(env, chatId, question, options) {
  await paceSend(chatId);
  return tg(env, "sendPoll", { chat_id: chatId, question, options, is_anonymous: false });
}

async function answerCallback(env, id, text = "") {
  return tg(env, "answerCallbackQuery", { callback_query_id: id, text });
}

async function getBotUsername(env) {
  if (env.BOT_USERNAME) return String(env.BOT_USERNAME).replace(/^@/, "");
  if (cachedBotUsername) return cachedBotUsername;
  const me = await tg(env, "getMe", {});
  if (me && me.ok && me.result && me.result.username) cachedBotUsername = me.result.username;
  return cachedBotUsername || "guammenbot";
}

// ---------- Time helpers (Chamorro Standard Time, UTC+10) ----------

function chstShifted(ms = Date.now()) {
  return new Date(ms + 10 * 3600 * 1000);
}
function chstDate(ms = Date.now()) {
  return chstShifted(ms).toISOString().slice(0, 10);
}
function chstDayStartUtcIso(dateStr = chstDate()) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - 10 * 3600 * 1000).toISOString();
}
function dayNumber(dateStr) {
  return Math.round(Date.parse(dateStr + "T00:00:00Z") / 86400000);
}
function chstDayOfYear() {
  const d = chstShifted();
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - start) / 86400000);
}
function isoWeekKey(dateStr = chstDate()) {
  const d = new Date(dateStr + "T00:00:00Z");
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86400000 + 1) / 7);
  return d.getUTCFullYear() + "-W" + String(week).padStart(2, "0");
}
function nowIso() {
  return new Date().toISOString();
}
// SQLite datetime('now') returns "YYYY-MM-DD HH:MM:SS" (UTC, no zone). Normalize before parsing.
function parseUtc(ts) {
  if (!ts) return NaN;
  let s = String(ts).trim();
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(s)) s = s.replace(" ", "T") + "Z";
  return new Date(s).getTime();
}

// ---------- Small formatting helpers ----------

function esc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function bar(value, target, width = 5) {
  const ratio = target > 0 ? Math.max(0, Math.min(1, value / target)) : 0;
  const filled = Math.round(ratio * width);
  return "▓".repeat(filled) + "░".repeat(width - filled);
}
function displayName(u) {
  return esc(u.first_name || u.username || "Island voice");
}
function btn(text, data) {
  return { text, callback_data: data };
}
function nextActionKeyboard(primary = "poll") {
  const poll = btn("🗳️ Answer a Poll", "menu:polls");
  const points = btn("📊 Check Points", "menu:points");
  return { inline_keyboard: [primary === "points" ? [points, poll] : [poll, points]] };
}
function quickMenu() {
  return { inline_keyboard: [
    [btn("🗳️ Answer a Poll", "menu:polls"), btn("🧠 Daily Trivia", "menu:trivia")],
    [btn("📊 Check Points", "menu:points"), btn("🤝 Invite Friends", "menu:refer")],
  ] };
}
function villageKeyboard(prefix) {
  const rows = [];
  for (let i = 0; i < VILLAGES.length; i += 2) {
    rows.push(VILLAGES.slice(i, i + 2).map((v, j) => btn(v, prefix + ":" + (i + j))));
  }
  rows.push([btn("Other / Type it", prefix + ":other")]);
  return { inline_keyboard: rows };
}
function badgeList(u) {
  const owned = parseBadges(u.badges);
  if (!owned.length) return "None yet — your first poll unlocks one whenever you're ready.";
  return owned.map((b) => BADGES[b] || esc(b)).join(" · ");
}
function parseBadges(s) {
  return String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
}

function pollProgressLine(polls) {
  const p = polls || 0;
  if (p >= REDEEM_MIN_POLLS) return `✅ ${p} polls answered — Digital Factory redemptions are unlocked.`;
  return `${bar(p, REDEEM_MIN_POLLS)} ${p}/${REDEEM_MIN_POLLS} polls to unlock Digital Factory redemptions`;
}
function pointsProgressLine(points) {
  const p = points || 0;
  const target = p < REDEEM_MIN_POINTS ? REDEEM_MIN_POINTS : (Math.floor(p / 5) + 1) * 5;
  const label = p < REDEEM_MIN_POINTS ? "the $5 minimum redemption" : `your next $${target} reward tier`;
  return `${bar(p % 5 === 0 && p >= 5 ? 5 : p % 5, 5)} ${target - p} more point${target - p === 1 ? "" : "s"} to ${label}`;
}
function nextStreakMilestone(streak) {
  const s = streak || 0;
  for (const m of [3, 7, 14, 30]) if (s < m) return m;
  return (Math.floor(s / 30) + 1) * 30;
}
function streakMilestoneLine(streak) {
  const s = streak || 0;
  const next = nextStreakMilestone(s);
  const bonus = STREAK_MILESTONES[next] || 10;
  return `Next streak milestone: ${next} days (+${bonus} pts), ${next - s} day${next - s === 1 ? "" : "s"} away`;
}
function nextBadgeLine(u) {
  const owned = parseBadges(u.badges);
  const polls = u.polls_completed || 0;
  if (!owned.includes("first_poll")) return "Next badge: 🗳️ First Poll — answer any poll";
  if (!owned.includes("trivia_starter")) return "Next badge: 🧠 Trivia Starter — play today's trivia";
  if (!owned.includes("polls_5")) return `Next badge: 🏅 5 Polls — ${Math.max(0, 5 - polls)} more poll${5 - polls === 1 ? "" : "s"}`;
  if (!owned.includes("streak_7")) return `Next badge: 🔥 7-Day Streak — ${Math.max(0, 7 - (u.current_streak || 0))} day(s) to go`;
  if (!owned.includes("first_referral")) return "Next badge: 🤝 First Referral — when a friend you invite answers 3 polls";
  if (!owned.includes("streak_30")) return `Next badge: 🌟 30-Day Streak — ${Math.max(0, 30 - (u.current_streak || 0))} day(s) to go`;
  return "You've earned every badge. Biba! 🎉";
}
function chamorroTip(offset = 0) {
  const c = CHAMORRO[(chstDayOfYear() + offset) % CHAMORRO.length];
  return `🌺 <i>Chamorro tip:</i> <b>${esc(c.word)}</b> (${esc(c.say)}) — ${esc(c.meaning)}`;
}
function streakReminder(u) {
  const streak = u.current_streak || 0;
  if (streak < 2 || u.last_streak_date === chstDate()) return "";
  const freezes = u.streak_freezes || 0;
  let line = `\n\n💛 Want to keep your ${streak}-day streak going? You can answer a quick poll or play trivia anytime today.`;
  if (freezes === 0) line += " If a day slips by, a Streak Freeze (2 pts) is an optional way to protect it.";
  return line;
}
function freezeButtonRow(u) {
  const freezes = u.streak_freezes || 0;
  const prominent = freezes === 0 || ((u.current_streak || 0) >= 2 && u.last_streak_date !== chstDate());
  const label = freezes >= MAX_FREEZES ? "🧊 Streak Freezes full (3/3)" : `🧊 ${prominent ? "Protect your streak: " : ""}Get a Streak Freeze (−${FREEZE_COST} pts)`;
  return [btn(label, freezes >= MAX_FREEZES ? "noop" : "buy_freeze")];
}
function progressBlock(u) {
  return [pollProgressLine(u.polls_completed), pointsProgressLine(u.points), streakMilestoneLine(u.current_streak), nextBadgeLine(u)].join("\n");
}

// ---------- D1 helpers ----------

async function getUser(env, userId) {
  return env.DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(userId).first();
}

async function updateUser(env, userId, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return null;
  const sql = `UPDATE users SET ${keys.map((k) => k + " = ?").join(", ")} WHERE user_id = ?`;
  return env.DB.prepare(sql).bind(...keys.map((k) => fields[k]), userId).run();
}

function parseReferralPayload(payload) {
  if (!payload) return null;
  const p = String(payload).trim();
  let m = p.match(/^ref_([A-Za-z0-9]{3,40})(?:_([A-Za-z0-9_-]{1,12}))?$/i);
  if (m) return { code: m[1].toUpperCase(), source: m[2] ? m[2].toLowerCase() : "link" };
  m = p.match(/^([A-Za-z0-9]{3,40})$/);
  if (m) return { code: m[1].toUpperCase(), source: "legacy" };
  return null;
}

async function ensureUser(env, from, payload) {
  const existing = await getUser(env, from.id);
  if (existing) return { user: existing, created: false };
  const code = "GUAM" + String(from.id).slice(-6) + Math.random().toString(36).slice(2, 5).toUpperCase();
  let referredBy = null;
  let source = null;
  const ref = parseReferralPayload(payload);
  if (ref) {
    const owner = await env.DB.prepare("SELECT user_id FROM users WHERE referral_code = ?").bind(ref.code).first();
    if (owner && owner.user_id !== from.id) {
      referredBy = owner.user_id;
      source = ref.source;
    }
  }
  await env.DB.prepare(
    `INSERT OR IGNORE INTO users (user_id, username, first_name, join_date, last_activity, referral_code, referred_by, referral_source, streak_freezes, current_step, badges)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'onboarding_age', '')`
  ).bind(from.id, from.username || null, from.first_name || null, nowIso(), nowIso(), code, referredBy, source).run();
  return { user: await getUser(env, from.id), created: true };
}

// Points with the daily free-tier cap. Returns points actually added.
function cappedPoints(u, amount) {
  if (!u || u.frozen || amount <= 0) return 0;
  const today = chstDate();
  const daily = u.daily_points_date === today ? (u.daily_points || 0) : 0;
  return Math.max(0, Math.min(amount, DAILY_POINT_CAP - daily));
}

async function addPoints(env, userId, amount, options = {}) {
  const u = await getUser(env, userId);
  if (!u || u.frozen || amount <= 0) return 0;
  if (options.bypassDailyCap) {
    await env.DB.prepare("UPDATE users SET points = points + ?, last_activity = ? WHERE user_id = ?")
      .bind(amount, nowIso(), userId).run();
    return amount;
  }
  const allowed = cappedPoints(u, amount);
  if (allowed <= 0) return 0;
  const today = chstDate();
  const daily = u.daily_points_date === today ? (u.daily_points || 0) : 0;
  await env.DB.prepare("UPDATE users SET points = points + ?, daily_points = ?, daily_points_date = ?, last_activity = ? WHERE user_id = ?")
    .bind(allowed, daily + allowed, today, nowIso(), userId).run();
  return allowed;
}

// Compute streak transition in memory (ChST days). Returns fields + info; caller writes once.
function computeStreak(u) {
  const today = chstDate();
  const last = u.last_streak_date;
  let streak = u.current_streak || 0;
  let freezes = u.streak_freezes || 0;
  const info = { changed: false, usedFreeze: false, milestoneBonus: 0, streak };
  if (last === today) return { fields: {}, info };
  const gap = last ? dayNumber(today) - dayNumber(last) : null;
  if (gap === 1) {
    streak += 1;
  } else if (gap === 2 && freezes > 0) {
    freezes -= 1;
    streak += 1;
    info.usedFreeze = true;
  } else {
    streak = 1;
  }
  const longest = Math.max(u.longest_streak || 0, streak);
  info.changed = true;
  info.streak = streak;
  info.milestoneBonus = STREAK_MILESTONES[streak] || (streak > 30 && streak % 30 === 0 ? 10 : 0);
  return { fields: { current_streak: streak, longest_streak: longest, last_streak_date: today, streak_freezes: freezes }, info };
}

function weeklyState(u) {
  const week = isoWeekKey();
  if (u.weekly_challenge_week === week) {
    return { week, count: u.weekly_polls_count || 0, claimed: u.weekly_challenge_claimed || 0, reset: false };
  }
  return { week, count: 0, claimed: 0, reset: true };
}

function awardBadges(u, owned, checks) {
  const fresh = [];
  for (const [slug, ok] of checks) {
    if (ok && !owned.includes(slug)) {
      owned.push(slug);
      fresh.push(slug);
    }
  }
  return fresh;
}
function badgeCelebration(fresh) {
  if (!fresh.length) return "";
  return "\n\n🎉 New badge" + (fresh.length > 1 ? "s" : "") + ": " + fresh.map((b) => BADGES[b] || b).join(", ") + "!";
}

// ---------- Update routing ----------

async function handleUpdate(update, env) {
  if (update.poll_answer) return handlePollAnswer(update.poll_answer, env);
  if (update.callback_query) return handleCallback(update.callback_query, env);
  const msg = update.message;
  if (!msg || !msg.from || msg.from.is_bot) return;
  const from = msg.from;
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();
  const startMatch = text.match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/i);

  if (startMatch) {
    const { user } = await ensureUser(env, from, startMatch[1] || null);
    if (!user) return;
    if (user.onboarding_complete) return sendReturningWelcome(env, chatId, user);
    return startOnboarding(env, chatId, user, from);
  }

  const existing = await getUser(env, from.id);
  const earlyCmd = text.startsWith("/") ? text.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, "") : "";
  if (!existing) {
    const { user } = await ensureUser(env, from, null);
    // uReport commands advertised by the public hub work even before Guammen setup.
    if (user && UREPORT_COMMANDS.has(earlyCmd) && await handleUreportCommand(env, chatId, from, text, earlyCmd)) return;
    return startOnboarding(env, chatId, user, from);
  }

  if (text.startsWith("/")) return handleCommand(env, chatId, from, text, existing);

  if (await handleUreportPendingText(env, chatId, from, text)) return;

  if (!existing.onboarding_complete) return handleOnboardingReply(env, chatId, from, text, existing);
  if (existing.current_step === "settings_village") {
    const village = text.slice(0, 80);
    await updateUser(env, from.id, { village, current_step: "done", last_activity: nowIso() });
    return sendMessage(env, chatId, `✅ Village updated to <b>${esc(village)}</b>. Si Yu'os Ma'åse'!`, { reply_markup: nextActionKeyboard() });
  }
  return sendMessage(env, chatId, "Whenever you're ready, pick an option below or send /help.", { reply_markup: quickMenu() });
}

// ---------- Onboarding ----------

async function startOnboarding(env, chatId, u, from) {
  const name = esc(from.first_name || "friend");
  const invited = u.referred_by ? "\nA friend invited you — welcome to the island crew! 🌺" : "";
  await sendMessage(env, chatId,
    `Håfa Adai ${name}! 👋${invited}\n\nWelcome to <b>GuammenBot</b>, where Guam &amp; Pacific youth share their voice.\nAnswer quick polls, play daily trivia, and earn points toward Digital Factory credit.\n\nSetup is 4 short steps:\n<b>1/4</b> Age range → <b>2/4</b> Village → <b>3/4</b> Gender (optional) → <b>4/4</b> Language\n\nFinishing earns <b>+5 points</b>.`);
  return askStep(env, chatId, u.current_step || "onboarding_age");
}

async function askStep(env, chatId, step) {
  if (step === "onboarding_village") {
    return sendMessage(env, chatId, "<b>2/4</b> — Which village or island are you from? Tap one, or type it.", { reply_markup: villageKeyboard("village") });
  }
  if (step === "onboarding_gender") {
    return sendMessage(env, chatId, "<b>3/4</b> — Gender (optional)", { reply_markup: { inline_keyboard: [
      [btn("Male", "gender:male"), btn("Female", "gender:female")],
      [btn("Prefer not to say", "gender:prefer_not")],
    ] } });
  }
  if (step === "onboarding_lang") return askLanguage(env, chatId, "onboard");
  await updateUserStep(env, chatId, "onboarding_age");
  return sendMessage(env, chatId, "<b>1/4</b> — Age range?", { reply_markup: { inline_keyboard: [
    [btn("Under 18", "age:under18"), btn("18–24", "age:18-24")],
    [btn("25–34", "age:25-34"), btn("35+", "age:35+")],
    [btn("Prefer not to say", "age:prefer_not")],
  ] } });
}
async function updateUserStep(env, userId, step) {
  return env.DB.prepare("UPDATE users SET current_step = ? WHERE user_id = ?").bind(step, userId).run();
}
async function askLanguage(env, chatId, mode) {
  const prefix = mode === "settings" ? "setlang" : "lang";
  return sendMessage(env, chatId, mode === "settings" ? "Choose your language:" : "<b>4/4</b> — Preferred language?", { reply_markup: { inline_keyboard: [
    [btn("English", prefix + ":en"), btn("Chamorro", prefix + ":ch"), btn("Both", prefix + ":both")],
  ] } });
}

async function handleOnboardingReply(env, chatId, from, text, u) {
  if (u.current_step === "onboarding_village") {
    if (!text) return askStep(env, chatId, "onboarding_village");
    await updateUser(env, from.id, { village: text.slice(0, 80), current_step: "onboarding_gender" });
    await sendMessage(env, chatId, `Nice, <b>${esc(text.slice(0, 80))}</b> is on the map! 🌺 Step 2 done.`);
    return askStep(env, chatId, "onboarding_gender");
  }
  return askStep(env, chatId, u.current_step || "onboarding_age");
}

async function sendReturningWelcome(env, chatId, u) {
  const village = u.village ? ` from <b>${esc(u.village)}</b>` : "";
  const text = `Håfa Adai ${esc(u.first_name || "friend")}${village}! 👋\n\n` +
    `Points: <b>${u.points || 0}</b> · Streak: <b>${u.current_streak || 0}</b> day${(u.current_streak || 0) === 1 ? "" : "s"} · Freezes: <b>${u.streak_freezes || 0}</b>/${MAX_FREEZES}\n` +
    pollProgressLine(u.polls_completed) +
    streakReminder(u) +
    "\n\nWhat would you like to do?";
  const kb = quickMenu();
  if ((u.streak_freezes || 0) === 0 && (u.current_streak || 0) >= 2 && u.last_streak_date !== chstDate()) kb.inline_keyboard.push(freezeButtonRow(u));
  return sendMessage(env, chatId, text, { reply_markup: kb });
}

async function completeOnboarding(env, chatId, userId, lang) {
  const res = await env.DB.prepare(
    "UPDATE users SET language = ?, onboarding_complete = 1, current_step = 'done', last_activity = ? WHERE user_id = ? AND onboarding_complete = 0"
  ).bind(lang, nowIso(), userId).run();
  const firstTime = res && res.meta && res.meta.changes === 1;
  let awarded = 0;
  if (firstTime) awarded = await addPoints(env, userId, 5);
  const u = await getUser(env, userId);
  if (!firstTime) return sendReturningWelcome(env, chatId, u);
  const village = u.village ? ` Welcome aboard, <b>${esc(u.village)}</b>! 🌺` : " Welcome aboard! 🌺";
  const text = `✅ <b>All set!</b>${village}\n` +
    (awarded > 0 ? `You earned <b>+${awarded} points</b> for finishing setup.\n\n` : "\n") +
    `<b>Your next small step:</b> answer your first poll — it takes a few seconds.\n` +
    pollProgressLine(u.polls_completed) + "\n" +
    pointsProgressLine(u.points) + "\n" +
    streakMilestoneLine(u.current_streak) + "\n\n" +
    chamorroTip() +
    "\n\nEverything here is optional — join in whenever you're ready.";
  return sendMessage(env, chatId, text, { reply_markup: { inline_keyboard: [
    [btn("🗳️ Answer my first poll", "menu:polls")],
    [btn("🧠 Daily Trivia", "menu:trivia"), btn("📊 Check Points", "menu:points")],
  ] } });
}

// ---------- Callbacks ----------

async function handleCallback(cb, env) {
  const data = cb.data || "";
  const chatId = cb.message && cb.message.chat ? cb.message.chat.id : cb.from.id;
  const userId = cb.from.id;
  if (data === "noop") return answerCallback(env, cb.id, "");
  // uReport votes (ur:up:<id> / ur:down:<id>) and quiz answers (uq:<quiz>:<choice>).
  if (data.startsWith("ur:") || data.startsWith("uq:")) return handleUreportCallback(cb, env);
  await answerCallback(env, cb.id);
  let u = await getUser(env, userId);
  if (!u) {
    const created = await ensureUser(env, cb.from, null);
    u = created.user;
  }

  if (data.startsWith("age:")) {
    await updateUser(env, userId, { age_range: data.slice(4, 30), current_step: "onboarding_village" });
    return askStep(env, chatId, "onboarding_village");
  }
  if (data.startsWith("village:") || data.startsWith("setv:")) {
    const settings = data.startsWith("setv:");
    const key = data.split(":")[1];
    if (key === "other") {
      await updateUser(env, userId, { current_step: settings ? "settings_village" : "onboarding_village" });
      return sendMessage(env, chatId, "Type your village or island name:");
    }
    const village = VILLAGES[parseInt(key, 10)];
    if (!village) return;
    if (settings) {
      await updateUser(env, userId, { village, current_step: "done" });
      return sendMessage(env, chatId, `✅ Village updated to <b>${esc(village)}</b>.`, { reply_markup: nextActionKeyboard() });
    }
    await updateUser(env, userId, { village, current_step: "onboarding_gender" });
    if (u.onboarding_complete) return sendMessage(env, chatId, `Village saved: <b>${esc(village)}</b>.`);
    return askStep(env, chatId, "onboarding_gender");
  }
  if (data.startsWith("gender:")) {
    await updateUser(env, userId, { gender: data.slice(7, 30), current_step: "onboarding_lang" });
    return askStep(env, chatId, "onboarding_lang");
  }
  if (data.startsWith("lang:")) return completeOnboarding(env, chatId, userId, data.slice(5, 12));
  if (data.startsWith("setlang:")) {
    const lang = data.slice(8, 12);
    await updateUser(env, userId, { language: lang });
    return sendMessage(env, chatId, `✅ Language updated to <b>${langLabel(lang)}</b>.`, { reply_markup: nextActionKeyboard() });
  }
  if (data === "settings:village") return sendMessage(env, chatId, "Choose your village or island, or type it:", { reply_markup: villageKeyboard("setv") });
  if (data === "settings:lang") return askLanguage(env, chatId, "settings");

  if (!u.onboarding_complete && data.startsWith("menu:")) {
    return sendMessage(env, chatId, "Finish the quick setup first — send /start to pick up where you left off.");
  }
  if (data === "menu:polls") return sendRotatingPoll(env, chatId, u);
  if (data === "menu:trivia") return startTrivia(env, chatId, u);
  if (data === "menu:points") return showPoints(env, chatId, u);
  if (data === "menu:refer") return showRefer(env, chatId, u);
  if (data === "menu:referstats") return showReferStats(env, chatId, u);
  if (data === "menu:streak") return showStreak(env, chatId, u);
  if (data.startsWith("trivia:")) return answerTrivia(env, chatId, userId, u, data);
  if (data === "buy_freeze") return buyFreeze(env, chatId, userId);
  if (data.startsWith("rank:")) return showRank(env, chatId, userId, u, data.slice(5), true);
  if (data.startsWith("results:")) return showResults(env, chatId, data.slice(8));
}

function langLabel(code) {
  return code === "ch" ? "Chamorro" : code === "both" ? "Both" : "English";
}

// ---------- Polls ----------

async function sendRotatingPoll(env, chatId, u) {
  if (!u.onboarding_complete) return sendMessage(env, chatId, "Finish the quick setup first — send /start.");
  if (u.frozen) return sendMessage(env, chatId, "This account is paused right now. Reach out to an admin if you think that's a mistake.");
  const last = parseUtc(u.last_poll_time);
  if (!Number.isNaN(last) && Date.now() - last < POLL_COOLDOWN_MS) {
    const mins = Math.ceil((POLL_COOLDOWN_MS - (Date.now() - last)) / 60000);
    const wait = mins >= 60 ? Math.ceil(mins / 60) + " hour" + (Math.ceil(mins / 60) === 1 ? "" : "s") : mins + " min";
    return sendMessage(env, chatId,
      `🌺 Polls are paced about 4 hours apart — a fair, light rhythm that keeps the free bot running for everyone. Your next poll opens in about ${wait}.\n\nDaily trivia or today's Chamorro word are here whenever you'd like.`,
      { reply_markup: { inline_keyboard: [[btn("🧠 Daily Trivia", "menu:trivia"), btn("📊 Check Points", "menu:points")]] } });
  }
  const poll = POLLS[(u.polls_completed || 0) % POLLS.length];
  const sent = await sendPoll(env, chatId, poll.question, poll.options);
  if (!sent || !sent.ok || !sent.result || !sent.result.poll) {
    return sendMessage(env, chatId, "Couldn't open a poll just now. You can try again in a moment.");
  }
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO active_polls (telegram_poll_id, user_id, poll_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(String(sent.result.poll.id), u.user_id, poll.id, nowIso()),
    env.DB.prepare("UPDATE users SET last_poll_time = ? WHERE user_id = ?").bind(nowIso(), u.user_id),
  ]);
  const social = await socialProofLine(env, poll.id, u.village);
  return sendMessage(env, chatId,
    `Tap your answer above whenever you're ready. Your voice helps the island see what young people think.` +
    (social ? "\n" + social : "") + "\n" + pollProgressLine(u.polls_completed));
}

async function socialProofLine(env, pollId, village) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN u.village = ? THEN 1 ELSE 0 END) AS village_count
     FROM poll_answers pa LEFT JOIN users u ON u.user_id = pa.user_id WHERE pa.poll_id = ?`
  ).bind(village || "", pollId).first();
  const total = row ? Number(row.total) || 0 : 0;
  if (total <= 0) return "";
  const vc = row ? Number(row.village_count) || 0 : 0;
  let line = `🌺 ${total} voice${total === 1 ? "" : "s"} across Guam weighed in`;
  if (village && vc > 0) line += ` (${vc} from ${esc(village)})`;
  return line + ".";
}

async function handlePollAnswer(pa, env) {
  if (!pa || !pa.user || !Array.isArray(pa.option_ids) || pa.option_ids.length === 0) return;
  const active = await env.DB.prepare("SELECT user_id, poll_id FROM active_polls WHERE telegram_poll_id = ?").bind(String(pa.poll_id)).first();
  if (!active || active.user_id !== pa.user.id) return;
  const u = await getUser(env, pa.user.id);
  if (!u) return;
  const chatId = pa.user.id;
  const dup = await env.DB.prepare("SELECT id FROM poll_answers WHERE user_id = ? AND poll_id = ? LIMIT 1").bind(u.user_id, active.poll_id).first();
  if (dup) return sendMessage(env, chatId, "Your answer for this poll is already counted. Si Yu'os Ma'åse'!", { reply_markup: nextActionKeyboard("points") });

  const poll = POLLS.find((p) => p.id === active.poll_id);
  const answer = poll && poll.options[pa.option_ids[0]] != null ? poll.options[pa.option_ids[0]] : String(pa.option_ids[0]);

  const today = chstDate();
  const week = weeklyState(u);
  const polls = (u.polls_completed || 0) + 1;
  const weeklyCount = week.count + 1;

  const streak = computeStreak(u);
  let points = cappedPoints(u, 1);
  const dailyBefore = u.daily_points_date === today ? (u.daily_points || 0) : 0;
  let milestone = 0;
  if (streak.info.milestoneBonus > 0) {
    const room = Math.max(0, DAILY_POINT_CAP - dailyBefore - points);
    milestone = Math.min(streak.info.milestoneBonus, room);
  }
  const owned = parseBadges(u.badges);
  const streakNow = streak.info.changed ? streak.info.streak : (u.current_streak || 0);
  const longestNow = Math.max(u.longest_streak || 0, streakNow);
  const fresh = awardBadges(u, owned, [
    ["first_poll", polls >= 1],
    ["polls_5", polls >= 5],
    ["streak_7", longestNow >= 7],
    ["streak_30", longestNow >= 30],
  ]);

  const fields = {
    points: (u.points || 0) + points + milestone,
    daily_points: dailyBefore + points + milestone,
    daily_points_date: today,
    polls_completed: polls,
    trust_score: Math.min(100, (u.trust_score || 0) + 1),
    weekly_polls_count: weeklyCount,
    weekly_challenge_week: week.week,
    weekly_challenge_claimed: week.claimed,
    badges: owned.join(","),
    last_activity: nowIso(),
    ...streak.fields,
  };
  if (u.frozen) {
    fields.points = u.points || 0;
    fields.daily_points = u.daily_points || 0;
    points = 0;
    milestone = 0;
  }
  await env.DB.batch([
    env.DB.prepare("INSERT INTO poll_answers (user_id, poll_id, answer, answered_at) VALUES (?, ?, ?, ?)").bind(u.user_id, active.poll_id, answer, nowIso()),
    env.DB.prepare(`UPDATE users SET ${Object.keys(fields).map((k) => k + " = ?").join(", ")} WHERE user_id = ?`).bind(...Object.values(fields), u.user_id),
  ]);

  const after = { ...u, ...fields };
  const notes = [];
  const referralNote = await maybeRewardReferral(env, after);
  if (referralNote) notes.push(referralNote);
  const challengeNote = await maybeAwardChallenge(env, after);
  if (challengeNote) notes.push(challengeNote);
  const freshUser = (referralNote || challengeNote) ? await getUser(env, u.user_id) : after;

  const social = await socialProofLine(env, active.poll_id, u.village);
  let text = `✅ <b>Counted!</b> You chose: ${esc(answer)}\n`;
  text += points > 0 ? `+${points} point${points === 1 ? "" : "s"}` : (u.frozen ? "Points are paused for this account." : "Today's 15-point friendly limit is reached — your answer still counts for the island.");
  if (milestone > 0) text += ` · 🔥 ${streakNow}-day streak bonus +${milestone}`;
  text += "\n\n";
  if (polls === 1) text += "<b>Your first poll is in!</b> ";
  text += `<b>Next small step:</b> ${polls < REDEEM_MIN_POLLS ? `${REDEEM_MIN_POLLS - polls} more poll${REDEEM_MIN_POLLS - polls === 1 ? "" : "s"} unlocks redemptions` : "check your points or try today's trivia"}\n`;
  text += progressBlock(freshUser);
  if (streak.info.usedFreeze) text += `\n\n🧊 A Streak Freeze covered the day you missed, so your ${streakNow}-day streak keeps going. ${fields.streak_freezes} left.`;
  else if (streak.info.changed) text += `\n\n🔥 Streak: <b>${streakNow}</b> day${streakNow === 1 ? "" : "s"}`;
  if (social) text += "\n" + social;
  text += badgeCelebration(fresh);
  for (const n of notes) text += "\n" + n;
  text += "\n\n" + chamorroTip(1);
  text += "\n🌺 Your points can become Digital Factory store credit whenever you choose to redeem.";
  if (polls === 1) text += "\nEnjoying it? Your invite link is in /refer whenever you'd like to share.";
  return sendMessage(env, chatId, text, { reply_markup: nextActionKeyboard(polls < REDEEM_MIN_POLLS ? "poll" : "points") });
}

async function logFraudFlag(env, userId, relatedUserId, flagType, details) {
  try {
    const dup = await env.DB.prepare(
      "SELECT id FROM fraud_flags WHERE user_id = ? AND COALESCE(related_user_id, 0) = ? AND flag_type = ? AND status = 'open' LIMIT 1"
    ).bind(userId, relatedUserId || 0, flagType).first();
    if (dup) return false;
    await env.DB.prepare(
      "INSERT INTO fraud_flags (user_id, related_user_id, flag_type, details, status, created_at) VALUES (?, ?, ?, ?, 'open', ?)"
    ).bind(userId, relatedUserId || null, flagType, String(details || "").slice(0, 300), nowIso()).run();
    await notifyAdmins(env, `⚠️ Fraud flag [<b>${esc(flagType)}</b>] user ${userId}: ${esc(details || "")}`);
    return true;
  } catch (e) {
    console.error("logFraudFlag error:", e);
    return false;
  }
}

async function maybeRewardReferral(env, u) {
  if (!u.referred_by || u.referral_rewarded || (u.polls_completed || 0) < 3) return "";
  const referrer = await getUser(env, u.referred_by);
  if (!referrer) return "";

  // Anti-fraud timing check: flag suspiciously fast 3-poll completion for admin review.
  const joinedMs = parseUtc(u.join_date);
  if (joinedMs) {
    const elapsedSec = Math.floor((Date.now() - joinedMs) / 1000);
    if (elapsedSec >= 0 && elapsedSec < FAST_REFERRAL_SECONDS) {
      await logFraudFlag(
        env,
        referrer.user_id,
        u.user_id,
        "fast_referral_completion",
        `Referred user ${u.user_id} completed 3 polls in ${elapsedSec}s after joining`
      );
    }
  }

  // If both accounts are frozen, neither can receive points; leave unclaimed.
  if (referrer.frozen && u.frozen) return "";

  // Anti-fraud daily velocity cap for active referrers (ChST day).
  if (!referrer.frozen) {
    const dayStart = chstDayStartUtcIso();
    const todayRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM referral_events WHERE referrer_id = ? AND type LIKE 'polls_3:%' AND created_at >= ?"
    ).bind(referrer.user_id, dayStart).first();
    const todayCount = todayRow ? Number(todayRow.n) || 0 : 0;
    if (todayCount >= MAX_REFERRALS_PER_DAY) {
      await logFraudFlag(
        env,
        referrer.user_id,
        u.user_id,
        "velocity_cap",
        `Exceeded ${MAX_REFERRALS_PER_DAY} rewarded referrals on ChST ${chstDate()} (referred user ${u.user_id} deferred)`
      );
      return "";
    }
  }

  // Atomically claim this referral only after eligibility checks pass.
  const claim = await env.DB.prepare(
    "UPDATE users SET referral_rewarded = 1 WHERE user_id = ? AND COALESCE(referral_rewarded, 0) = 0 AND referred_by IS NOT NULL AND polls_completed >= 3"
  ).bind(u.user_id).run();
  if (!claim || !claim.meta || claim.meta.changes !== 1) return "";

  // Award referred user welcome bonus (+2), bypassing daily poll/trivia cap (still respects frozen).
  const got = await addPoints(env, u.user_id, 2, { bypassDailyCap: true });
  u.referral_rewarded = 1;

  // If referrer is frozen, skip referrer bonus, 0-point event row, and +0 message.
  if (referrer.frozen) {
    return got > 0 ? `🤝 Referral welcome bonus: <b>+${got} points</b>!` : "";
  }

  const refGot = await addPoints(env, referrer.user_id, 3, { bypassDailyCap: true });
  if (refGot > 0) {
    await env.DB.prepare("INSERT INTO referral_events (referrer_id, referred_id, type, points_awarded, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(referrer.user_id, u.user_id, "polls_3:" + (u.referral_source || "link"), refGot, nowIso()).run();
  }

  // Count successful referrals & check one-time badges + milestone rewards.
  const succRow = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM users WHERE referred_by = ? AND referral_rewarded = 1"
  ).bind(referrer.user_id).first();
  const successful = succRow ? Number(succRow.n) || 0 : 0;

  const freshReferrer = await getUser(env, referrer.user_id) || referrer;
  const owned = parseBadges(freshReferrer.badges);
  const freshBadges = awardBadges(freshReferrer, owned, [["first_referral", successful >= 1]]);
  const milestoneLines = [];
  let freezesAdded = 0;

  for (const ms of REFERRAL_MILESTONES) {
    if (successful >= ms.count && !owned.includes(ms.badge)) {
      owned.push(ms.badge);
      freshBadges.push(ms.badge);
      const bonusPts = await addPoints(env, referrer.user_id, ms.points, { bypassDailyCap: true });
      if (bonusPts > 0) {
        await env.DB.prepare("INSERT INTO referral_events (referrer_id, referred_id, type, points_awarded, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(referrer.user_id, u.user_id, "milestone_" + ms.count, bonusPts, nowIso()).run();
      }
      let freezeNote = "";
      if (ms.freezes > 0) {
        const curFreezes = (freshReferrer.streak_freezes || 0) + freezesAdded;
        const canAdd = Math.max(0, Math.min(ms.freezes, MAX_FREEZES - curFreezes));
        if (canAdd > 0) {
          freezesAdded += canAdd;
          freezeNote = ` + ${canAdd} 🧊 Streak Freeze`;
        }
      }
      milestoneLines.push(`🏆 Milestone reached (${ms.label}): <b>+${bonusPts} bonus points</b>${freezeNote}!`);
    }
  }

  const refUpdates = {};
  if (freshBadges.length) refUpdates.badges = owned.join(",");
  if (freezesAdded > 0) refUpdates.streak_freezes = Math.min(MAX_FREEZES, (freshReferrer.streak_freezes || 0) + freezesAdded);
  if (Object.keys(refUpdates).length) await updateUser(env, referrer.user_id, refUpdates);

  if (refGot > 0) {
    try {
      const msText = milestoneLines.length ? "\n\n" + milestoneLines.join("\n") : "";
      await sendMessage(env, referrer.user_id,
        `🎉 A friend you invited answered 3 polls! You earned <b>+${refGot} points</b>. Si Yu'os Ma'åse' for growing the island voice.` +
        msText + badgeCelebration(freshBadges),
        { reply_markup: { inline_keyboard: [[btn("📈 Referral Stats", "menu:referstats"), btn("📊 Check Points", "menu:points")]] } });
    } catch {}
  }

  return got > 0 ? `🤝 Referral welcome bonus: <b>+${got} points</b>!` : "";
}

// ---------- Trivia ----------

function todaysTrivia() {
  const day = chstDayOfYear();
  return { index: day % TRIVIA.length, item: TRIVIA[day % TRIVIA.length], key: chstDate() };
}

async function startTrivia(env, chatId, u) {
  if (!u.onboarding_complete) return sendMessage(env, chatId, "Finish the quick setup first — send /start.");
  const t = todaysTrivia();
  if (u.last_trivia_date === t.key) {
    return sendMessage(env, chatId,
      `🧠 You've already played today's trivia. The answer was <b>${esc(t.item.a[t.item.correct])}</b>.\n${esc(t.item.fact)}\n\nA new question arrives tomorrow (ChST).` + "\n\n" + chamorroTip(),
      { reply_markup: nextActionKeyboard() });
  }
  return sendMessage(env, chatId, `🧠 <b>Daily Guam Trivia</b>\nEveryone gets the same question today.\n\n${esc(t.item.q)}`, {
    reply_markup: { inline_keyboard: t.item.a.map((opt, i) => [btn(opt, `trivia:${i}:${t.index}`)]) },
  });
}

async function answerTrivia(env, chatId, userId, u, data) {
  const parts = data.split(":");
  const choice = parseInt(parts[1], 10);
  const qIndex = parseInt(parts[2], 10);
  const t = todaysTrivia();
  if (qIndex !== t.index) return sendMessage(env, chatId, "That question was from another day. Send /trivia for today's.", { reply_markup: nextActionKeyboard() });
  const claim = await env.DB.prepare("UPDATE users SET last_trivia_date = ? WHERE user_id = ? AND (last_trivia_date IS NULL OR last_trivia_date != ?)")
    .bind(t.key, userId, t.key).run();
  if (!claim || !claim.meta || claim.meta.changes !== 1) {
    return sendMessage(env, chatId, "Today's trivia is already counted. A new question arrives tomorrow (ChST).", { reply_markup: nextActionKeyboard() });
  }
  u = await getUser(env, userId);
  const right = choice === t.item.correct;
  const today = chstDate();
  const base = right ? 2 : 1;
  let points = cappedPoints(u, base);
  const dailyBefore = u.daily_points_date === today ? (u.daily_points || 0) : 0;
  const streak = computeStreak(u);
  let milestone = 0;
  if (streak.info.milestoneBonus) milestone = Math.min(streak.info.milestoneBonus, Math.max(0, DAILY_POINT_CAP - dailyBefore - points));
  const streakNow = streak.info.changed ? streak.info.streak : (u.current_streak || 0);
  const longestNow = Math.max(u.longest_streak || 0, streakNow);
  const owned = parseBadges(u.badges);
  const fresh = awardBadges(u, owned, [
    ["trivia_starter", true],
    ["streak_7", longestNow >= 7],
    ["streak_30", longestNow >= 30],
  ]);
  const week = weeklyState(u);
  await updateUser(env, userId, {
    points: (u.points || 0) + points + milestone,
    daily_points: dailyBefore + points + milestone,
    daily_points_date: today,
    badges: owned.join(","),
    weekly_challenge_week: week.week,
    weekly_polls_count: week.count,
    weekly_challenge_claimed: week.claimed,
    last_activity: nowIso(),
    ...streak.fields,
  });
  let after = await getUser(env, userId);
  const challengeNote = await maybeAwardChallenge(env, after);
  if (challengeNote) after = await getUser(env, userId);
  let text = right ? `✅ <b>Correct!</b> +${points} points` : `Not quite — the answer is <b>${esc(t.item.a[t.item.correct])}</b>. +${points} point for playing`;
  if (points < base) text += " (today's friendly 15-point limit)";
  if (milestone) text += ` · 🔥 ${streakNow}-day streak bonus +${milestone}`;
  text += `\n${esc(t.item.fact)}\n\n` + progressBlock(after);
  if (streak.info.usedFreeze) text += `\n\n🧊 A Streak Freeze covered the day you missed, so your ${streakNow}-day streak keeps going.`;
  else if (streak.info.changed) text += `\n\n🔥 Streak: <b>${streakNow}</b> day${streakNow === 1 ? "" : "s"}`;
  text += badgeCelebration(fresh);
  if (challengeNote) text += "\n" + challengeNote;
  text += "\n\n" + chamorroTip();
  text += "\n🌺 Your points can become Digital Factory store credit whenever you choose to redeem.";
  return sendMessage(env, chatId, text, { reply_markup: nextActionKeyboard() });
}

// ---------- Streaks & freezes ----------

async function showStreak(env, chatId, u) {
  const streak = u.current_streak || 0;
  const longest = Math.max(u.longest_streak || 0, streak);
  const freezes = u.streak_freezes || 0;
  const activeToday = u.last_streak_date === chstDate();
  let text = `🔥 <b>Your streak</b>\nCurrent: <b>${streak}</b> day${streak === 1 ? "" : "s"}\nLongest: <b>${longest}</b> day${longest === 1 ? "" : "s"}\n` +
    `🧊 Streak Freezes: <b>${freezes}/${MAX_FREEZES}</b>\nToday: ${activeToday ? "counted ✅" : "no activity yet — a poll or trivia counts whenever you're ready"}\n\n` +
    streakMilestoneLine(streak) +
    "\n\nA Streak Freeze is optional. If you miss exactly one day, one freeze is used automatically to keep your streak going.";
  text += streakReminder(u);
  const kb = { inline_keyboard: [freezeButtonRow(u), [btn("🗳️ Answer a Poll", "menu:polls"), btn("📊 Check Points", "menu:points")]] };
  return sendMessage(env, chatId, text, { reply_markup: kb });
}

async function buyFreeze(env, chatId, userId) {
  const res = await env.DB.prepare(
    "UPDATE users SET points = points - ?, streak_freezes = COALESCE(streak_freezes, 0) + 1 WHERE user_id = ? AND points >= ? AND COALESCE(streak_freezes, 0) < ? AND COALESCE(frozen, 0) = 0"
  ).bind(FREEZE_COST, userId, FREEZE_COST, MAX_FREEZES).run();
  const u = await getUser(env, userId);
  if (!res || !res.meta || res.meta.changes !== 1) {
    const why = (u.streak_freezes || 0) >= MAX_FREEZES ? `You're already holding the max of ${MAX_FREEZES} Streak Freezes.` : `A Streak Freeze costs ${FREEZE_COST} points, and your balance is ${u.points || 0}.`
    return sendMessage(env, chatId, why + " No worries — polls and trivia keep your streak going too.", { reply_markup: nextActionKeyboard() });
  }
  return sendMessage(env, chatId,
    `🧊 <b>Streak Freeze added!</b>\nFreezes: <b>${u.streak_freezes}/${MAX_FREEZES}</b> · Points left: <b>${u.points}</b>\nIf you miss exactly one day, a freeze is used automatically.`,
    { reply_markup: nextActionKeyboard() });
}

// ---------- Weekly challenge ----------

function challengeForWeek(week = isoWeekKey()) {
  const n = parseInt(week.split("-W")[1], 10) || 0;
  const kinds = [
    { kind: "polls", goal: 3, title: "Add your voice to this week's island pulse", detail: "Answer 3 polls this week, if you'd like" },
    { kind: "invite", goal: 1, title: "Grow the island conversation", detail: "Invite 1 friend this week, whenever it feels right" },
    { kind: "streak", goal: 4, title: "Keep the island rhythm going", detail: "Reach a 4-day streak this week, at your own pace" },
  ];
  return kinds[n % 3];
}

async function challengeProgress(env, u, ch, week) {
  if (ch.kind === "polls") return weeklyState(u).count;
  if (ch.kind === "streak") return u.current_streak || 0;
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE referred_by = ? AND join_date >= ?").bind(u.user_id, since).first();
  // Count friends who joined during the current ISO week (ChST).
  const { results } = await env.DB.prepare("SELECT join_date FROM users WHERE referred_by = ? AND join_date >= ?").bind(u.user_id, since).all();
  let n = 0;
  for (const r of results || []) {
    const t = parseUtc(r.join_date);
    if (!Number.isNaN(t) && isoWeekKey(chstDate(t)) === week) n++;
  }
  void row;
  return n;
}

async function maybeAwardChallenge(env, u) {
  const week = isoWeekKey();
  const state = weeklyState(u);
  if (state.claimed) return "";
  const ch = challengeForWeek(week);
  const progress = await challengeProgress(env, u, ch, week);
  if (progress < ch.goal) return "";
  const claim = await env.DB.prepare(
    "UPDATE users SET weekly_challenge_claimed = 1, weekly_challenge_week = ? WHERE user_id = ? AND NOT (weekly_challenge_week = ? AND COALESCE(weekly_challenge_claimed, 0) = 1)"
  ).bind(week, u.user_id, week).run();
  if (!claim || !claim.meta || claim.meta.changes !== 1) return "";
  const got = await addPoints(env, u.user_id, 3);
  u.weekly_challenge_claimed = 1;
  return `🌴 Weekly community challenge complete! +${got} points. Si Yu'os Ma'åse' for adding your voice.`;
}

async function showChallenge(env, chatId, u) {
  const week = isoWeekKey();
  const ch = challengeForWeek(week);
  const state = weeklyState(u);
  const progress = Math.min(ch.goal, await challengeProgress(env, u, ch, week));
  const note = await maybeAwardChallenge(env, u);
  const village = u.village ? ` and <b>${esc(u.village)}</b>` : "";
  let text = `🌴 <b>This week's community challenge</b>\n${ch.title}\n\n${ch.detail}.\n` +
    `${bar(progress, ch.goal)} ${progress}/${ch.goal}\n\n` +
    `Every answer helps Guam${village} youth see what our community thinks. Joining is always optional, and completing it adds <b>+3 points</b>.`;
  if (state.claimed || note) text += "\n\n✅ You've completed this week's challenge.";
  if (note) text += "\n" + note;
  return sendMessage(env, chatId, text, { reply_markup: nextActionKeyboard() });
}

// ---------- Points, badges, settings ----------

async function showPoints(env, chatId, u) {
  u = await getUser(env, u.user_id) || u;
  const streak = u.current_streak || 0;
  const longest = Math.max(u.longest_streak || 0, streak);
  const village = u.village ? ` · ${esc(u.village)}` : "";
  let text = `📊 <b>${esc(u.first_name || "Your")} profile</b>${village}\n\n` +
    `Points: <b>${u.points || 0}</b>\nPolls answered: <b>${u.polls_completed || 0}</b>\n` +
    `🔥 Streak: <b>${streak}</b> · Longest: <b>${longest}</b> · 🧊 Freezes: <b>${u.streak_freezes || 0}/${MAX_FREEZES}</b>\n\n` +
    progressBlock(u) +
    `\n\n🏅 Badges: ${badgeList(u)}` +
    streakReminder(u) +
    "\n\n1 point = $1 Digital Factory credit. Redeem from 5 points with /redeem.";
  const kb = nextActionKeyboard();
  if ((u.streak_freezes || 0) === 0 && streak >= 2 && u.last_streak_date !== chstDate()) kb.inline_keyboard.push(freezeButtonRow(u));
  return sendMessage(env, chatId, text, { reply_markup: kb });
}

async function showBadges(env, chatId, u) {
  const owned = parseBadges(u.badges);
  let text = "🏅 <b>Badges</b>\n";
  for (const [slug, label] of Object.entries(BADGES)) text += `${owned.includes(slug) ? "✅" : "▫️"} ${label}\n`;
  text += "\n" + nextBadgeLine(u);
  return sendMessage(env, chatId, text, { reply_markup: nextActionKeyboard() });
}

async function showSettings(env, chatId, u) {
  return sendMessage(env, chatId,
    `⚙️ <b>Settings</b>\nVillage / island: <b>${esc(u.village || "not set")}</b>\nLanguage: <b>${langLabel(u.language)}</b>\n\nUpdate either one anytime. Your points and progress stay as they are.`,
    { reply_markup: { inline_keyboard: [[btn("📍 Change village / island", "settings:village")], [btn("🗣️ Change language", "settings:lang")]] } });
}

// ---------- Referrals ----------

async function showRefer(env, chatId, u) {
  const username = await getBotUsername(env);
  const code = u.referral_code;
  const base = publicBaseUrl(env);
  const trackedLink = (ch) => `${base}/r/${code}/${ch}`;
  const directLink = (ch) => `https://t.me/${username}?start=ref_${code}_${ch}`;
  const [row, rewarded, clicksRow] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE referred_by = ?").bind(u.user_id).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE referred_by = ? AND referral_rewarded = 1").bind(u.user_id).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM referral_clicks WHERE referrer_id = ?").bind(u.user_id).first(),
  ]);
  const village = u.village ? ` from ${u.village}` : "";
  // Simple A/B for share message (stable per user, tagged in channel so existing stats show it)
  const abVariant = (Number(u.user_id) % 2 === 0) ? "a" : "b";
  const shareA = `Håfa Adai! 🌺 I'm on GuammenBot${village} — quick Guam youth polls, daily trivia, and streaks that earn Digital Factory credit. Your voice helps our island. Join me: ${trackedLink("tg-" + abVariant)}`;
  const shareB = `Håfa Adai! Quick free polls for Guam & Pacific youth. Answer 3 and we both get bonus points. Join here: ${trackedLink("tg-" + abVariant)}`;
  const share = abVariant === "a" ? shareA : shareB;
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(trackedLink("tg-" + abVariant))}&text=${encodeURIComponent(share)}`;
  const successful = rewarded ? Number(rewarded.n) || 0 : 0;
  const clicks = clicksRow ? Number(clicksRow.n) || 0 : 0;
  const tiers = [1, 3, 5, 10];
  const nextTier = tiers.find((t) => successful < t) || (Math.floor(successful / 10) + 1) * 10;
  const prevTier = [...tiers].reverse().find((t) => t <= successful) || 0;
  const text = `🤝 <b>Invite friends</b>\nYour code: <code>${esc(code)}</code>\n` +
    `Clicks: <b>${clicks}</b> · Joined: <b>${row ? row.n : 0}</b> · Completed 3 polls: <b>${successful}</b>\n` +
    `${bar(successful - prevTier, nextTier - prevTier)} ${successful}/${nextTier} toward your next referral milestone\n\n` +
    `When a friend answers 3 polls, you get <b>+3</b> and they get <b>+2</b> (never lost to the daily cap).\n` +
    `🏆 Milestones: <b>3</b> refs (+5 pts) · <b>5</b> refs (+10 pts &amp; 1 Freeze) · <b>10</b> refs (+20 pts &amp; 1 Freeze)\n\n` +
    `<b>Tracked links (counts clicks)</b>\nTelegram: ${trackedLink("tg")}\nInstagram: ${trackedLink("ig")}\nWhatsApp: ${trackedLink("wa")}\nFacebook: ${trackedLink("fb")}\nTikTok: ${trackedLink("tt")}\n\n` +
    `<b>Direct Telegram link</b>\n${directLink("tg")}\n\n` +
    `<b>Ready-to-copy message</b>\n<code>${esc(share)}</code>`;
  return sendMessage(env, chatId, text, { reply_markup: { inline_keyboard: [
    [{ text: "📤 Share on Telegram", url: shareUrl }],
    [btn("📈 Referral Stats", "menu:referstats"), btn("📊 Check Points", "menu:points")],
    [btn("🗳️ Answer a Poll", "menu:polls")],
  ] } });
}

async function showReferStats(env, chatId, u) {
  u = await getUser(env, u.user_id) || u;
  const [clicksRes, refsRes, ptsRow] = await Promise.all([
    env.DB.prepare("SELECT channel, COUNT(*) AS n FROM referral_clicks WHERE referrer_id = ? GROUP BY channel").bind(u.user_id).all(),
    env.DB.prepare("SELECT COALESCE(referral_source, 'link') AS source, COALESCE(referral_rewarded, 0) AS rewarded, COALESCE(polls_completed, 0) AS polls FROM users WHERE referred_by = ?").bind(u.user_id).all(),
    env.DB.prepare("SELECT COALESCE(SUM(points_awarded), 0) AS total FROM referral_events WHERE referrer_id = ?").bind(u.user_id).first(),
  ]);

  const clicksByChannel = {};
  let totalClicks = 0;
  for (const r of (clicksRes.results || [])) {
    const ch = String(r.channel || "link").toLowerCase();
    const n = Number(r.n) || 0;
    clicksByChannel[ch] = (clicksByChannel[ch] || 0) + n;
    totalClicks += n;
  }

  const signupsByChannel = {};
  const rewardedByChannel = {};
  let totalJoined = 0;
  let totalRewarded = 0;
  let p0 = 0, p1 = 0, p2 = 0, pQueued = 0;
  for (const r of (refsRes.results || [])) {
    const ch = String(r.source || "link").toLowerCase();
    totalJoined += 1;
    signupsByChannel[ch] = (signupsByChannel[ch] || 0) + 1;
    if (Number(r.rewarded) === 1) {
      totalRewarded += 1;
      rewardedByChannel[ch] = (rewardedByChannel[ch] || 0) + 1;
    } else {
      const p = Number(r.polls) || 0;
      if (p <= 0) p0 += 1;
      else if (p === 1) p1 += 1;
      else if (p === 2) p2 += 1;
      else pQueued += 1;
    }
  }

  const totalPts = ptsRow ? Number(ptsRow.total) || 0 : 0;
  const clickConv = totalClicks > 0 ? ` (${Math.min(100, Math.round((totalJoined / totalClicks) * 100))}% click→join)` : "";
  const pollConv = totalJoined > 0 ? ` (${Math.round((totalRewarded / totalJoined) * 100)}%)` : "";
  const pendingTotal = p0 + p1 + p2 + pQueued;

  const channelKeys = Array.from(new Set([
    ...Object.keys(CHANNELS),
    "link",
    ...Object.keys(clicksByChannel),
    ...Object.keys(signupsByChannel),
  ]));
  const activeChannels = channelKeys.filter((ch) => (clicksByChannel[ch] || 0) > 0 || (signupsByChannel[ch] || 0) > 0);
  let channelLines = "";
  if (activeChannels.length) {
    for (const ch of activeChannels) {
      const label = CHANNELS[ch] || (ch === "link" ? "Direct / Link" : ch.toUpperCase());
      channelLines += `• ${esc(label)} (${esc(ch)}): ${clicksByChannel[ch] || 0} clicks · ${signupsByChannel[ch] || 0} joined · ${rewardedByChannel[ch] || 0} rewarded\n`;
    }
  } else {
    channelLines = "No clicks or signups yet — grab your tracked links in /refer!\n";
  }

  const owned = parseBadges(u.badges);
  const tiers = [1, 3, 5, 10];
  const nextTier = tiers.find((t) => totalRewarded < t) || (Math.floor(totalRewarded / 10) + 1) * 10;
  const prevTier = [...tiers].reverse().find((t) => t <= totalRewarded) || 0;
  let milestoneLines = `${owned.includes("first_referral") ? "✅" : "▫️"} 1 referral — ${BADGES.first_referral}\n`;
  for (const ms of REFERRAL_MILESTONES) {
    const perk = ms.freezes > 0 ? `+${ms.points} pts &amp; +${ms.freezes} Freeze` : `+${ms.points} pts`;
    milestoneLines += `${owned.includes(ms.badge) ? "✅" : "▫️"} ${ms.count} referrals — ${perk}\n`;
  }

  const pendingLine = pendingTotal > 0
    ? `⏳ <b>Pending friends (${pendingTotal})</b>: ${p0} at 0/3 · ${p1} at 1/3 · ${p2} at 2/3 polls` + (pQueued > 0 ? ` · ${pQueued} queued` : "")
    : `⏳ <b>Pending friends</b>: 0`;

  const text = `📈 <b>Your Referral Stats</b>\n` +
    `Code: <code>${esc(u.referral_code)}</code>\n\n` +
    `🔗 Tracked clicks: <b>${totalClicks}</b>\n` +
    `👥 Friends joined: <b>${totalJoined}</b>${clickConv}\n` +
    `✅ Completed 3 polls: <b>${totalRewarded}</b>${pollConv}\n` +
    `💰 Referral points earned: <b>${totalPts}</b>\n\n` +
    `${pendingLine}\n\n` +
    `<b>By channel</b>\n${channelLines}\n` +
    `<b>Milestones</b> (${bar(totalRewarded - prevTier, nextTier - prevTier)} ${totalRewarded}/${nextTier})\n${milestoneLines}`;

  return sendMessage(env, chatId, text, { reply_markup: { inline_keyboard: [
    [btn("🤝 Share Links", "menu:refer"), btn("📊 Check Points", "menu:points")],
    [btn("🗳️ Answer a Poll", "menu:polls")],
  ] } });
}

// ---------- Leaderboard ----------

function rankLimited(userId, segment) {
  const key = userId + ":" + segment;
  const now = Date.now();
  const prev = rankCooldown.get(key) || 0;
  if (now - prev < RANK_COOLDOWN_MS) return true;
  rankCooldown.set(key, now);
  if (rankCooldown.size > 5000) rankCooldown.clear();
  return false;
}

async function showRank(env, chatId, userId, u, segment, fromButton) {
  segment = ["overall", "village", "weekly"].includes(segment) ? segment : "villages";
  if (rankLimited(userId, segment)) {
    return sendMessage(env, chatId, "Leaderboards refresh every few seconds to keep the free bot light. Try again shortly.");
  }
  const week = isoWeekKey();
  const villages = await env.DB.prepare(
    `SELECT village, COUNT(*) AS members, COALESCE(SUM(points), 0) AS total_points
     FROM users WHERE onboarding_complete = 1 AND village IS NOT NULL AND village != ''
     GROUP BY village ORDER BY total_points DESC, members DESC LIMIT 8`
  ).all();
  let text = "🌴 <b>Island voices</b>\nCommunity comes first — every village's answers add to the picture of what Guam youth think.\n\n<b>Top Villages</b>\n";
  const vrows = villages.results || [];
  if (!vrows.length) text += "No village totals yet.\n";
  vrows.forEach((v, i) => {
    const mine = u.village && v.village === u.village;
    text += `${mine ? "👉" : (i + 1) + "."} ${esc(v.village)} — ${v.total_points} pts · ${v.members} member${v.members === 1 ? "" : "s"}${mine ? " (your village)" : ""}\n`;
  });
  if (u.village && !vrows.some((v) => v.village === u.village)) text += `👉 ${esc(u.village)} — your village is just getting started.\n`;

  if (segment === "weekly") {
    const { results } = await env.DB.prepare(
      `SELECT first_name, username, village, weekly_polls_count FROM users
       WHERE weekly_challenge_week = ? AND weekly_polls_count > 0
       ORDER BY weekly_polls_count DESC, points DESC LIMIT 8`
    ).bind(week).all();
    text += `\n<b>This week's voices</b> (${week})\n`;
    if (!results.length) text += "No polls answered yet this week.\n";
    results.forEach((r, i) => { text += `${i + 1}. ${displayName(r)}${r.village ? " · " + esc(r.village) : ""} — ${r.weekly_polls_count} poll${r.weekly_polls_count === 1 ? "" : "s"}\n`; });
  } else if (segment === "overall") {
    const { results } = await env.DB.prepare(
      `SELECT first_name, username, village, points, current_streak FROM users
       WHERE onboarding_complete = 1 AND COALESCE(frozen, 0) = 0
       ORDER BY points DESC, current_streak DESC LIMIT 8`
    ).all();
    text += "\n<b>Top Voices</b>\n";
    if (!results.length) text += "No voices yet.\n";
    results.forEach((r, i) => { text += `${i + 1}. ${displayName(r)}${r.village ? " · " + esc(r.village) : ""} — ${r.points || 0} pts · 🔥 ${r.current_streak || 0}\n`; });
  }

  const streak = u.current_streak || 0;
  text += `\n<b>You</b>: ${u.points || 0} pts · 🔥 ${streak} (longest ${Math.max(u.longest_streak || 0, streak)}) · 🧊 ${u.streak_freezes || 0}\n`;
  text += progressBlock(u) + `\n🏅 ${badgeList(u)}`;
  void fromButton;
  return sendMessage(env, chatId, text, { reply_markup: { inline_keyboard: [
    [btn("🌴 Villages", "rank:villages"), btn("🏆 Overall", "rank:overall"), btn("📅 Weekly", "rank:weekly")],
    [btn("🗳️ Answer a Poll", "menu:polls"), btn("📊 Check Points", "menu:points")],
  ] } });
}

// ---------- Results ----------

async function showResults(env, chatId, topic) {
  let poll = null;
  if (topic) {
    const t = topic.toLowerCase().replace(/[^a-z0-9_]/g, "");
    poll = POLLS.find((p) => p.id === t) || POLLS.find((p) => p.id.includes(t)) || null;
  }
  if (!poll) {
    const latest = await env.DB.prepare("SELECT poll_id FROM poll_answers ORDER BY answered_at DESC LIMIT 1").first();
    poll = (latest && POLLS.find((p) => p.id === latest.poll_id)) || POLLS[0];
  }
  const { results } = await env.DB.prepare("SELECT answer, COUNT(*) AS n FROM poll_answers WHERE poll_id = ? GROUP BY answer").bind(poll.id).all();
  const counts = new Map((results || []).map((r) => [r.answer, Number(r.n) || 0]));
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  let text = `📈 <b>How Guam voted</b>\n${esc(poll.question)}\n\n`;
  if (!total) text += "No answers yet for this poll. Be one of the first voices whenever you're ready.\n";
  for (const opt of poll.options) {
    const n = counts.get(opt) || 0;
    const pct = total ? Math.round((n / total) * 100) : 0;
    text += `${esc(opt)}\n${bar(n, total || 1, 8)} ${pct}% (${n})\n`;
  }
  text += `\nTotal answers: <b>${total}</b>\nResults are anonymous totals.`;
  const rows = [];
  for (let i = 0; i < POLLS.length; i += 3) rows.push(POLLS.slice(i, i + 3).map((p) => btn(p.id.replace(/_/g, " ").slice(0, 18), "results:" + p.id)));
  rows.push([btn("🗳️ Answer a Poll", "menu:polls"), btn("📊 Check Points", "menu:points")]);
  return sendMessage(env, chatId, text, { reply_markup: { inline_keyboard: rows } });
}

// ---------- Redemptions ----------

async function handleRedeem(env, chatId, from, u, text) {
  if (u.frozen) return sendMessage(env, chatId, "This account is paused, so redemptions aren't available right now.");
  if ((u.polls_completed || 0) < REDEEM_MIN_POLLS) {
    return sendMessage(env, chatId, `Redemptions unlock after ${REDEEM_MIN_POLLS} polls.\n` + pollProgressLine(u.polls_completed), { reply_markup: nextActionKeyboard() });
  }
  const amount = parseInt(text.split(/\s+/)[1], 10);
  if (!amount || amount < REDEEM_MIN_POINTS) {
    return sendMessage(env, chatId, `Balance: <b>${u.points || 0}</b> points\n` + pointsProgressLine(u.points) + `\nTo redeem, send for example <code>/redeem 5</code> (minimum ${REDEEM_MIN_POINTS}).`);
  }
  const debit = await env.DB.prepare("UPDATE users SET points = points - ? WHERE user_id = ? AND points >= ? AND COALESCE(frozen, 0) = 0")
    .bind(amount, from.id, amount).run();
  if (!debit || !debit.meta || debit.meta.changes !== 1) {
    return sendMessage(env, chatId, `Not enough points for that redemption. Balance: <b>${u.points || 0}</b>.\n` + pointsProgressLine(u.points));
  }
  const code = "DF-GUAM-" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const expires = new Date(Date.now() + 90 * 86400000).toISOString();
  try {
    await env.DB.prepare("INSERT INTO redemptions (user_id, points_spent, code, dollar_value, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
      .bind(from.id, amount, code, amount, expires, nowIso()).run();
  } catch (e) {
    await env.DB.prepare("UPDATE users SET points = points + ? WHERE user_id = ?").bind(amount, from.id).run();
    return sendMessage(env, chatId, "Couldn't create the redemption just now, so your points were returned. You can try again.");
  }
  await sendMessage(env, chatId, `✅ Code: <code>${code}</code>\nValue: $${amount} Digital Factory credit\nStatus: pending\nExpires in 90 days.`, { reply_markup: nextActionKeyboard("points") });
  await notifyAdmins(env, `Redemption pending: ${code} $${amount}`);
}

async function showMyRewards(env, chatId, userId) {
  const { results } = await env.DB.prepare("SELECT code, points_spent, status FROM redemptions WHERE user_id = ? ORDER BY created_at DESC LIMIT 8").bind(userId).all();
  if (!results.length) return sendMessage(env, chatId, "No redemptions yet.", { reply_markup: nextActionKeyboard() });
  let msg = "<b>Your codes</b>\n";
  for (const r of results) msg += `• <code>${esc(r.code)}</code> $${r.points_spent} (${esc(r.status)})\n`;
  return sendMessage(env, chatId, msg);
}

// ---------- Admin ----------

function isAdmin(env, userId) {
  if (!env.ADMIN_IDS) return false;
  return String(env.ADMIN_IDS).split(",").map((s) => s.trim()).filter(Boolean).includes(String(userId));
}

async function notifyAdmins(env, text) {
  if (!env.ADMIN_IDS) return;
  const ids = String(env.ADMIN_IDS).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 10);
  for (const id of ids) {
    try { await sendMessage(env, id, "🔔 " + text); } catch {}
  }
}

async function handleAdmin(env, chatId, from, cmd, text) {
  if (!isAdmin(env, from.id)) return sendMessage(env, chatId, "Unknown command. Try /help");
  const arg = (text.split(/\s+/)[1] || "").trim();
  if (cmd === "/pending") {
    const { results } = await env.DB.prepare(
      "SELECT code, user_id, points_spent, created_at FROM redemptions WHERE status = 'pending' ORDER BY created_at DESC LIMIT 15"
    ).all();
    if (!results.length) return sendMessage(env, chatId, "No pending redemptions.");
    let msg = "<b>Pending redemptions</b>\n";
    for (const r of results) msg += `• <code>${esc(r.code)}</code> $${r.points_spent} · user ${r.user_id} · ${esc(r.created_at || "")}\n`;
    msg += "\nFulfill with /fulfill CODE";
    return sendMessage(env, chatId, msg);
  }
  if (cmd === "/fulfill") {
    if (!arg) return sendMessage(env, chatId, "Usage: /fulfill DF-GUAM-XXXXXX");
    const row = await env.DB.prepare("SELECT user_id, status FROM redemptions WHERE code = ?").bind(arg.toUpperCase()).first();
    if (!row) return sendMessage(env, chatId, "Code not found.");
    const res = await env.DB.prepare("UPDATE redemptions SET status = 'fulfilled' WHERE code = ? AND status = 'pending'").bind(arg.toUpperCase()).run();
    if (!res.meta || res.meta.changes !== 1) return sendMessage(env, chatId, `That code is already ${esc(row.status)}.`);
    await sendMessage(env, chatId, `✅ Fulfilled <code>${esc(arg.toUpperCase())}</code>.`);
    try { await sendMessage(env, row.user_id, `🎁 Your Digital Factory redemption <code>${esc(arg.toUpperCase())}</code> is fulfilled. Si Yu'os Ma'åse'!`); } catch {}
    return;
  }
  if (cmd === "/freeze" || cmd === "/unfreeze") {
    const id = parseInt(arg, 10);
    if (!id) return sendMessage(env, chatId, `Usage: ${cmd} USER_ID`);
    const val = cmd === "/freeze" ? 1 : 0;
    const res = await env.DB.prepare("UPDATE users SET frozen = ? WHERE user_id = ?").bind(val, id).run();
    if (!res.meta || res.meta.changes !== 1) return sendMessage(env, chatId, "User not found.");
    return sendMessage(env, chatId, `✅ User ${id} ${val ? "frozen" : "unfrozen"}.`);
  }
  if (cmd === "/flags") {
    const { results } = await env.DB.prepare(
      "SELECT id, user_id, related_user_id, flag_type, details, created_at FROM fraud_flags WHERE status = 'open' ORDER BY created_at DESC LIMIT 20"
    ).all();
    if (!results.length) return sendMessage(env, chatId, "No open fraud flags.");
    let msg = "⚠️ <b>Open fraud flags</b>\n";
    for (const r of results) {
      const rel = r.related_user_id ? ` (ref ${r.related_user_id})` : "";
      msg += `• <b>#${r.id}</b> [${esc(r.flag_type)}] user <code>${r.user_id}</code>${rel} — ${esc(r.details || "")} · ${esc(r.created_at || "")}\n`;
    }
    msg += "\nResolve with /resolveflag ID or freeze with /freeze USER_ID";
    return sendMessage(env, chatId, msg);
  }
  if (cmd === "/resolveflag" || cmd === "/clearflag") {
    const id = parseInt(arg, 10);
    if (!id) return sendMessage(env, chatId, `Usage: ${cmd} FLAG_ID`);
    const res = await env.DB.prepare("UPDATE fraud_flags SET status = 'resolved' WHERE id = ? AND status = 'open'").bind(id).run();
    if (!res.meta || res.meta.changes !== 1) return sendMessage(env, chatId, "Flag not found or already resolved.");
    return sendMessage(env, chatId, `✅ Flag #${id} marked resolved.`);
  }
  if (cmd === "/stats") {
    const [users, onboarded, answers, pending, refs, clicks, openFlags] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS n FROM users").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE onboarding_complete = 1").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM poll_answers").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM redemptions WHERE status = 'pending'").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE referred_by IS NOT NULL").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM referral_clicks").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM fraud_flags WHERE status = 'open'").first(),
    ]);
    return sendMessage(env, chatId,
      `📊 <b>Stats</b>\nUsers: <b>${users.n}</b> (onboarded ${onboarded.n})\nPoll answers: <b>${answers.n}</b>\nReferred users: <b>${refs.n}</b>\nTracked referral clicks: <b>${clicks.n}</b>\nPending redemptions: <b>${pending.n}</b>\nOpen fraud flags: <b>${openFlags.n}</b>`);
  }
  if (cmd === "/viral" || cmd === "/kfactor") {
    const stats = await calculateViralCoefficient(env);
    return sendMessage(env, chatId, `<b>Viral Coefficient</b>\nUsers: ${stats.totalUsers}\nReferrals: ${stats.totalReferrals}\nK-factor: <b>${stats.k}</b>`);
  }
}

async function calculateViralCoefficient(env) {
  const users = await env.DB.prepare("SELECT COUNT(*) AS total FROM users WHERE onboarding_complete = 1").first();
  const refs = await env.DB.prepare("SELECT COUNT(*) AS total FROM users WHERE referred_by IS NOT NULL").first();
  const referrers = await env.DB.prepare("SELECT COUNT(*) AS total FROM (SELECT referred_by FROM users WHERE referred_by IS NOT NULL GROUP BY referred_by)").first();
  const totalUsers = users ? users.total : 0;
  const totalReferrals = refs ? refs.total : 0;
  const k = totalUsers > 0 ? totalReferrals / totalUsers : 0;
  await env.DB.prepare("INSERT INTO viral_metrics (calculated_at, total_users, users_who_referred, total_referrals, viral_coefficient) VALUES (?, ?, ?, ?, ?)")
    .bind(nowIso(), totalUsers, referrers ? referrers.total : 0, totalReferrals, k).run();
  return { totalUsers, totalReferrals, k: k.toFixed(2) };
}

// ---------- Commands ----------

async function handleCommand(env, chatId, from, text, u) {
  const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, "");
  const adminCmds = ["/pending", "/fulfill", "/freeze", "/unfreeze", "/flags", "/resolveflag", "/clearflag", "/stats", "/viral", "/kfactor"];
  // /freeze is the user's streak-freeze command unless an admin passes a user id.
  if (adminCmds.includes(cmd) && !(cmd === "/freeze" && !text.split(/\s+/)[1])) {
    if (isAdmin(env, from.id)) return handleAdmin(env, chatId, from, cmd, text);
    if (cmd !== "/freeze") return sendMessage(env, chatId, "Unknown command. Try /help");
  }
  if (UREPORT_COMMANDS.has(cmd) && await handleUreportCommand(env, chatId, from, text, cmd)) return;
  // A different command cancels a pending "/ureport" prompt.
  await handleUreportPendingText(env, chatId, from, text);
  if (!u.onboarding_complete && cmd !== "/help") {
    return sendMessage(env, chatId, "Let's finish the quick setup first.", {}).then(() => askStep(env, chatId, u.current_step || "onboarding_age"));
  }
  switch (cmd) {
    case "/points":
    case "/balance":
      return showPoints(env, chatId, u);
    case "/badges":
      return showBadges(env, chatId, u);
    case "/settings":
    case "/prefs":
      return showSettings(env, chatId, u);
    case "/rewards":
      if (!text.split(/\s+/)[1]) return showMyRewards(env, chatId, from.id);
      return handleRedeem(env, chatId, from, u, text);
    case "/redeem":
      return handleRedeem(env, chatId, from, u, text);
    case "/myrewards":
      return showMyRewards(env, chatId, from.id);
    case "/polls":
    case "/poll":
      return sendRotatingPoll(env, chatId, u);
    case "/game":
    case "/trivia":
      return startTrivia(env, chatId, u);
    case "/streak":
      return showStreak(env, chatId, u);
    case "/freeze":
      return showStreak(env, chatId, u);
    case "/challenge":
      return showChallenge(env, chatId, u);
    case "/chamorro":
    case "/tip": {
      const c = CHAMORRO[chstDayOfYear() % CHAMORRO.length];
      return sendMessage(env, chatId, `🌺 <b>Chamorro word of the day</b>\n<b>${esc(c.word)}</b>\nSay it: ${esc(c.say)}\nMeaning: ${esc(c.meaning)}`, { reply_markup: nextActionKeyboard() });
    }
    case "/leaderboard":
    case "/top":
    case "/rank": {
      const arg = (text.split(/\s+/)[1] || "").toLowerCase();
      const segment = arg === "weekly" ? "weekly" : arg === "overall" || arg === "top" ? "overall" : arg === "village" || arg === "villages" ? "villages" : "villages";
      return showRank(env, chatId, from.id, u, segment, false);
    }
    case "/results":
      return showResults(env, chatId, text.split(/\s+/)[1] || "");
    case "/refer":
    case "/referral":
    case "/share":
      return showRefer(env, chatId, u);
    case "/referstats":
    case "/refstats":
      return showReferStats(env, chatId, u);
    case "/shop":
    case "/digitalfactory":
      return sendMessage(env, chatId, "<b>Digital Factory</b>\nPoints can be redeemed as credit with /redeem once you've answered 5 polls.\n" + pollProgressLine(u.polls_completed), { reply_markup: nextActionKeyboard("points") });
    case "/menu":
      return sendMessage(env, chatId, "What would you like to do?", { reply_markup: quickMenu() });
    case "/help":
      return sendMessage(env, chatId,
        "<b>GuammenBot</b> — Guam &amp; Pacific youth voice\n\n" +
        "/polls — answer a Guam poll\n/trivia — daily trivia\n/streak — streak &amp; Streak Freezes\n" +
        "/challenge — this week's community challenge\n/chamorro — Chamorro word of the day\n" +
        "/points — your profile, progress &amp; badges\n/badges — badge list\n" +
        "/rank — villages, overall &amp; weekly leaderboards\n/results — how Guam voted\n" +
        "/refer — invite friends (tracked &amp; direct links)\n/referstats — your referral clicks, channels &amp; milestones\n/redeem — Digital Factory credit\n/myrewards — your codes\n" +
        "/settings — village &amp; language\n\n" +
        "<b>uReport / iReport</b>\n" +
        "/ureport &lt;text&gt; — file a community dispatch\n/ireport &lt;text&gt; — file a breaking alert\n" +
        "/status — your reporter rank &amp; score\n/quiz — quick Guam quiz\n/fact — random Guam fact\n" +
        "/hub, /live or /web — live uReport hub link\n\nEverything is optional — join in whenever you're ready.",
        { reply_markup: quickMenu() });
    default:
      return sendMessage(env, chatId, "I don't recognize that one. /help shows what you can do.", { reply_markup: quickMenu() });
  }
}
