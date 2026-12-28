// uReport / iReport community dispatches, merged into GuammenBot.
// Telegram: /ureport, /ireport, /status, /quiz, /fact, /hub, /live, /web, vote buttons (ur:*), quiz answers (uq:*).
// Web hub: JSON API under /api/* with CORS for https://ram133.github.io.
// Storage: D1 (migration 004_ureport.sql). Free tier only.

export const LIVE_HUB = "https://ram133.github.io/ureport/";
const HUB_ORIGIN = "https://ram133.github.io";
const MAX_BODY = 600;
const MAX_NAME = 60;
const REPORT_LIMIT = 5;            // dispatches per reporter ...
const REPORT_WINDOW_MS = 10 * 60 * 1000; // ... per 10 minutes
const WEB_IP_REPORT_LIMIT = 15;    // web dispatches per client ...
const WEB_IP_REPORT_WINDOW_MS = 60 * 60 * 1000; // ... per hour
const WEB_IP_WRITE_LIMIT = 60;     // web signups + votes per client per hour
const VOTE_LIMIT = 40;             // votes per voter per 10 minutes
const FEED_LIMIT = 30;

export const UREPORT_COMMANDS = new Set(["/ureport", "/ireport", "/status", "/quiz", "/fact", "/hub", "/live", "/web"]);

const QUIZZES = [
  { q: "What is the capital of Guam?", options: ["Hagåtña", "Tamuning", "Dededo", "Agat"], correct: 0, explain: "Hagåtña is the capital of Guam." },
  { q: "Which ocean surrounds Guam?", options: ["Atlantic", "Pacific", "Indian", "Arctic"], correct: 1, explain: "Guam is in the western Pacific Ocean." },
  { q: "What is a traditional Chamorro word for thank you?", options: ["Si Yu'os Ma'åse'", "Hafa Adai", "Buenas", "Adios"], correct: 0, explain: "Si Yu'os Ma'åse' means thank you in Chamorro." },
  { q: "Guam is a territory of which country?", options: ["Japan", "Philippines", "United States", "Australia"], correct: 2, explain: "Guam is an unincorporated territory of the United States." },
  { q: "What is the largest village on Guam by population?", options: ["Tamuning", "Dededo", "Yigo", "Mangilao"], correct: 1, explain: "Dededo is the most populous village on Guam." },
];

const FACTS = [
  "Guam is the largest and southernmost island in the Mariana Islands.",
  "The indigenous people of Guam are the Chamorro.",
  "Guam's motto is 'Where America's Day Begins' because of its location.",
  "The latte stone is a traditional Chamorro architectural feature.",
  "Guam has a tropical marine climate with a rainy season and a dry season.",
  "Two Lovers Point (Puntan Dos Amantes) is a famous lookout with a romantic legend.",
  "The University of Guam is the only four-year university on the island.",
];

export function escHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function nowIso() { return new Date().toISOString(); }

function cleanText(s, max) {
  return String(s == null ? "" : s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);
}

function newId() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function reporterRank(u) {
  const reports = Number(u && u.reports) || 0;
  const score = Number(u && u.score) || 0;
  if (reports >= 20 && score >= 30) return "🥇 Verified Bureau";
  if (reports >= 5 && score >= 5) return "🥈 Field Correspondent";
  if (score < -3) return "⚠️ Flagged Source";
  return "🥉 Rookie Reporter";
}

function hubLink() {
  return '<a href="' + LIVE_HUB + '">See it on the live hub</a>';
}

// ---------- Telegram API (small local copies so this module stays independent) ----------

async function tgCall(env, method, body) {
  try {
    const res = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({ ok: false }));
    if (!data.ok) console.error("TG error", method, data.description || data.error_code);
    return data;
  } catch (e) {
    console.error("TG fetch failed", method);
    return { ok: false };
  }
}

function tgSend(env, chatId, text, keyboard) {
  const body = { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true };
  if (keyboard) body.reply_markup = keyboard;
  return tgCall(env, "sendMessage", body);
}

function tgAnswer(env, id, text) {
  return tgCall(env, "answerCallbackQuery", { callback_query_id: id, text: text || "" });
}

// ---------- D1 helpers ----------

async function getReporter(env, id) {
  return env.DB.prepare("SELECT * FROM ureport_reporters WHERE reporter_id = ?").bind(String(id)).first();
}

