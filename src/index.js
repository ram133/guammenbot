/**
 * GuammenBot — Free Telegram U-Report style bot for Guam/Pacific youth
 * Cloudflare Workers + D1
 * Features: polls, trivia, referrals, streaks + freezes with UI, viral tracking, shop funnel
 * Prime directive: free resources only.
 */

const GAMES = {
  trivia: [
    { q: "What is the capital of Guam?", a: ["Hagåtña", "Tumon", "Dededo", "Agana Heights"], correct: 0 },
    { q: "Guam is a territory of which country?", a: ["USA", "Japan", "Philippines", "Spain"], correct: 0 },
    { q: "What is the traditional Chamorro greeting?", a: ["Håfa Adai", "Aloha", "Kia Ora", "Bula"], correct: 0 },
  ],
};

const POLLS = [
  { id: "cost_of_living", question: "Biggest cost-of-living pressure on Guam right now?", options: ["Housing / rent", "Groceries & food", "Utilities & power", "Transportation", "Other"] },
  { id: "jobs_youth", question: "What would help young people find better jobs on Guam?", options: ["More local training", "Remote work opportunities", "Entrepreneurship support", "Better wages", "Other"] },
  { id: "typhoon_prep", question: "How prepared do you feel for the next typhoon?", options: ["Very prepared", "Somewhat prepared", "Not very prepared", "Need more info", "Other"] },
  { id: "mental_health", question: "How easy is it to access mental health support for youth on Guam?", options: ["Easy", "Okay", "Difficult", "Very difficult", "Not sure"] },
  { id: "chamorro_language", question: "How important is preserving the Chamorro language to you?", options: ["Extremely important", "Important", "Somewhat", "Not a priority", "Other"] },
];

export default {
  async fetch(request, env) {
    if (request.method === "GET") return new Response("GuammenBot running.", { status: 200 });
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) return new Response("Unauthorized", { status: 401 });
    try {
      const update = await request.json();
      await handleUpdate(update, env);
      return new Response("OK");
    } catch (e) {
      console.error(e);
      return new Response("Error", { status: 500 });
    }
  },
};

async function tg(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!data.ok) console.error("TG error", method, data);
  return data;
}

async function sendMessage(env, chatId, text, extra = {}) {
  return tg(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });
}

async function sendPoll(env, chatId, question, options) {
  return tg(env, "sendPoll", { chat_id: chatId, question, options, is_anonymous: false });
}

async function answerCallback(env, id, text = "") {
  return tg(env, "answerCallbackQuery", { callback_query_id: id, text });
}

async function getUser(env, userId) {
  const { results } = await env.DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(userId).all();
  return results[0] || null;
}

async function upsertUser(env, user, referralCode = null) {
  const existing = await getUser(env, user.id);
  if (!existing) {
    const code = "GUAM" + String(user.id).slice(-6) + Math.random().toString(36).slice(2, 5).toUpperCase();
    let referredBy = null;
    if (referralCode) {
      const { results } = await env.DB.prepare("SELECT user_id FROM users WHERE referral_code = ?").bind(referralCode.toUpperCase()).all();
      if (results[0] && results[0].user_id !== user.id) referredBy = results[0].user_id;
    }
    await env.DB.prepare(`INSERT INTO users (user_id, username, first_name, join_date, referral_code, referred_by, current_step) VALUES (?, ?, ?, datetime('now'), ?, ?, 'onboarding_age')`).bind(user.id, user.username || null, user.first_name || null, code, referredBy).run();
  }
  return getUser(env, user.id);
}

async function updateStreak(env, userId) {
  const user = await getUser(env, userId);
  if (!user) return 0;
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  let streak = user.current_streak || 0;
  let freezes = user.streak_freezes || 0;
  if (user.last_streak_date === today) return streak;
  if (user.last_streak_date === yesterday) {
    streak += 1;
  } else if (freezes > 0) {
    freezes -= 1;
    streak += 1;
    await env.DB.prepare("UPDATE users SET streak_freezes = ? WHERE user_id = ?").bind(freezes, userId).run();
  } else {
    streak = 1;
  }
  await env.DB.prepare("UPDATE users SET current_streak = ?, last_streak_date = ? WHERE user_id = ?").bind(streak, today, userId).run();
  let bonus = 0;
  if (streak === 3) bonus = 2;
  if (streak === 7) bonus = 5;
  if (streak === 14) bonus = 10;
  if (streak % 30 === 0 && streak > 0) bonus = 20;
  if (bonus > 0) await addPoints(env, userId, bonus);
  return streak;
}

