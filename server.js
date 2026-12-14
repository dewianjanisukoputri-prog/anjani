require("dotenv").config();

const express = require("express");
const Database = require("better-sqlite3");
const crypto = require("crypto");
const app = express();
const port = Number(process.env.PORT || 3000);
const databasePath = process.env.DATABASE_PATH
  || (process.env.VERCEL ? "/tmp/sleepcheck.db" : "sleepcheck.db");
const db = new Database(databasePath);

db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS sleep_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_date TEXT NOT NULL UNIQUE,
    sleep_time TEXT NOT NULL,
    wake_time TEXT NOT NULL,
    duration REAL NOT NULL,
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS reminder_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    phone TEXT NOT NULL,
    sleep_time TEXT NOT NULL,
    wake_time TEXT NOT NULL,
    browser_enabled INTEGER NOT NULL DEFAULT 0,
    whatsapp_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS reminder_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL,
    provider_response TEXT,
    sent_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

app.use(express.json({ limit: "1mb" }));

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

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    database: "connected",
    whatsappProvider: Boolean(process.env.WHATSAPP_TOKEN),
    authRequired: Boolean(process.env.APP_PASSWORD),
    authenticated: !process.env.APP_PASSWORD || isAuthenticated(req)
  });
});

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
  if (!process.env.APP_PASSWORD || req.path === "/health" || req.path === "/auth/login") return next();
  if (isAuthenticated(req)) return next();
  res.status(401).json({ error: "Silakan masuk untuk melanjutkan" });
});

function calculateDuration(sleepTime, wakeTime) {
  const [sleepHour, sleepMinute] = sleepTime.split(":").map(Number);
  const [wakeHour, wakeMinute] = wakeTime.split(":").map(Number);
  let sleep = sleepHour * 60 + sleepMinute;
  let wake = wakeHour * 60 + wakeMinute;
  if (wake <= sleep) wake += 24 * 60;
  return Number(((wake - sleep) / 60).toFixed(2));
}

app.get("/api/sleep-entries", (req, res) => {
  const entries = db.prepare(
    "SELECT id, entry_date AS date, sleep_time AS sleep, wake_time AS wake, duration, note, created_at FROM sleep_entries ORDER BY entry_date DESC"
  ).all();
  res.json(entries);
});

app.post("/api/sleep-entries", (req, res) => {
  const { date, sleep, wake, note = "" } = req.body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^\d{2}:\d{2}$/.test(sleep || "") || !/^\d{2}:\d{2}$/.test(wake || "")) {
    return res.status(400).json({ error: "Tanggal atau waktu tidak valid" });
  }

  const duration = calculateDuration(sleep, wake);
  db.prepare(`
    INSERT INTO sleep_entries (entry_date, sleep_time, wake_time, duration, note)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(entry_date) DO UPDATE SET
      sleep_time = excluded.sleep_time,
      wake_time = excluded.wake_time,
      duration = excluded.duration,
      note = excluded.note
  `).run(date, sleep, wake, duration, String(note).slice(0, 500));

  const entry = db.prepare(
    "SELECT entry_date AS date, sleep_time AS sleep, wake_time AS wake, duration, note FROM sleep_entries WHERE entry_date = ?"
  ).get(date);
  res.status(201).json(entry);
});

app.delete("/api/sleep-entries", (req, res) => {
  db.prepare("DELETE FROM sleep_entries").run();
  res.json({ deleted: true });
});

app.get("/api/reminder", (req, res) => {
  const reminder = db.prepare(`
    SELECT phone, sleep_time AS sleep, wake_time AS wake,
      browser_enabled AS browser, whatsapp_enabled AS whatsapp, updated_at
    FROM reminder_settings WHERE id = 1
  `).get();
  res.json(reminder || null);
});