async function ensureReporter(env, id, name, source) {
  const rid = String(id);
  const existing = await getReporter(env, rid);
  const cleanName = cleanText(name, MAX_NAME);
  if (existing) {
    if (cleanName && cleanName !== existing.name && source === "telegram") {
      await env.DB.prepare("UPDATE ureport_reporters SET name = ?, updated_at = ? WHERE reporter_id = ?").bind(cleanName, nowIso(), rid).run();
      existing.name = cleanName;
    }
    return existing;
  }
  const t = nowIso();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO ureport_reporters (reporter_id, name, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(rid, cleanName || "Citizen", source, t, t).run();
  return (await getReporter(env, rid)) || { reporter_id: rid, name: cleanName || "Citizen", reports: 0, score: 0, pending_tag: null };
}

// Fixed-window counter. Returns true when the caller is over the limit.
async function overLimit(env, bucket, limit, windowMs) {
  const now = Date.now();
  const row = await env.DB.prepare("SELECT window_start, count FROM ureport_rate_limits WHERE bucket = ?").bind(bucket).first();
  if (!row || now - Number(row.window_start) >= windowMs) {
    await env.DB.prepare(
      "INSERT INTO ureport_rate_limits (bucket, window_start, count) VALUES (?, ?, 1) ON CONFLICT(bucket) DO UPDATE SET window_start = excluded.window_start, count = 1"
    ).bind(bucket, now).run();
    return false;
  }
  if (Number(row.count) >= limit) return true;
  await env.DB.prepare("UPDATE ureport_rate_limits SET count = count + 1 WHERE bucket = ?").bind(bucket).run();
  return false;
}

async function clientKey(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("ureport:" + ip));
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Stores a dispatch. Returns { ok, error, report, reporter } .
async function fileReport(env, reporterId, name, tag, body, source) {
  const text = cleanText(body, MAX_BODY + 1);
  if (!text) return { ok: false, error: "Please include your report text." };
  if (text.length > MAX_BODY) return { ok: false, error: "That report is too long. Please keep it under " + MAX_BODY + " characters." };
  const safeTag = String(tag || "").toLowerCase() === "ireport" ? "iREPORT" : "uREPORT";
  if (await overLimit(env, "rep:" + reporterId, REPORT_LIMIT, REPORT_WINDOW_MS)) {
    return { ok: false, error: "You're sending reports quickly. Please wait a few minutes and try again.", limited: true };
  }
  const reporter = await ensureReporter(env, reporterId, name, source);
  const id = newId();
  const t = nowIso();
  const authorName = cleanText(name, MAX_NAME) || reporter.name || "Citizen";
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO ureport_reports (id, reporter_id, tag, body, author_name, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).bind(id, String(reporterId), safeTag, text, authorName, source, t),
    env.DB.prepare(
      "UPDATE ureport_reporters SET reports = reports + 1, pending_tag = NULL, updated_at = ? WHERE reporter_id = ?"
    ).bind(t, String(reporterId)),
  ]);
  const fresh = (await getReporter(env, reporterId)) || reporter;
  return { ok: true, report: { id, tag: safeTag, body: text, author_name: authorName, score: 0 }, reporter: fresh };
}

function dispatchText(report, reporter) {
  return "🚨 <b>" + escHtml(report.tag) + " DISPATCH</b>\n" +
    "👤 <b>" + escHtml(report.author_name) + "</b> (" + reporterRank(reporter) + ")\n" +
    "📈 Reports: " + (Number(reporter.reports) || 0) + " | Score: " + (Number(report.score) || 0) + "\n\n" +
    escHtml(report.body) + "\n\n" + hubLink();
}

function voteKeyboard(reportId) {
  return { inline_keyboard: [[
    { text: "👍 Credible", callback_data: "ur:up:" + reportId },
    { text: "👎 Unverified", callback_data: "ur:down:" + reportId },
  ]] };
}

