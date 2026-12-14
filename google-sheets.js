const crypto = require("crypto");

const SHEETS = [
  {
    title: "SleepEntries",
    columns: "A:F",
    headers: ["date", "sleep", "wake", "duration", "note", "created_at"]
  },
  {
    title: "ReminderSettings",
    columns: "A:F",
    headers: ["phone", "sleep", "wake", "browser", "whatsapp", "updated_at"]
  },
  {
    title: "ReminderLogs",
    columns: "A:G",
    headers: ["id", "phone", "message", "status", "provider_response", "sent_at", "schedule_key"]
  }
];

const apiBase = "https://sheets.googleapis.com/v4";
let tokenCache;
let initialization;

function configuration() {
  const rawSheetId = process.env.GOOGLE_SHEET_ID || "";
  const sheetUrlMatch = rawSheetId.match(/\/spreadsheets\/d\/([^/]+)/);
  const sheetId = sheetUrlMatch ? sheetUrlMatch[1] : rawSheetId;
  const serviceAccountEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const privateKey = (process.env.GOOGLE_PRIVATE_KEY || "").replace(/\\n/g, "\n");

  if (!sheetId || !serviceAccountEmail || !privateKey) {
    const error = new Error(
      "Google Sheets belum dikonfigurasi. Isi GOOGLE_SHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, dan GOOGLE_PRIVATE_KEY."
    );
    error.statusCode = 503;
    throw error;
  }

  return { sheetId, serviceAccountEmail, privateKey };
}

function base64Url(value) {
  return Buffer.from(value).toString("base64url");
}

async function responseJson(response, service) {
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: { message: text } };
    }
  }

  if (!response.ok) {
    const error = new Error(data.error?.message || `${service} request failed (${response.status})`);
    error.statusCode = response.status;
    throw error;
  }
  return data;
}

async function getAccessToken() {
  const { serviceAccountEmail, privateKey } = configuration();
  const keyFingerprint = crypto.createHash("sha256")
    .update(`${serviceAccountEmail}\n${privateKey}`)
    .digest("hex");
  if (tokenCache && tokenCache.keyFingerprint === keyFingerprint && tokenCache.expiresAt > Date.now() + 60_000) {
    return tokenCache.value;
  }

  const issuedAt = Math.floor(Date.now() / 1000);
  const jwtHeader = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const jwtClaims = base64Url(JSON.stringify({
    iss: serviceAccountEmail,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat: issuedAt,
    exp: issuedAt + 3600
  }));
  const unsignedToken = `${jwtHeader}.${jwtClaims}`;
  const signature = crypto.sign("RSA-SHA256", Buffer.from(unsignedToken), privateKey).toString("base64url");
  const assertion = `${unsignedToken}.${signature}`;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const tokenData = await responseJson(response, "Google OAuth");
  if (!tokenData.access_token) {
    throw new Error("Google OAuth tidak mengembalikan access token.");
  }

  tokenCache = {
    keyFingerprint,
    value: tokenData.access_token,
    expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000
  };
  return tokenCache.value;
}

async function sheetsRequest(path, options = {}) {
  const { sheetId } = configuration();
  const accessToken = await getAccessToken();
  const response = await fetch(`${apiBase}/${path.replace("{spreadsheetId}", encodeURIComponent(sheetId))}`, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { "Content-Type": "application/json" } : {})
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {})
  });
  return responseJson(response, "Google Sheets");
}

function valuesPath(range) {
  return `spreadsheets/{spreadsheetId}/values/${encodeURIComponent(range)}`;
}

async function readValues(range) {
  return sheetsRequest(valuesPath(range));
}

async function writeValues(range, values) {
  const path = `${valuesPath(range)}?valueInputOption=RAW`;
  return sheetsRequest(path, {
    method: "PUT",
    body: { majorDimension: "ROWS", values }
  });
}