app.put("/api/reminder", (req, res) => {
  const phone = String(req.body.phone || "").replace(/\D/g, "");
  const sleep = req.body.sleep;
  const wake = req.body.wake;
  if (phone.length < 9 || !/^\d{2}:\d{2}$/.test(sleep || "") || !/^\d{2}:\d{2}$/.test(wake || "")) {
    return res.status(400).json({ error: "Nomor atau jadwal tidak valid" });
  }

  db.prepare(`
    INSERT INTO reminder_settings (id, phone, sleep_time, wake_time, browser_enabled, whatsapp_enabled)
    VALUES (1, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      phone = excluded.phone,
      sleep_time = excluded.sleep_time,
      wake_time = excluded.wake_time,
      browser_enabled = excluded.browser_enabled,
      whatsapp_enabled = excluded.whatsapp_enabled,
      updated_at = datetime('now')
  `).run(
    phone,
    sleep,
    wake,
    req.body.browser ? 1 : 0,
    req.body.whatsapp === false ? 0 : 1
  );

  const reminder = db.prepare(`
    SELECT phone, sleep_time AS sleep, wake_time AS wake,
      browser_enabled AS browser, whatsapp_enabled AS whatsapp
    FROM reminder_settings WHERE id = 1
  `).get();
  res.json(reminder);
});

async function sendWhatsApp(phone, message) {
  if (!process.env.WHATSAPP_TOKEN) {
    throw new Error("WHATSAPP_TOKEN belum dikonfigurasi");
  }

  const provider = (process.env.WHATSAPP_PROVIDER || "fonnte").toLowerCase();
  if (provider === "fonnte") {
    const response = await fetch(process.env.WHATSAPP_API_URL || "https://api.fonnte.com/send", {
      method: "POST",
      headers: {
        Authorization: process.env.WHATSAPP_TOKEN,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({ target: phone, message })
    });
    return { response, body: await response.text() };
  }

  const response = await fetch(process.env.WHATSAPP_API_URL || "https://example.invalid/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ phone, message })
  });
  return { response, body: await response.text() };
}

app.post("/api/reminder/test", async (req, res) => {
  const reminder = db.prepare("SELECT phone, sleep_time FROM reminder_settings WHERE id = 1").get();
  if (!reminder) return res.status(404).json({ error: "Pengingat belum dikonfigurasi" });

  const message = `Halo! Saatnya mempersiapkan istirahat pukul ${reminder.sleep_time}. Tidur cukup membantu produktivitasmu.`;
  try {
    const result = await sendWhatsApp(reminder.phone, message);
    const status = result.response.ok ? "sent" : "failed";
    db.prepare(`
      INSERT INTO reminder_logs (phone, message, status, provider_response)
      VALUES (?, ?, ?, ?)
    `).run(reminder.phone, message, status, result.body.slice(0, 4000));
    res.status(result.response.ok ? 200 : 502).json({ status, providerResponse: result.body });
  } catch (error) {
    db.prepare(`
      INSERT INTO reminder_logs (phone, message, status, provider_response)
      VALUES (?, ?, 'failed', ?)
    `).run(reminder.phone, message, error.message);
    res.status(503).json({ error: error.message });
  }
});

app.get("/api/reminder/logs", (req, res) => {
  const logs = db.prepare("SELECT * FROM reminder_logs ORDER BY id DESC LIMIT 100").all();
  res.json(logs);
});

function hhmmNow() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

let lastSent = "";
async function runReminderScheduler() {
  const reminder = db.prepare(
    "SELECT phone, sleep_time, whatsapp_enabled FROM reminder_settings WHERE id = 1"
  ).get();
  if (!reminder || !reminder.whatsapp_enabled) return;
  const key = `${reminder.phone}-${reminder.sleep_time}-${new Date().toDateString()}`;
  if (hhmmNow() !== reminder.sleep_time || lastSent === key) return;

  const message = `Halo! Saatnya mempersiapkan istirahat pukul ${reminder.sleep_time}. Tidur cukup membantu produktivitasmu.`;
  try {
    const result = await sendWhatsApp(reminder.phone, message);
    db.prepare(`
      INSERT INTO reminder_logs (phone, message, status, provider_response)
      VALUES (?, ?, ?, ?)
    `).run(reminder.phone, message, result.response.ok ? "sent" : "failed", result.body.slice(0, 4000));
    lastSent = key;
  } catch (error) {
    db.prepare(`
      INSERT INTO reminder_logs (phone, message, status, provider_response)
      VALUES (?, ?, 'failed', ?)
    `).run(reminder.phone, message, error.message);
  }
}

app.use(express.static(__dirname));

if (require.main === module) {
  app.listen(port, "0.0.0.0", () => {
    console.log(`SleepCheck Student berjalan pada http://localhost:${port}`);
    setInterval(runReminderScheduler, 30000);
  });
}

module.exports = app;