async function applyVote(env, reportId, voterId, action) {
  if (action !== "up" && action !== "down") return { ok: false, message: "Unknown vote." };
  if (!/^[a-f0-9]{16}$/.test(String(reportId))) return { ok: false, message: "Dispatch not found." };
  const report = await env.DB.prepare("SELECT * FROM ureport_reports WHERE id = ? AND hidden = 0").bind(reportId).first();
  if (!report) return { ok: false, message: "Dispatch not found." };
  if (await overLimit(env, "vote:" + voterId, VOTE_LIMIT, REPORT_WINDOW_MS)) {
    return { ok: false, message: "You're voting quickly. Please slow down a little." };
  }
  const prev = await env.DB.prepare("SELECT action FROM ureport_votes WHERE report_id = ? AND voter_id = ?").bind(reportId, String(voterId)).first();
  if (prev && prev.action === action) return { ok: false, message: "Vote already recorded.", report };
  const t = nowIso();
  let dUp = 0, dDown = 0, dScore = 0;
  if (!prev) {
    if (action === "up") { dUp = 1; dScore = 1; } else { dDown = 1; dScore = -1; }
  } else if (action === "up") { dUp = 1; dDown = -1; dScore = 2; }
  else { dUp = -1; dDown = 1; dScore = -2; }
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO ureport_votes (report_id, voter_id, action, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(report_id, voter_id) DO UPDATE SET action = excluded.action, updated_at = excluded.updated_at"
    ).bind(reportId, String(voterId), action, t),
    env.DB.prepare("UPDATE ureport_reports SET ups = ups + ?, downs = downs + ?, score = score + ? WHERE id = ?").bind(dUp, dDown, dScore, reportId),
    env.DB.prepare("UPDATE ureport_reporters SET score = score + ?, updated_at = ? WHERE reporter_id = ?").bind(dScore, t, report.reporter_id),
  ]);
  const fresh = await env.DB.prepare("SELECT * FROM ureport_reports WHERE id = ?").bind(reportId).first();
  const author = await getReporter(env, report.reporter_id);
  return { ok: true, report: fresh || report, authorScore: author ? author.score : 0, changed: !!prev };
}

// ---------- Telegram commands ----------

async function setPending(env, reporterId, name, tag) {
  await ensureReporter(env, reporterId, name, "telegram");
  await env.DB.prepare("UPDATE ureport_reporters SET pending_tag = ?, updated_at = ? WHERE reporter_id = ?").bind(tag, nowIso(), String(reporterId)).run();
}

async function publishTelegramReport(env, chatId, from, tag, body) {
  const result = await fileReport(env, String(from.id), from.first_name || "Citizen", tag, body, "telegram");
  if (!result.ok) {
    if (!result.limited && !cleanText(body, 5)) await setPending(env, from.id, from.first_name, tag);
    return tgSend(env, chatId, escHtml(result.error) + (result.limited ? "" : "\nUsage: <code>/" + tag + " Your headline, link, or news</code>"));
  }
  return tgSend(env, chatId, dispatchText(result.report, result.reporter), voteKeyboard(result.report.id));
}

// Returns true if the command was a uReport command and was handled.
export async function handleUreportCommand(env, chatId, from, text, cmd) {
  if (!UREPORT_COMMANDS.has(cmd)) return false;
  const reporterId = String(from.id);
  if (cmd === "/ureport" || cmd === "/ireport") {
    const tag = cmd === "/ireport" ? "ireport" : "ureport";
    const body = text.replace(/^\/\S+\s*/, "").trim();
    if (!body) {
      await setPending(env, reporterId, from.first_name, tag);
      await tgSend(env, chatId,
        "📝 <b>" + (tag === "ireport" ? "iReport" : "uReport") + "</b>\nSend your headline, link, or news as your next message, or use:\n<code>" + cmd + " Your headline, link, or news</code>");
      return true;
    }
    await publishTelegramReport(env, chatId, from, tag, body);
    return true;
  }
  // Any other uReport command cancels a pending report prompt.
  await clearPending(env, reporterId);
  if (cmd === "/status") {
    const r = (await getReporter(env, reporterId)) || { name: from.first_name || "Citizen", reports: 0, score: 0 };
    await tgSend(env, chatId,
      "📊 <b>" + escHtml(r.name || from.first_name || "Citizen") + "</b>\nRank: " + reporterRank(r) +
      "\nReports Filed: " + (Number(r.reports) || 0) + "\nCommunity Score: " + (Number(r.score) || 0) +
      '\n\n<a href="' + LIVE_HUB + '">View on live hub</a>');
    return true;
  }
  if (cmd === "/quiz") {
    const i = Math.floor(Math.random() * QUIZZES.length);
    const quiz = QUIZZES[i];
    const kb = { inline_keyboard: quiz.options.map((opt, j) => [{ text: opt, callback_data: "uq:" + i + ":" + j }]) };
    await tgSend(env, chatId, "❓ <b>Quiz:</b> " + escHtml(quiz.q), kb);
    return true;
  }
  if (cmd === "/fact") {
    const fact = FACTS[Math.floor(Math.random() * FACTS.length)];
    await tgSend(env, chatId, "💡 <b>Guam Fact</b>\n\n" + escHtml(fact));
    return true;
  }
  // /hub, /live, /web
  await tgSend(env, chatId, '🌐 <b>Live uReport Hub</b>\n\nView the full feed, ranks, and tools here:\n<a href="' + LIVE_HUB + '">' + LIVE_HUB + "</a>");
  return true;
}