async function addPoints(env, userId, amount) {
  const user = await getUser(env, userId);
  if (!user || user.frozen) return false;
  const today = new Date().toISOString().slice(0, 10);
  let daily = user.daily_points || 0;
  if (user.daily_points_date !== today) daily = 0;
  const allowed = Math.max(0, Math.min(amount, 15 - daily));
  if (allowed <= 0) return false;
  await env.DB.prepare(`UPDATE users SET points = points + ?, daily_points = ?, daily_points_date = ?, last_activity = datetime('now') WHERE user_id = ?`).bind(allowed, daily + allowed, today, userId).run();
  return true;
}

async function handleUpdate(update, env) {
  if (update.callback_query) return handleCallback(update.callback_query, env);
  const msg = update.message;
  if (!msg?.from) return;
  const user = msg.from;
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();
  let dbUser = await getUser(env, user.id);
  const startMatch = text.match(/^\/start(?:\s+(.+))?$/i);
  if (!dbUser || startMatch) {
    const refCode = startMatch ? startMatch[1] : null;
    dbUser = await upsertUser(env, user, refCode);
    await sendMessage(env, chatId, `Håfa Adai ${user.first_name || "friend"}! 👋\n\nWelcome to <b>GuammenBot</b>.\nAnswer polls, play trivia, build streaks, earn points, redeem for Digital Factory credit.\n\nLet's set you up.`);
    return startOnboarding(env, chatId, dbUser);
  }
  if (text.startsWith("/")) return handleCommand(env, chatId, user, text, dbUser);
  if (!dbUser.onboarding_complete) return handleOnboardingReply(env, chatId, user, text, dbUser);
  await sendMessage(env, chatId, "Use /help, /polls, or /game.");
}

async function startOnboarding(env, chatId, dbUser) {
  await sendMessage(env, chatId, "1/4 — Age range?", {
    reply_markup: { inline_keyboard: [
      [{ text: "Under 18", callback_data: "age:under18" }],
      [{ text: "18–24", callback_data: "age:18-24" }],
      [{ text: "25–34", callback_data: "age:25-34" }],
      [{ text: "35+", callback_data: "age:35+" }],
      [{ text: "Prefer not to say", callback_data: "age:prefer_not" }],
    ]},
  });
  await env.DB.prepare("UPDATE users SET current_step = 'onboarding_age' WHERE user_id = ?").bind(dbUser.user_id).run();
}

async function handleCallback(cb, env) {
  const data = cb.data || "";
  const chatId = cb.message.chat.id;
  const userId = cb.from.id;
  await answerCallback(env, cb.id);
  if (data.startsWith("age:")) {
    await env.DB.prepare("UPDATE users SET age_range = ?, current_step = 'onboarding_village' WHERE user_id = ?").bind(data.split(":")[1], userId).run();
    await sendMessage(env, chatId, "2/4 — Village or island? (reply with text)");
  } else if (data.startsWith("gender:")) {
    await env.DB.prepare("UPDATE users SET gender = ?, current_step = 'onboarding_lang' WHERE user_id = ?").bind(data.split(":")[1], userId).run();
    await sendMessage(env, chatId, "4/4 — Language?", {
      reply_markup: { inline_keyboard: [
        [{ text: "English", callback_data: "lang:en" }],
        [{ text: "Chamorro", callback_data: "lang:ch" }],
        [{ text: "Both", callback_data: "lang:both" }],
      ]},
    });
  } else if (data.startsWith("lang:")) {
    await env.DB.prepare("UPDATE users SET language = ?, onboarding_complete = 1, current_step = 'done', points = points + 5 WHERE user_id = ?").bind(data.split(":")[1], userId).run();
    const u = await getUser(env, userId);
    await sendMessage(env, chatId, `✅ Onboarding done! +5 points.\nReferral: <code>${u.referral_code}</code>\nTry /polls, /game, or /freeze.`);
  } else if (data.startsWith("trivia:")) {
    const parts = data.split(":");
    const choice = parseInt(parts[1], 10);
    const correct = parseInt(parts[2], 10);
    const right = choice === correct;
    if (right) {
      await addPoints(env, userId, 2);
      await updateStreak(env, userId);
    }
    await sendMessage(env, chatId, right ? "✅ Correct! +2 points. Streak updated!" : "❌ Not quite. Try another /game!");
  } else if (data === "buy_freeze") {
    const u = await getUser(env, userId);
    if (!u || (u.points || 0) < 5 || (u.streak_freezes || 0) >= 3) {
      await sendMessage(env, chatId, "Cannot buy freeze right now.");
      return;
    }
    await env.DB.prepare("UPDATE users SET points = points - 5, streak_freezes = streak_freezes + 1 WHERE user_id = ?").bind(userId).run();
    const updated = await getUser(env, userId);
    await sendMessage(env, chatId, `✅ Freeze purchased!\nFreezes: <b>${updated.streak_freezes}/3</b>\nPoints left: ${updated.points}`);
  }
}