async function appendValues(range, values) {
  const path = `${valuesPath(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
  return sheetsRequest(path, {
    method: "POST",
    body: { majorDimension: "ROWS", values }
  });
}

async function spreadsheetMetadata() {
  return sheetsRequest(
    "spreadsheets/{spreadsheetId}?fields=sheets.properties.title"
  );
}

async function initializeSheets() {
  const metadata = await spreadsheetMetadata();
  let existingTitles = new Set((metadata.sheets || []).map((sheet) => sheet.properties.title));
  const missingSheets = SHEETS.filter((sheet) => !existingTitles.has(sheet.title));

  if (missingSheets.length) {
    try {
      await sheetsRequest("spreadsheets/{spreadsheetId}:batchUpdate", {
        method: "POST",
        body: {
          requests: missingSheets.map((sheet) => ({
            addSheet: { properties: { title: sheet.title } }
          }))
        }
      });
    } catch (error) {
      if (error.statusCode !== 400) throw error;
      const latestMetadata = await spreadsheetMetadata();
      existingTitles = new Set((latestMetadata.sheets || []).map((sheet) => sheet.properties.title));
      if (SHEETS.some((sheet) => !existingTitles.has(sheet.title))) throw error;
    }
  }

  for (const sheet of SHEETS) {
    const lastColumn = sheet.columns.split(":")[1];
    const headerRange = `${sheet.title}!A1:${lastColumn}1`;
    const headerData = await readValues(headerRange);
    const existingHeaders = (headerData.values || [])[0];
    if (!existingHeaders || !existingHeaders.length) {
      await writeValues(headerRange, [sheet.headers]);
      continue;
    }
    if (sheet.headers.some((header, index) => existingHeaders[index] !== header)) {
      throw new Error(`Header tab ${sheet.title} tidak sesuai. Periksa baris pertama di Google Sheet.`);
    }
  }
}

async function ensureInitialized() {
  if (!initialization) {
    initialization = initializeSheets().catch((error) => {
      initialization = null;
      throw error;
    });
  }
  return initialization;
}

function nonEmptyRows(values) {
  return (values || []).filter((row) => row.some((value) => value !== "" && value != null));
}

function asBoolean(value) {
  return value === true || value === 1 || value === "1" || value === "TRUE";
}

async function getSleepEntries() {
  await ensureInitialized();
  const result = await readValues("SleepEntries!A2:F");
  return nonEmptyRows(result.values).map((row) => ({
    date: String(row[0] || ""),
    sleep: String(row[1] || ""),
    wake: String(row[2] || ""),
    duration: Number(row[3] || 0),
    note: String(row[4] || ""),
    created_at: String(row[5] || "")
  })).sort((a, b) => b.date.localeCompare(a.date));
}

async function upsertSleepEntry(entry) {
  await ensureInitialized();
  const result = await readValues("SleepEntries!A2:F");
  const values = result.values || [];
  const existingIndex = values.findIndex((row) => String(row[0] || "") === entry.date);
  const existing = existingIndex >= 0 ? values[existingIndex] : null;
  const row = [
    entry.date,
    entry.sleep,
    entry.wake,
    entry.duration,
    entry.note,
    existing?.[5] || new Date().toISOString()
  ];

  if (existingIndex >= 0) {
    await writeValues(`SleepEntries!A${existingIndex + 2}:F${existingIndex + 2}`, [row]);
  } else {
    await appendValues("SleepEntries!A:F", [row]);
  }

  return {
    date: row[0],
    sleep: row[1],
    wake: row[2],
    duration: Number(row[3]),
    note: row[4],
    created_at: row[5]
  };
}

async function clearSleepEntries() {
  await ensureInitialized();
  return sheetsRequest(`${valuesPath("SleepEntries!A2:F")}:clear`, {
    method: "POST",
    body: {}
  });
}

async function getReminder() {
  await ensureInitialized();
  const result = await readValues("ReminderSettings!A2:F2");
  const row = (result.values || [])[0];
  if (!row || !row[0]) return null;
  return {
    phone: String(row[0]),
    sleep: String(row[1] || ""),
    wake: String(row[2] || ""),
    browser: asBoolean(row[3]),
    whatsapp: asBoolean(row[4]),
    updated_at: String(row[5] || "")
  };
}

async function saveReminder(reminder) {
  await ensureInitialized();
  const row = [
    reminder.phone,
    reminder.sleep,
    reminder.wake,
    reminder.browser,
    reminder.whatsapp,
    new Date().toISOString()
  ];
  await writeValues("ReminderSettings!A2:F2", [row]);
  return {
    phone: row[0],
    sleep: row[1],
    wake: row[2],
    browser: row[3],
    whatsapp: row[4],
    updated_at: row[5]
  };
}

async function appendReminderLog(log) {
  await ensureInitialized();
  const row = [
    crypto.randomUUID(),
    log.phone,
    log.message,
    log.status,
    String(log.providerResponse || "").slice(0, 4000),
    new Date().toISOString(),
    log.scheduleKey || ""
  ];
  await appendValues("ReminderLogs!A:G", [row]);
}

async function getReminderLogs() {
  await ensureInitialized();
  const result = await readValues("ReminderLogs!A2:G");
  return nonEmptyRows(result.values).map((row) => ({
    id: String(row[0] || ""),
    phone: String(row[1] || ""),
    message: String(row[2] || ""),
    status: String(row[3] || ""),
    provider_response: String(row[4] || ""),
    sent_at: String(row[5] || ""),
    schedule_key: String(row[6] || "")
  })).reverse().slice(0, 100);
}

async function hasSuccessfulSchedule(scheduleKey) {
  await ensureInitialized();
  const result = await readValues("ReminderLogs!A2:G");
  return nonEmptyRows(result.values).some((row) => row[3] === "sent" && row[6] === scheduleKey);
}

module.exports = {
  ensureInitialized,
  getSleepEntries,
  upsertSleepEntry,
  clearSleepEntries,
  getReminder,
  saveReminder,
  appendReminderLog,
  getReminderLogs,
  hasSuccessfulSchedule
};