async function clearPending(env, reporterId) {
  const r = await getReporter(env, reporterId);
  if (r && r.pending_tag) {
    await env.DB.prepare("UPDATE ureport_reporters SET pending_tag = NULL WHERE reporter_id = ?").bind(String(reporterId)).run();
  }
}

// Plain text after "/ureport" with no body becomes the report. Returns true if consumed.
export async function handleUreportPendingText(env, chatId, from, text) {
  if (!text || text.startsWith("/")) {
    if (text && text.startsWith("/")) await clearPending(env, from.id);
    return false;
  }
  const r = await getReporter(env, from.id);
  if (!r || !r.pending_tag) return false;
  await publishTelegramReport(env, chatId, from, r.pending_tag, text);
  return true;
}

// Returns true if the callback belonged to uReport.
export async function handleUreportCallback(cb, env) {
  const data = String(cb.data || "");
  if (data.startsWith("uq:")) {
    const parts = data.split(":");
    const quiz = QUIZZES[parseInt(parts[1], 10)];
    const choice = parseInt(parts[2], 10);
    if (!quiz) { await tgAnswer(env, cb.id, "Quiz expired. Send /quiz for a new one."); return true; }
    const correct = choice === quiz.correct;
    await tgAnswer(env, cb.id, correct ? "Correct!" : "Try again next time!");
    if (cb.message) {
      const feedback = correct
        ? "✅ Correct! " + escHtml(quiz.explain)
        : "❌ Not quite. The answer is " + escHtml(quiz.options[quiz.correct]) + ". " + escHtml(quiz.explain);
      await tgCall(env, "editMessageText", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: feedback, parse_mode: "HTML" });
    }
    return true;
  }
  if (data.startsWith("ur:")) {
    const parts = data.split(":");
    const action = parts[1];
    const reportId = parts[2] || "";
    const result = await applyVote(env, reportId, "tg:" + cb.from.id, action);
    if (!result.ok) { await tgAnswer(env, cb.id, result.message || "Vote not applied."); return true; }
    if (cb.message && cb.message.chat) {
      const author = (await getReporter(env, result.report.reporter_id)) || { reports: 0, score: 0 };
      await tgCall(env, "editMessageText", {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        text: dispatchText(result.report, author),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: voteKeyboard(result.report.id),
      });
    }
    await tgAnswer(env, cb.id, (action === "up" ? "Marked Credible 👍" : "Marked Unverified 👎") + " Score: " + result.report.score);
    return true;
  }
  return false;
}

// ---------- Web hub JSON API ----------

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allow = origin === HUB_ORIGIN ? origin : HUB_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(request) },
  });
}

async function readJson(request) {
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > 8192) return null;
  try {
    const text = await request.text();
    if (text.length > 8192) return null;
    const data = JSON.parse(text || "{}");
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

// Web reporter ids: 3-40 chars of letters, digits, _ or - ; never all digits (those are Telegram ids).
function cleanWebId(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (!s) return "";
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(s)) return null;
  if (/^\d+$/.test(s)) return null;
  return s;
}

function publicReporter(r, fallbackId) {
  return {
    id: r ? r.reporter_id : fallbackId,
    name: r ? r.name : "Citizen",
    handle: r ? r.handle || "" : "",
    reports: r ? Number(r.reports) || 0 : 0,
    score: r ? Number(r.score) || 0 : 0,
  };
}