async function handleOnboardingReply(env, chatId, user, text, dbUser) {
  if (dbUser.current_step === "onboarding_village") {
    await env.DB.prepare("UPDATE users SET village = ?, current_step = 'onboarding_gender' WHERE user_id = ?").bind(text.slice(0, 80), user.id).run();
    await sendMessage(env, chatId, "3/4 — Gender (optional)", {
      reply_markup: { inline_keyboard: [
        [{ text: "Male", callback_data: "gender:male" }],
        [{ text: "Female", callback_data: "gender:female" }],
        [{ text: "Prefer not to say", callback_data: "gender:prefer_not" }],
      ]},
    });
  }
}

async function handleCommand(env, chatId, user, text, dbUser) {
  const cmd = text.split(" ")[0].toLowerCase();
  switch (cmd) {
    case "/points":
    case "/balance":
      await sendMessage(env, chatId, `📊 Balance: <b>${dbUser.points}</b> points\nPolls: ${dbUser.polls_completed}\nStreak: ${dbUser.current_streak || 0} days\nFreezes: ${dbUser.streak_freezes || 0}/3\nTrust: ${dbUser.trust_score}\nReferral: <code>${dbUser.referral_code}</code>\n\n1 point = $1 Digital Factory credit.\nUse /freeze to buy streak protection.`);
      break;
    case "/rewards":
    case "/redeem":
      return handleRedeem(env, chatId, user, dbUser, text);
    case "/myrewards":
      return showMyRewards(env, chatId, user.id);
    case "/polls":
    case "/poll":
      return sendRotatingPoll(env, chatId, dbUser);
    case "/game":
    case "/trivia":
      return startTrivia(env, chatId, dbUser);
    case "/freeze":
      const freezes = dbUser.streak_freezes || 0;
      const canBuy = (dbUser.points || 0) >= 5 && freezes < 3;
      await sendMessage(env, chatId,
        `<b>Streak Freeze</b>\n\nCurrent freezes: <b>${freezes}/3</b>\nCost: 5 points each\n\nA freeze protects your streak if you miss a day.`,
        {
          reply_markup: {
            inline_keyboard: canBuy
              ? [[{ text: "Buy Freeze (−5 pts)", callback_data: "buy_freeze" }]]
              : [[{ text: freezes >= 3 ? "Max freezes reached" : "Need 5 points", callback_data: "noop" }]],
          },
        }
      );
      break;
    case "/refer":
    case "/referral":
      await sendMessage(env, chatId, `Your referral code: <code>${dbUser.referral_code}</code>\nDirect: t.me/guammenbot?start=${dbUser.referral_code}\nSocial: /share`);
      break;
    case "/share":
      const shareText = `Join GuammenBot! Polls + trivia + streaks → points → Digital Factory credit.\nCode: ${dbUser.referral_code}\nt.me/guammenbot?start=${dbUser.referral_code}`;
      await sendMessage(env, chatId, `Post this:\n\n<code>${shareText}</code>`);
      break;
    case "/shop":
    case "/digitalfactory":
      await sendMessage(env, chatId, `<b>Digital Factory</b>\nRedeem points as $1 credit with /rewards.\nKeep your streak for more offers!`);
      break;
    case "/viral":
    case "/kfactor":
      const stats = await calculateViralCoefficient(env);
      await sendMessage(env, chatId, `<b>Viral Coefficient</b>\nUsers: ${stats.totalUsers}\nReferrals: ${stats.totalReferrals}\nK-factor: <b>${stats.k}</b>`);
      break;
    case "/help":
      await sendMessage(env, chatId, "<b>GuammenBot</b>\n/start /points /polls /game /freeze /rewards /refer /share /viral /shop /help\n\nBuild streaks, buy freezes, earn points, redeem for Digital Factory credit.");
      break;
    default:
      await sendMessage(env, chatId, "Unknown. Try /help");
  }
}

async function startTrivia(env, chatId, dbUser) {
  if (!dbUser.onboarding_complete) return sendMessage(env, chatId, "Finish /start first.");
  const q = GAMES.trivia[Math.floor(Math.random() * GAMES.trivia.length)];
  await sendMessage(env, chatId, `<b>Guam Trivia</b>\n\n${q.q}`, {
    reply_markup: { inline_keyboard: q.a.map((opt, i) => [{ text: opt, callback_data: `trivia:${i}:${q.correct}` }]) },
  });
}

