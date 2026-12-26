/**
 * GuammenBot — Free Telegram U-Report style bot for Guam/Pacific youth
 * Cloudflare Workers + D1
 * MVP: onboarding, points, sample poll, Digital Factory redemption
 */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Simple health check / webhook registration helper
    if (request.method === "GET") {
      if (url.pathname === "/setup-webhook") {
        return setupWebhook(env);
      }
      return new Response("GuammenBot is running. Set webhook to this URL.", { status: 200 });
    }

    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    // Optional secret token check
    const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }

    try {
      const update = await request.json();
      await handleUpdate(update, env);
      return new Response("OK", { status: 200 });
    } catch (e) {
      console.error("Error handling update:", e);
      return new Response("Error", { status: 500 });
    }
  },
};

// ─── Telegram helpers ─────────────────────────────────────────────────

async function tg(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) console.error("TG API error:", method, data);
  return data;
}

async function sendMessage(env, chatId, text, extra = {}) {
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...extra,
  });
}

async function sendPoll(env, chatId, question, options, extra = {}) {
  return tg(env, "sendPoll", {
    chat_id: chatId,
    question,
    options,
    is_anonymous: false,
    allows_multiple_answers: false,
    ...extra,
  });
}

async function answerCallback(env, callbackId, text = "") {
  return tg(env, "answerCallbackQuery", {
    callback_query_id: callbackId,
    text,
  });
}

// ─── DB helpers ──────────────────────────────────────────────────

async function getUser(env, userId) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM users WHERE user_id = ?"
  ).bind(userId).all();
  return results[0] || null;
}

async function upsertUser(env, user, fields = {}) {
  const existing = await getUser(env, user.id);
  if (!existing) {
    const code = generateReferralCode(user.id);
    await env.DB.prepare(`
      INSERT INTO users (user_id, username, first_name, join_date, referral_code, current_step)
      VALUES (?, ?, ?, datetime('now'), ?, 'onboarding_age')
    `).bind(user.id, user.username || null, user.first_name || null, code).run();
  } else {
    const sets = [];
    const binds = [];
    for (const [k, v] of Object.entries(fields)) {
      sets.push(`${k} = ?`);
      binds.push(v);
    }
    if (sets.length) {
      binds.push(user.id);
      await env.DB.prepare(`UPDATE users SET ${sets.join(", ")} WHERE user_id = ?`).bind(...binds).run();
    }
  }
  return getUser(env, user.id);
}

async function addPoints(env, userId, amount, reason = "poll") {
  const user = await getUser(env, userId);
  if (!user || user.frozen) return false;

  // Daily cap 15 points
  const today = new Date().toISOString().slice(0, 10);
  let daily = user.daily_points || 0;
  if (user.daily_points_date !== today) daily = 0;
  if (daily + amount > 15) amount = Math.max(0, 15 - daily);

  if (amount <= 0) return false;

  await env.DB.prepare(`
    UPDATE users
    SET points = points + ?,
        daily_points = ?,
        daily_points_date = ?,
        last_activity = datetime('now')
    WHERE user_id = ?
  `).bind(amount, daily + amount, today, userId).run();

  return true;
}

// ─── Main update handler ───────────────────────────────────────────────

async function handleUpdate(update, env) {
  if (update.callback_query) {
    await handleCallback(update.callback_query, env);
    return;
  }

  const msg = update.message;
  if (!msg || !msg.from) return;

  const user = msg.from;
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();

  let dbUser = await getUser(env, user.id);

  // First contact or /start
  if (!dbUser || text === "/start") {
    dbUser = await upsertUser(env, user);
    await sendMessage(env, chatId, welcomeText(user.first_name));
    await startOnboarding(env, chatId, dbUser);
    return;
  }

  // Commands
  if (text.startsWith("/")) {
    await handleCommand(env, chatId, user, text, dbUser);
    return;
  }

  // Onboarding free-text replies
  if (!dbUser.onboarding_complete && dbUser.current_step) {
    await handleOnboardingReply(env, chatId, user, text, dbUser);
    return;
  }

  // Default
  await sendMessage(env, chatId, "Use /help to see what I can do, or /polls for the latest question.");
}

// ─── Onboarding ─────────────────────────────────────────────────────

function welcomeText(name) {
  return `Håfa Adai ${name || "friend"}! 👋\n\nWelcome to <b>GuammenBot</b> — your voice for Guam & Pacific youth.\n\nAnswer short polls, earn points, and redeem them as $1 credit toward Digital Factory products.\n\nLet's get you set up (takes under 1 minute).`;
}

async function startOnboarding(env, chatId, dbUser) {
  await sendMessage(env, chatId, "1/4 — What is your age range?", {
    reply_markup: {
      inline_keyboard: [
        [{ text: "Under 18", callback_data: "age:under18" }],
        [{ text: "18–24", callback_data: "age:18-24" }],
        [{ text: "25–34", callback_data: "age:25-34" }],
        [{ text: "35+", callback_data: "age:35+" }],
        [{ text: "Prefer not to say", callback_data: "age:prefer_not" }],
      ],
    },
  });
  await env.DB.prepare("UPDATE users SET current_step = 'onboarding_age' WHERE user_id = ?")
    .bind(dbUser.user_id).run();
}

