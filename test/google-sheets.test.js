const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { after, test } = require("node:test");

const originalFetch = global.fetch;
const keyPair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKey = keyPair.privateKey.export({ type: "pkcs8", format: "pem" });
const publicKey = keyPair.publicKey;
const originalEnvironment = {
  GOOGLE_SHEET_ID: process.env.GOOGLE_SHEET_ID,
  GOOGLE_SERVICE_ACCOUNT_EMAIL: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
  GOOGLE_PRIVATE_KEY: process.env.GOOGLE_PRIVATE_KEY
};

process.env.GOOGLE_SHEET_ID = "test-sheet";
process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = "sleepcheck@test.iam.gserviceaccount.com";
process.env.GOOGLE_PRIVATE_KEY = privateKey;

const headers = {
  SleepEntries: ["date", "sleep", "wake", "duration", "note", "created_at"],
  ReminderSettings: ["phone", "sleep", "wake", "browser", "whatsapp", "updated_at"],
  ReminderLogs: ["id", "phone", "message", "status", "provider_response", "sent_at", "schedule_key"]
};
const rows = {
  SleepEntries: [
    headers.SleepEntries,
    ["2026-12-10", "22:00", "06:00", 8, "before", "2026-12-10T00:00:00.000Z"]
  ],
  ReminderSettings: [headers.ReminderSettings],
  ReminderLogs: [headers.ReminderLogs]
};
let verifiedAssertion = false;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

global.fetch = async (input, options = {}) => {
  const url = new URL(input);
  if (url.hostname === "oauth2.googleapis.com") {
    const form = new URLSearchParams(options.body);
    const assertion = form.get("assertion").split(".");
    verifiedAssertion = assertion.length === 3
      && crypto.verify(
        "RSA-SHA256",
        Buffer.from(`${assertion[0]}.${assertion[1]}`),
        publicKey,
        Buffer.from(assertion[2], "base64url")
      );
    return jsonResponse({ access_token: "mock-access-token", expires_in: 3600 });
  }

  if (url.pathname === "/v4/spreadsheets/test-sheet") {
    return jsonResponse({
      sheets: Object.keys(rows).map((title) => ({ properties: { title } }))
    });
  }

  const valuesPrefix = "/v4/spreadsheets/test-sheet/values/";
  if (!url.pathname.startsWith(valuesPrefix)) {
    return jsonResponse({ error: { message: "Unexpected test request" } }, 404);
  }

  const suffix = decodeURIComponent(url.pathname.slice(valuesPrefix.length));
  const range = suffix.replace(/:append$/, "").replace(/:clear$/, "");
  const [title, cells] = range.split("!");
  if (!rows[title]) return jsonResponse({ error: { message: "Unknown sheet" } }, 404);

  if (options.method === "PUT") {
    const [, firstRow] = cells.match(/A(\d+)/) || [];
    const values = JSON.parse(options.body).values;
    rows[title][Number(firstRow) - 1] = values[0];
    return jsonResponse({ updatedRows: values.length });
  }

  if (suffix.endsWith(":append")) {
    const values = JSON.parse(options.body).values;
    rows[title].push(...values);
    return jsonResponse({ updates: { updatedRows: values.length } });
  }

  if (suffix.endsWith(":clear")) {
    rows[title].splice(1);
    return jsonResponse({ clearedRange: range });
  }

  const [, startRow = "1"] = cells.match(/A(\d+)/) || [];
  return jsonResponse({ values: rows[title].slice(Number(startRow) - 1) });
};

const store = require("../google-sheets");

after(() => {
  global.fetch = originalFetch;
  for (const [name, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("Google Sheets store authenticates and upserts entries and reminder data", async () => {
  await store.ensureInitialized();
  assert.equal(verifiedAssertion, true);

  const updated = await store.upsertSleepEntry({
    date: "2026-12-10",
    sleep: "23:00",
    wake: "07:00",
    duration: 8,
    note: "updated"
  });
  assert.equal(updated.created_at, "2026-12-10T00:00:00.000Z");
  assert.equal((await store.getSleepEntries()).length, 1);
  assert.equal((await store.getSleepEntries())[0].note, "updated");

  await store.upsertSleepEntry({
    date: "2026-12-11",
    sleep: "22:30",
    wake: "06:00",
    duration: 7.5,
    note: ""
  });
  assert.deepEqual(
    (await store.getSleepEntries()).map((entry) => entry.date),
    ["2026-12-11", "2026-12-10"]
  );

  await store.saveReminder({
    phone: "628123456789",
    sleep: "22:00",
    wake: "06:00",
    browser: true,
    whatsapp: true
  });
  assert.equal((await store.getReminder()).phone, "628123456789");

  await store.appendReminderLog({
    phone: "628123456789",
    message: "test",
    status: "sent",
    scheduleKey: "2026-12-14-628123456789-22:00"
  });
  assert.equal(await store.hasSuccessfulSchedule("2026-12-14-628123456789-22:00"), true);
});
