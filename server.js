require("dotenv").config();

const express = require("express");
const crypto = require("crypto");
const sheets = require("./google-sheets");
const app = express();
const port = Number(process.env.PORT || 3000);

app.use(express.json({ limit: "1mb" }));

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function signSession(expiration) {
  return crypto.createHmac("sha256", process.env.APP_PASSWORD)
    .update(String(expiration))
    .digest("hex");
}

function isAuthenticated(req) {
  const cookie = req.headers.cookie || "";
  const token = cookie.split(";").map((part) => part.trim())
    .find((part) => part.startsWith("sleepcheck_session="))
    ?.slice("sleepcheck_session=".length);
  if (!token || !process.env.APP_PASSWORD) return false;

  const [expirationText, signature] = token.split(".");
  const expiration = Number(expirationText);
  if (!Number.isSafeInteger(expiration) || expiration <= Date.now() || !signature) return false;
  const expected = signSession(expiration);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length
    && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function isValidTime(value) {
  if (!/^\d{2}:\d{2}$/.test(value || "")) return false;
  const [hours, minutes] = value.split(":").map(Number);
  return hours < 24 && minutes < 60;
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function calculateDuration(sleepTime, wakeTime) {
  const [sleepHour, sleepMinute] = sleepTime.split(":").map(Number);
  const [wakeHour, wakeMinute] = wakeTime.split(":").map(Number);
  let sleep = sleepHour * 60 + sleepMinute;
  let wake = wakeHour * 60 + wakeMinute;
  if (wake <= sleep) wake += 24 * 60;
  return Number(((wake - sleep) / 60).toFixed(2));
}

app.get("/api/health", asyncRoute(async (req, res) => {
  await sheets.ensureInitialized();
  res.json({
    status: "ok",
    database: "google-sheets",
    whatsappProvider: "fonnte",
    whatsappConfigured: Boolean(process.env.WHATSAPP_TOKEN),
    authRequired: Boolean(process.env.APP_PASSWORD),
    authenticated: !process.env.APP_PASSWORD || isAuthenticated(req)
  });
}));

app.post("/api/auth/login", (req, res) => {
  if (!process.env.APP_PASSWORD) return res.json({ authenticated: true });
  const supplied = String(req.body.password || "");
  const expected = Buffer.from(process.env.APP_PASSWORD);
  const actual = Buffer.from(supplied);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return res.status(401).json({ error: "Kata sandi salah" });
  }

  const expiration = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const cookieValue = `${expiration}.${signSession(expiration)}`;
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `sleepcheck_session=${cookieValue}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${secure}`);
  res.json({ authenticated: true });
});

app.post("/api/auth/logout", (req, res) => {
  res.setHeader("Set-Cookie", "sleepcheck_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
  res.json({ authenticated: false });
});

app.use("/api", (req, res, next) => {
  if (
    !process.env.APP_PASSWORD
    || req.path === "/health"
    || req.path === "/auth/login"
    || req.path === "/reminder/run"
  ) return next();
  if (isAuthenticated(req)) return next();
  res.status(401).json({ error: "Silakan masuk untuk melanjutkan" });
});

app.get("/api/sleep-entries", asyncRoute(async (req, res) => {
  res.json(await sheets.getSleepEntries());
}));

app.post("/api/sleep-entries", asyncRoute(async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const { date, sleep, wake, note = "" } = body;
  if (!isValidDate(date) || !isValidTime(sleep) || !isValidTime(wake)) {
    throw httpError(400, "Tanggal atau waktu tidak valid");
  }

  const entry = await sheets.upsertSleepEntry({
    date,
    sleep,
    wake,
    duration: calculateDuration(sleep, wake),
    note: String(note).slice(0, 500)
  });
  res.status(201).json(entry);
}));

app.delete("/api/sleep-entries", asyncRoute(async (req, res) => {
  await sheets.clearSleepEntries();
  res.json({ deleted: true });
}));

app.get("/api/reminder", asyncRoute(async (req, res) => {
  res.json(await sheets.getReminder());
}));