async function handleCallback(cb, env) {
  const data = cb.data || "";
  const chatId = cb.message.chat.id;
  const userId = cb.from.id;

  await answerCallback(env, cb.id);

  if (data.startsWith("age:")) {
    const age = data.split(":")[1];
    await env.DB.prepare("UPDATE users SET age_range = ?, current_step = 'onboarding_village' WHERE user_id = ?")
      .bind(age, userId).run();
    await sendMessage(env, chatId, "2/4 — Which village or island do you live in?\n\nReply with the name (e.g. Tumon, Dededo, Saipan, or type “Other”).");
  } else if (data.startsWith("gender:")) {
    const gender = data.split(":")[1];
    await env.DB.prepare("UPDATE users SET gender = ?, current_step = 'onboarding_lang' WHERE user_id = ?")
      .bind(gender, userId).run();
    await sendMessage(env, chatId, "4/4 — Preferred language?", {
      reply_markup: {
        inline_keyboard: [
          [{ text: "English", callback_data: "lang:en" }],
          [{ text: "Chamorro", callback_data: "lang:ch" }],
          [{ text: "Both", callback_data: "lang:both" }],
        ],
      },
    });
  } else if (data.startsWith("lang:")) {
    const lang = data.split(":")[1];
    await env.DB.prepare(`
      UPDATE users
      SET language = ?, onboarding_complete = 1, current_step = 'done', points = points + 5
      WHERE user_id = ?
    `).bind(lang, userId).run();

    await sendMessage(env, chatId, 
      "✅ Onboarding complete! +5 points awarded.\n\n" +
      "You can now earn more points by answering polls.\n\n" +
      "Try /polls for a sample question or /points to check your balance."
    );
  }
}

async function handleOnboardingReply(env, chatId, user, text, dbUser) {
  if (dbUser.current_step === "onboarding_village") {
    await env.DB.prepare("UPDATE users SET village = ?, current_step = 'onboarding_gender' WHERE user_id = ?")
      .bind(text.slice(0, 80), user.id).run();
    await sendMessage(env, chatId, "3/4 — Gender (optional)", {
      reply_markup: {
        inline_keyboard: [
          [{ text: "Male", callback_data: "gender:male" }],
          [{ text: "Female", callback_data: "gender:female" }],
          [{ text: "Other / Prefer not to say", callback_data: "gender:prefer_not" }],
        ],
      },
    });
  }
}

// ─── Commands ───────────────────────────────────────────────────────

async function handleCommand(env, chatId, user, text, dbUser) {
  const cmd = text.split(" ")[0].toLowerCase();

  switch (cmd) {
    case "/points":
    case "/balance":
      await sendMessage(env, chatId, 
        `📊 <b>Your Points</b>\n\n` +
        `Balance: <b>${dbUser.points}</b> points\n` +
        `Polls completed: ${dbUser.polls_completed}\n` +
        `Trust score: ${dbUser.trust_score}\n\n` +
        `1 point = $1 USD credit toward Digital Factory products.\n` +
        `Minimum 5 completed polls before first redemption.`
      );
      break;

    case "/rewards":
    case "/redeem":
      await handleRedeem(env, chatId, user, dbUser, text);
      break;

    case "/myrewards":
      await showMyRewards(env, chatId, user.id);
      break;

    case "/polls":
    case "/poll":
      await sendSamplePoll(env, chatId, dbUser);
      break;

    case "/help":
      await sendMessage(env, chatId,
        "<b>GuammenBot Help</b>\n\n" +
        "/start — Restart onboarding\n" +
        "/points — Check balance\n" +
        "/polls — Answer a sample poll (+1 point)\n" +
        "/rewards or /redeem — Redeem points for Digital Factory credit\n" +
        "/myrewards — See your redemption codes\n" +
        "/help — This message\n\n" +
        "Answer short polls on local issues and earn points for Digital Factory store credit."
      );
      break;

    case "/rank":
      await sendMessage(env, chatId, "Leaderboard coming soon. Keep answering polls!");
      break;

    default:
      await sendMessage(env, chatId, "Unknown command. Try /help");
  }
}

