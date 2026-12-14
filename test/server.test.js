const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");

const environmentKeys = [
  "APP_PASSWORD",
  "CRON_SECRET",
  "GOOGLE_SHEET_ID",
  "GOOGLE_SERVICE_ACCOUNT_EMAIL",
  "GOOGLE_PRIVATE_KEY"
];
const originalEnvironment = Object.fromEntries(
  environmentKeys.map((key) => [key, process.env[key]])
);
for (const key of environmentKeys) process.env[key] = "";

const app = require("../server");
let server;
let baseUrl;

before(async () => {
  server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("the API reports missing Sheets configuration instead of claiming success", async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.match(body.error, /GOOGLE_SHEET_ID/);
});

test("sleep entry validation and cron authorization reject invalid requests", async () => {
  const invalidEntry = await fetch(`${baseUrl}/api/sleep-entries`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: "2026-02-31", sleep: "25:00", wake: "08:00" })
  });
  assert.equal(invalidEntry.status, 400);

  const missingSecret = await fetch(`${baseUrl}/api/reminder/run`);
  assert.equal(missingSecret.status, 503);

  process.env.CRON_SECRET = "test-cron-secret";
  const unauthorized = await fetch(`${baseUrl}/api/reminder/run`, {
    headers: { Authorization: "Bearer wrong-secret" }
  });
  assert.equal(unauthorized.status, 401);
});

test("the frontend JavaScript is served by Express", async () => {
  const response = await fetch(`${baseUrl}/app.js`);
  const script = await response.text();

  assert.equal(response.status, 200);
  assert.match(script, /api\/sleep-entries/);
});