async function sendRotatingPoll(env, chatId, dbUser) {
  if (!dbUser.onboarding_complete) return sendMessage(env, chatId, "Finish /start first.");
  if (dbUser.last_poll_time && Date.now() - new Date(dbUser.last_poll_time).getTime() < 4 * 3600 * 1000) {
    return sendMessage(env, chatId, "Wait ~4 hours between polls.");
  }
  const poll = POLLS[dbUser.polls_completed % POLLS.length];
  await sendPoll(env, chatId, poll.question, poll.options);
  await addPoints(env, dbUser.user_id, 1);
  await updateStreak(env, dbUser.user_id);
  await env.DB.prepare(`UPDATE users SET polls_completed = polls_completed + 1, last_poll_time = datetime('now'), trust_score = MIN(100, trust_score + 1) WHERE user_id = ?`).bind(dbUser.user_id).run();
  if (dbUser.referred_by && dbUser.polls_completed + 1 === 3) {
    await addPoints(env, dbUser.referred_by, 10);
    await env.DB.prepare(`INSERT INTO referral_events (referrer_id, referred_id, type, points_awarded, created_at) VALUES (?, ?, 'direct', 10, datetime('now'))`).bind(dbUser.referred_by, dbUser.user_id).run();
    try { await sendMessage(env, dbUser.referred_by, "🎉 Referral bonus! +10 points."); } catch {}
  }
  await sendMessage(env, chatId, "+1 point. Streak updated. Check /points or /freeze");
}

async function handleRedeem(env, chatId, user, dbUser, text) {
  if (dbUser.frozen) return sendMessage(env, chatId, "Account frozen.");
  if (dbUser.polls_completed < 5) return sendMessage(env, chatId, `Need 5 polls first. You have ${dbUser.polls_completed}.`);
  const amount = parseInt(text.split(" ")[1], 10);
  if (!amount || amount < 5) return sendMessage(env, chatId, `Balance: ${dbUser.points}\nUse /redeem 10 (min 5).`);
  if (amount > dbUser.points) return sendMessage(env, chatId, `Not enough points (${dbUser.points}).`);
  const code = "DF-GUAM-" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const expires = new Date(Date.now() + 90 * 86400000).toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO redemptions (user_id, points_spent, code, dollar_value, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'pending', ?, datetime('now'))").bind(user.id, amount, code, amount, expires),
    env.DB.prepare("UPDATE users SET points = points - ? WHERE user_id = ?").bind(amount, user.id),
  ]);
  await sendMessage(env, chatId, `✅ Code: <code>${code}</code>\nValue: $${amount}\nExpires in 90 days.`);
  await notifyAdmins(env, `Redemption: ${code} $${amount} by ${user.id}`);
}

async function showMyRewards(env, chatId, userId) {
  const { results } = await env.DB.prepare("SELECT code, points_spent, status FROM redemptions WHERE user_id = ? ORDER BY created_at DESC LIMIT 8").bind(userId).all();
  if (!results.length) return sendMessage(env, chatId, "No redemptions yet.");
  let msg = "<b>Your codes</b>\n";
  results.forEach(r => msg += `• <code>${r.code}</code> $${r.points_spent} (${r.status})\n`);
  await sendMessage(env, chatId, msg);
}

async function calculateViralCoefficient(env) {
  const { results: users } = await env.DB.prepare("SELECT COUNT(*) as total FROM users WHERE onboarding_complete = 1").all();
  const totalUsers = users[0]?.total || 0;
  const { results: refs } = await env.DB.prepare("SELECT COUNT(*) as total_refs FROM referral_events").all();
  const totalReferrals = refs[0]?.total_refs || 0;
  const k = totalUsers > 0 ? totalReferrals / totalUsers : 0;
  await env.DB.prepare(`INSERT INTO viral_metrics (calculated_at, total_users, total_referrals, viral_coefficient) VALUES (datetime('now'), ?, ?, ?)`).bind(totalUsers, totalReferrals, k).run();
  return { totalUsers, totalReferrals, k: k.toFixed(2) };
}

async function notifyAdmins(env, text) {
  if (!env.ADMIN_IDS) return;
  for (const id of env.ADMIN_IDS.split(",").map(s => s.trim()).filter(Boolean)) {
    try { await sendMessage(env, id, "🔔 " + text); } catch {}
  }
}