async function sendSamplePoll(env, chatId, dbUser) {
  if (!dbUser.onboarding_complete) {
    await sendMessage(env, chatId, "Please finish onboarding first with /start");
    return;
  }

  // Simple rate limit: 1 poll per 4 hours
  if (dbUser.last_poll_time) {
    const last = new Date(dbUser.last_poll_time);
    if (Date.now() - last.getTime() < 4 * 60 * 60 * 1000) {
      await sendMessage(env, chatId, "Please wait a few hours before the next poll. This helps keep results fair.");
      return;
    }
  }

  await sendPoll(env, chatId,
    "Sample: What is the biggest challenge for young people on Guam right now?",
    ["Cost of living / housing", "Jobs & career opportunities", "Education quality", "Mental health support", "Other"]
  );

  // Award point immediately for MVP (in production, wait for poll answer via poll_answer update)
  await addPoints(env, dbUser.user_id, 1);
  await env.DB.prepare(`
    UPDATE users
    SET polls_completed = polls_completed + 1,
        last_poll_time = datetime('now'),
        trust_score = MIN(100, trust_score + 2)
    WHERE user_id = ?
  `).bind(dbUser.user_id).run();

  await sendMessage(env, chatId, "+1 point awarded for participating! Check /points");
}

// ─── Redemption ───────────────────────────────────────────────────

async function handleRedeem(env, chatId, user, dbUser, text) {
  if (dbUser.frozen) {
    await sendMessage(env, chatId, "Your account is temporarily frozen. Contact admin if this is a mistake.");
    return;
  }

  if (dbUser.polls_completed < 5) {
    await sendMessage(env, chatId,
      `You need at least <b>5 completed polls</b> before redeeming.\n` +
      `Current: ${dbUser.polls_completed}/5`
    );
    return;
  }

  const parts = text.split(" ");
  const amount = parts.length > 1 ? parseInt(parts[1], 10) : null;

  if (!amount || amount < 5) {
    await sendMessage(env, chatId,
      `Your balance: <b>${dbUser.points}</b> points\n\n` +
      `To redeem, reply with:\n<code>/redeem 10</code>\n\n` +
      `Minimum 5 points. 1 point = $1 USD Digital Factory credit.`
    );
    return;
  }

  if (amount > dbUser.points) {
    await sendMessage(env, chatId, `Not enough points. You have ${dbUser.points}.`);
    return;
  }

  // Generate unique code
  const code = "DF-GUAM-" + Math.random().toString(36).substring(2, 8).toUpperCase();
  const expires = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();

  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO redemptions (user_id, points_spent, code, dollar_value, status, expires_at, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?, datetime('now'))
    `).bind(user.id, amount, code, amount, expires),
    env.DB.prepare("UPDATE users SET points = points - ? WHERE user_id = ?")
      .bind(amount, user.id),
  ]);

  await sendMessage(env, chatId,
    `✅ <b>Redemption code created</b>\n\n` +
    `Code: <code>${code}</code>\n` +
    `Value: $${amount} USD\n` +
    `Expires: 90 days\n\n` +
    `<b>How to use:</b>\n` +
    `1. Go to the Digital Factory store\n` +
    `2. At checkout, enter this code\n` +
    `3. Your total will be reduced by $${amount}\n\n` +
    `Keep this code safe. It is one-time use.`
  );

  // Notify admins
  await notifyAdmins(env, 
    `New redemption request\nUser: ${user.id} (@${user.username || "none"})\n` +
    `Code: ${code}\nValue: $${amount}\nPolls: ${dbUser.polls_completed}`
  );
}

async function showMyRewards(env, chatId, userId) {
  const { results } = await env.DB.prepare(
    "SELECT code, points_spent, status, expires_at, created_at FROM redemptions WHERE user_id = ? ORDER BY created_at DESC LIMIT 10"
  ).bind(userId).all();

  if (!results.length) {
    await sendMessage(env, chatId, "You have no redemptions yet. Use /rewards when ready.");
    return;
  }

  let msg = "<b>Your Redemption Codes</b>\n\n";
  for (const r of results) {
    msg += `• <code>${r.code}</code> — $${r.points_spent} (${r.status})\n`;
  }
  await sendMessage(env, chatId, msg);
}

// ─── Admin & utils ─────────────────────────────────────────────────

async function notifyAdmins(env, text) {
  if (!env.ADMIN_IDS) return;
  const ids = env.ADMIN_IDS.split(",").map(s => s.trim()).filter(Boolean);
  for (const id of ids) {
    try {
      await sendMessage(env, id, "🔔 Admin: " + text);
    } catch (e) {
      console.error("Admin notify failed for", id, e);
    }
  }
}

function generateReferralCode(userId) {
  return "GUAM" + userId.toString().slice(-6) + Math.random().toString(36).substring(2, 4).toUpperCase();
}

async function setupWebhook(env) {
  if (!env.BOT_TOKEN) return new Response("BOT_TOKEN missing", { status: 500 });
  const workerUrl = "https://YOUR_WORKER_NAME.YOUR_SUBDOMAIN.workers.dev"; // user replaces
  const body = { url: workerUrl };
  if (env.WEBHOOK_SECRET) body.secret_token = env.WEBHOOK_SECRET;

  const data = await tg(env, "setWebhook", body);
  return new Response(JSON.stringify(data, null, 2), {
    headers: { "Content-Type": "application/json" },
  });
}
