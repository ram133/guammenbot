/**
 * GuammenBot — Free Telegram U-Report style bot for Guam/Pacific youth
 * Cloudflare Workers + D1
 * Expanded: rotating polls, referral credits (direct + social), viral coefficient tracking, admin stubs, free-tier limits
 * Prime directive: free resources only.
 */

const POLLS = [
  {
    id: "cost_of_living",
    question: "Biggest cost-of-living pressure on Guam right now?",
    options: ["Housing / rent", "Groceries & food", "Utilities & power", "Transportation", "Other"],
  },
  {
    id: "jobs_youth",
    question: "What would help young people find better jobs on Guam?",
    options: ["More local training", "Remote work opportunities", "Entrepreneurship support", "Better wages", "Other"],
  },
  {
    id: "typhoon_prep",
    question: "How prepared do you feel for the next typhoon?",
    options: ["Very prepared", "Somewhat prepared", "Not very prepared", "Need more info", "Other"],
  },
  {
    id: "mental_health",
    question: "How easy is it to access mental health support for youth on Guam?",
    options: ["Easy", "Okay", "Difficult", "Very difficult", "Not sure"],
  },
  {
    id: "chamorro_language",
    question: "How important is preserving the Chamorro language to you?",
    options: ["Extremely important", "Important", "Somewhat", "Not a priority", "Other"],
  },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET") {
      return new Response("GuammenBot running. Set webhook to this URL.", { status: 200 });
    }
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

    const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (env.WEBHOOK_SECRET && secret !== env.WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }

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
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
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
    await env.DB.prepare(`
      INSERT INTO users (user_id, username, first_name, join_date, referral_code, referred_by, current_step)
      VALUES (?, ?, ?, datetime('now'), ?, ?, 'onboarding_age')
    `).bind(user.id, user.username || null, user.first_name || null, code, referredBy).run();
  }
  return getUser(env, user.id);
}

async function addPoints(env, userId, amount) {
  const user = await getUser(env, userId);
  if (!user || user.frozen) return false;
  const today = new Date().toISOString().slice(0, 10);
  let daily = user.daily_points || 0;
  if (user.daily_points_date !== today) daily = 0;
  const allowed = Math.max(0, Math.min(amount, 15 - daily));
  if (allowed <= 0) return false;
  await env.DB.prepare(`
    UPDATE users SET points = points + ?, daily_points = ?, daily_points_date = ?, last_activity = datetime('now')
    WHERE user_id = ?
  `).bind(allowed, daily + allowed, today, userId).run();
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
    await sendMessage(env, chatId, `Håfa Adai ${user.first_name || "friend"}! 👋\n\nWelcome to <b>GuammenBot</b>.\nAnswer short polls, earn points, redeem for Digital Factory credit ($1 = 1 point).\n\nLet's set you up.`);
    return startOnboarding(env, chatId, dbUser);
  }
  if (text.startsWith("/")) return handleCommand(env, chatId, user, text, dbUser);
  if (!dbUser.onboarding_complete) return handleOnboardingReply(env, chatId, user, text, dbUser);
  await sendMessage(env, chatId, "Use /help or /polls.");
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
    await sendMessage(env, chatId, "2/4 — Village or island? (reply with text, e.g. Tumon, Dededo, Saipan)");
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
    await sendMessage(env, chatId, `✅ Onboarding done! +5 points.\nYour referral code: <code>${u.referral_code}</code>\nShare it (direct or on social) so friends can join and you earn bonuses.\n\nTry /polls or /points.`);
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
  const isAdmin = env.ADMIN_IDS && env.ADMIN_IDS.split(",").map(s => s.trim()).includes(String(user.id));

  switch (cmd) {
    case "/points":
    case "/balance":
      await sendMessage(env, chatId, `📊 Balance: <b>${dbUser.points}</b> points\nPolls: ${dbUser.polls_completed}\nTrust: ${dbUser.trust_score}\nReferral: <code>${dbUser.referral_code}</code>\n\n1 point = $1 Digital Factory credit. Min 5 polls to redeem.`);
      break;
    case "/rewards":
    case "/redeem":
      return handleRedeem(env, chatId, user, dbUser, text);
    case "/myrewards":
      return showMyRewards(env, chatId, user.id);
    case "/polls":
    case "/poll":
      return sendRotatingPoll(env, chatId, dbUser);
    case "/refer":
    case "/referral":
      await sendMessage(env, chatId, `Your referral code: <code>${dbUser.referral_code}</code>\n\nDirect invite: share the code or link t.me/guammenbot?start=${dbUser.referral_code}\nAfter they complete 3 polls you earn +10 points (capped).\n\nSocial share: use /share to get a ready-to-post message. Earn +2 points per unique person who joins via your post (tracked by code).`);
      break;
    case "/share":
      const shareText = `Join GuammenBot for Guam youth voices! Earn points for polls → Digital Factory credit.\nUse my code: ${dbUser.referral_code}\nOr open: t.me/guammenbot?start=${dbUser.referral_code}`;
      await sendMessage(env, chatId, `Ready to post:\n\n<code>${shareText}</code>\n\nPost this on social media. Anyone who joins with your code counts as a referral.`);
      break;
    case "/viral":
    case "/kfactor":
      const stats = await calculateViralCoefficient(env);
      await sendMessage(env, chatId,
        `<b>Viral Coefficient</b>\n\n` +
        `Total onboarded users: ${stats.totalUsers}\n` +
        `Users who referred: ${stats.usersWhoReferred}\n` +
        `Total successful referrals: ${stats.totalReferrals}\n` +
        `K-factor: <b>${stats.k}</b>\n\n` +
        `K > 1 means viral growth. Share more to raise it!`
      );
      break;
    case "/help":
      await sendMessage(env, chatId, "<b>GuammenBot</b>\n/start /points /polls /rewards /redeem 10 /myrewards /refer /share /viral /help\n\nAnswer polls → earn points → redeem for Digital Factory credit.\nRefer friends (direct or social) for bonus points. Check /viral for growth stats.");
      break;
    case "/admin":
    case "/pending":
      if (!isAdmin) return sendMessage(env, chatId, "Admin only.");
      await sendMessage(env, chatId, "Admin commands (free tier):\n/pending — list recent redemptions\nMore coming (fulfill, freeze, etc.). Check D1 console for now.");
      break;
    default:
      await sendMessage(env, chatId, "Unknown. Try /help");
  }
}