export async function handleUreportApi(request, env, url) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
  const path = url.pathname.replace(/\/+$/, "");
  try {
    if (path === "/api/feed" && request.method === "GET") {
      const rows = await env.DB.prepare(
        "SELECT r.id, r.reporter_id, r.tag, r.body, r.author_name, r.score, r.created_at, p.reports AS author_reports, p.score AS author_score " +
        "FROM ureport_reports r LEFT JOIN ureport_reporters p ON p.reporter_id = r.reporter_id " +
        "WHERE r.hidden = 0 ORDER BY r.created_at DESC LIMIT ?"
      ).bind(FEED_LIMIT).all();
      const dispatches = (rows.results || []).map((d) => ({
        id: d.id,
        tag: d.tag,
        body: d.body,
        authorId: d.reporter_id,
        authorName: d.author_name,
        rank: reporterRank({ reports: d.author_reports, score: d.author_score }),
        score: Number(d.score) || 0,
        createdAt: d.created_at,
      }));
      return json(request, { ok: true, dispatches });
    }

    if (path === "/api/status" && request.method === "GET") {
      const id = String(url.searchParams.get("id") || "").trim().slice(0, 40);
      if (!id) return json(request, { ok: false, error: "Enter a Reporter ID." }, 400);
      const r = await getReporter(env, id);
      if (!r) return json(request, { ok: false, error: "No reporter found with that ID yet." }, 404);
      return json(request, { ok: true, user: publicReporter(r, id), rank: reporterRank(r) });
    }

    if (request.method !== "POST") return json(request, { ok: false, error: "Method not allowed" }, 405);
    const body = await readJson(request);
    if (!body) return json(request, { ok: false, error: "Invalid JSON body." }, 400);
    const ck = await clientKey(request);

    if (path === "/api/signup") {
      const name = cleanText(body.name, MAX_NAME);
      if (!name) return json(request, { ok: false, error: "Please enter a display name." }, 400);
      const wanted = cleanWebId(body.id);
      if (wanted === null) return json(request, { ok: false, error: "Custom ID must be 3-40 letters, numbers, _ or -, and not all numbers." }, 400);
      if (await overLimit(env, "webw:" + ck, WEB_IP_WRITE_LIMIT, WEB_IP_REPORT_WINDOW_MS)) {
        return json(request, { ok: false, error: "Too many requests. Please try again later." }, 429);
      }
      const id = wanted || "web_" + newId().slice(0, 10);
      const handle = cleanText(body.handle, 40).replace(/^@/, "") || null;
      const existing = await getReporter(env, id);
      if (existing && wanted) {
        // Existing web profile: return it as-is rather than letting anyone rename it.
        if (existing.source !== "web") return json(request, { ok: false, error: "That ID is not available." }, 409);
        return json(request, { ok: true, user: publicReporter(existing, id), rank: reporterRank(existing) });
      }
      const t = nowIso();
      await env.DB.prepare(
        "INSERT OR IGNORE INTO ureport_reporters (reporter_id, name, handle, source, created_at, updated_at) VALUES (?, ?, ?, 'web', ?, ?)"
      ).bind(id, name, handle, t, t).run();
      const r = await getReporter(env, id);
      return json(request, { ok: true, user: publicReporter(r, id), rank: reporterRank(r || {}) });
    }

    if (path === "/api/report") {
      const name = cleanText(body.name, MAX_NAME) || "Citizen";
      let id = cleanWebId(body.userId);
      if (!id) id = "web_" + name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "guest";
      const existing = await getReporter(env, id);
      if (existing && existing.source !== "web") return json(request, { ok: false, error: "That reporter ID belongs to a Telegram user." }, 403);
      if (await overLimit(env, "webr:" + ck, WEB_IP_REPORT_LIMIT, WEB_IP_REPORT_WINDOW_MS)) {
        return json(request, { ok: false, error: "Too many reports from this connection. Please try again later." }, 429);
      }
      const result = await fileReport(env, id, name, body.tag, body.body, "web");
      if (!result.ok) return json(request, { ok: false, error: result.error }, result.limited ? 429 : 400);
      return json(request, { ok: true, dispatch: { id: result.report.id, tag: result.report.tag }, user: publicReporter(result.reporter, id), rank: reporterRank(result.reporter) });
    }

    if (path === "/api/vote") {
      const action = String(body.action || "");
      let voter = cleanWebId(body.voterId) || "web_guest";
      if (await overLimit(env, "webw:" + ck, WEB_IP_WRITE_LIMIT, WEB_IP_REPORT_WINDOW_MS)) {
        return json(request, { ok: false, message: "Too many requests. Please try again later." }, 429);
      }
      const result = await applyVote(env, String(body.dispatchId || ""), "web:" + voter + ":" + ck, action);
      if (!result.ok) return json(request, { ok: false, message: result.message || "Vote not applied." }, 200);
      return json(request, { ok: true, score: result.report.score, authorScore: result.authorScore });
    }

    return json(request, { ok: false, error: "Not found" }, 404);
  } catch (e) {
    console.error("uReport API error", e && e.message);
    return json(request, { ok: false, error: "Something went wrong. Please try again." }, 500);
  }
}