app.put("/api/reminder", asyncRoute(async (req, res) => {
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const phone = String(body.phone || "").replace(/\D/g, "");
  const sleep = body.sleep;
  const wake = body.wake;
  if (phone.length < 9 || !isValidTime(sleep) || !isValidTime(wake)) {
    throw httpError(400, "Nomor atau jadwal tidak valid");
  }

  res.json(await sheets.saveReminder({
    phone,
    sleep,
    wake,
    browser: Boolean(body.browser),
    whatsapp: body.whatsapp !== false
  }));
}));

async function sendWhatsApp(phone, message) {
  if (!process.env.WHATSAPP_TOKEN) {
    throw httpError(503, "WHATSAPP_TOKEN Fonnte belum dikonfigurasi di Vercel");
  }

  const response = await fetch(process.env.WHATSAPP_API_URL || "https://api.fonnte.com/send", {
    method: "POST",
    headers: {
      Authorization: process.env.WHATSAPP_TOKEN,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({ target: phone, message }),
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.text();
  let providerResult = null;
  if (body) {
    try {
      providerResult = JSON.parse(body);
    } catch {
      providerResult = null;
    }
  }

  return {
    ok: response.ok && providerResult?.status !== false,
    body
  };
}

async function sendAndLog(reminder, message, scheduleKey = "") {
  let result;
  try {
    result = await sendWhatsApp(reminder.phone, message);
  } catch (error) {
    await sheets.appendReminderLog({
      phone: reminder.phone,
      message,
      status: "failed",
      providerResponse: error.message,
      scheduleKey
    });
    throw error;
  }

  await sheets.appendReminderLog({
    phone: reminder.phone,
    message,
    status: result.ok ? "sent" : "failed",
    providerResponse: result.body,
    scheduleKey
  });
  return result;
}

function getLocalScheduleTime() {
  const timeZone = process.env.REMINDER_TIMEZONE || "Asia/Jakarta";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`
  };
}

async function runScheduledReminder() {
  const reminder = await sheets.getReminder();
  if (!reminder || !reminder.whatsapp) return { status: "idle" };

  const current = getLocalScheduleTime();
  if (current.time !== reminder.sleep) return { status: "idle", time: current.time };

  const scheduleKey = `${current.date}-${reminder.phone}-${reminder.sleep}`;
  if (await sheets.hasSuccessfulSchedule(scheduleKey)) return { status: "already_sent" };

  const message = `Halo! Saatnya mempersiapkan istirahat pukul ${reminder.sleep}. Tidur cukup membantu produktivitasmu.`;
  const result = await sendAndLog(reminder, message, scheduleKey);
  if (!result.ok) throw httpError(502, "Fonnte menolak pengiriman pesan. Periksa riwayat pengiriman.");
  return { status: "sent" };
}

app.post("/api/reminder/test", asyncRoute(async (req, res) => {
  const reminder = await sheets.getReminder();
  if (!reminder) throw httpError(404, "Pengingat belum dikonfigurasi");
  const message = `Halo! Ini pesan uji SleepCheck. Jadwal tidurmu pukul ${reminder.sleep}.`;
  const result = await sendAndLog(reminder, message);
  if (!result.ok) throw httpError(502, "Fonnte menolak pengiriman pesan. Periksa nomor dan token.");
  res.json({ status: "sent" });
}));

app.get("/api/reminder/logs", asyncRoute(async (req, res) => {
  res.json(await sheets.getReminderLogs());
}));

app.get("/api/reminder/run", asyncRoute(async (req, res) => {
  const expected = process.env.CRON_SECRET;
  if (!expected) throw httpError(503, "CRON_SECRET belum dikonfigurasi");
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  if (
    suppliedBuffer.length !== expectedBuffer.length
    || !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    throw httpError(401, "Otorisasi scheduler tidak valid");
  }
  res.json(await runScheduledReminder());
}));

app.use(express.static(__dirname));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error(error);
  res.status(error.statusCode || 500).json({
    error: error.message || "Terjadi kesalahan pada server"
  });
});

if (require.main === module) {
  app.listen(port, "0.0.0.0", () => {
    console.log(`SleepCheck Student berjalan pada http://localhost:${port}`);
    if (process.env.GOOGLE_SHEET_ID && process.env.WHATSAPP_TOKEN) {
      setInterval(() => {
        runScheduledReminder().catch((error) => console.error(error));
      }, 30000);
    }
  });
}

module.exports = app;