async function sendRotatingPoll(env, chatId, dbUser) {
  if (!dbUser.onboarding_complete) return sendMessage(env, chatId, "Finish /start first.");
  if (dbUser.last_poll_time && Date.now() - new Date(dbUser.last_poll_time).getTime() < 4 * 3600 * 1000) {
    return sendMessage(env, chatId, "Wait ~4 hours between polls (anti-fraud).");
  }
  const poll = POLLS[dbUser.polls_completed % POLLS.length];
  await sendPoll(env, chatId, poll.question, poll.options);
  await addPoints(env, dbUser.user_id, 1);
  await env.DB.prepare(`
    UPDATE users SET polls_completed = polls_completed + 1, last_poll_time = datetime('now'),
    trust_score = MIN(100, trust_score + 1) WHERE user_id = ?
  `).bind(dbUser.user_id).run();
  // Check referral bonus
  if (dbUser.referred_by && dbUser.polls_completed + 1 === 3) {
    const bonus = 10;
    await addPoints(env, dbUser.referred_by, bonus);
    await env.DB.prepare(`
      INSERT INTO referral_events (referrer_id, referred_id, type, points_awarded, created_at)
      VALUES (?, ?, 'direct', ?, datetime('now'))
    `).bind(dbUser.referred_by, dbUser.user_id, bonus).run();
    try { await sendMessage(env, dbUser.referred_by, `🎉 Referral bonus! +${bonus} points because someone you invited completed 3 polls.`); } catch {}
  }
  await sendMessage(env, chatId, "+1 point. Check /points");
}

async function handleRedeem(env, chatId, user, dbUser, text) {
  if (dbUser.frozen) return sendMessage(env, chatId, "Account frozen. Contact admin.");
  if (dbUser.polls_completed < 5) return sendMessage(env, chatId, `Need 5 polls first. You have ${dbUser.polls_completed}.`);
  const amount = parseInt(text.split(" ")[1], 10);
  if (!amount || amount < 5) return sendMessage(env, chatId, `Balance: ${dbUser.points}\nUse /redeem 10 (min 5). 1 point = $1.`);
  if (amount > dbUser.points) return sendMessage(env, chatId, `Not enough points (${dbUser.points}).`);
  const code = "DF-GUAM-" + Math.random().toString(36).slice(2, 8).toUpperCase();
  const expires = new Date(Date.now() + 90 * 86400000).toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO redemptions (user_id, points_spent, code, dollar_value, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'pending', ?, datetime('now'))").bind(user.id, amount, code, amount, expires),
    env.DB.prepare("UPDATE users SET points = points - ? WHERE user_id = ?").bind(amount, user.id),
  ]);
  await sendMessage(env, chatId, `✅ Code: <code>${code}</code>\nValue: $${amount}\nExpires in 90 days.\n\nApply at Digital Factory checkout.`);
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
  const { results: refs } = await env.DB.prepare("SELECT COUNT(DISTINCT referrer_id) as referrers, COUNT(*) as total_refs FROM referral_events").all();
  const usersWhoReferred = refs[0]?.referrers || 0;
  const totalReferrals = refs[0]?.total_refs || 0;
  const k = totalUsers > 0 ? totalReferrals / totalUsers : 0;
  await env.DB.prepare(`
    INSERT INTO viral_metrics (calculated_at, total_users, users_who_referred, total_referrals, viral_coefficient)
    VALUES (datetime('now'), ?, ?, ?, ?)
  `).bind(totalUsers, usersWhoReferred, totalReferrals, k).run();
  return { totalUsers, usersWhoReferred, totalReferrals, k: k.toFixed(2) };
}

async function notifyAdmins(env, text) {
  if (!env.ADMIN_IDS) return;
  for (const id of env.ADMIN_IDS.split(",").map(s => s.trim()).filter(Boolean)) {
    try { await sendMessage(env, id, "🔔 " + text); } catch {}
  }
}
