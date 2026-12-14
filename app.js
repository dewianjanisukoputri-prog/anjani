const STORAGE_KEY = "sleepcheck_entries";
const REMINDER_KEY = "sleepcheck_reminder";
let apiEntries = null;
let apiReminder = null;

const $ = (selector) => document.querySelector(selector);
const entries = () => JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (response.status === 401 && url !== "/api/auth/login") {
      $("#loginOverlay").hidden = false;
    }
    throw new Error(body.error || `Permintaan gagal (${response.status})`);
  }
  return response.json();
}

async function loadApiData() {
  try {
    apiEntries = await apiRequest("/api/sleep-entries");
  } catch (error) {
    apiEntries = null;
  }
  try {
    apiReminder = await apiRequest("/api/reminder");
  } catch (error) {
    apiReminder = null;
  }
}

function saveEntries(value) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
}

function calculateDuration(sleepTime, wakeTime) {
  const [sleepHour, sleepMinute] = sleepTime.split(":").map(Number);
  const [wakeHour, wakeMinute] = wakeTime.split(":").map(Number);
  let sleep = sleepHour * 60 + sleepMinute;
  let wake = wakeHour * 60 + wakeMinute;
  if (wake <= sleep) wake += 24 * 60;
  return (wake - sleep) / 60;
}

function formatDuration(hours) {
  if (!hours) return "0 jam";
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m ? `${h} jam ${m} menit` : `${h} jam`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);
}

function latestWeekEntries() {
  return (apiEntries || entries())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-7);
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 2800);
}

function navigate(pageId) {
  document.querySelectorAll(".page").forEach((page) => page.classList.toggle("active", page.id === pageId));
  document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.page === pageId));
  $(".sidebar").classList.remove("open");
  history.replaceState(null, "", `#${pageId}`);
  refreshAll();
}

function drawChart(canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const bounds = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = bounds.width * ratio;
  canvas.height = bounds.height * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

  const width = bounds.width;
  const height = bounds.height;
  ctx.clearRect(0, 0, width, height);

  const data = latestWeekEntries();
  const dayNames = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
  const labels = data.length
    ? data.map((item) => dayNames[new Date(`${item.date}T00:00:00`).getDay()])
    : ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
  const values = data.length ? data.map((item) => item.duration) : [0, 0, 0, 0, 0, 0, 0];
  const padding = { top: 20, right: 15, bottom: 35, left: 35 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;

  ctx.font = "11px Segoe UI";
  ctx.textAlign = "right";
  ctx.fillStyle = "#9aa7b4";
  ctx.strokeStyle = "#edf1f4";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 8; i += 2) {
    const y = padding.top + chartHeight - (i / 8) * chartHeight;
    ctx.beginPath();
    ctx.moveTo(padding.left, y);
    ctx.lineTo(width - padding.right, y);
    ctx.stroke();
    ctx.fillText(`${i}j`, padding.left - 8, y + 4);
  }

  const step = chartWidth / labels.length;
  const barWidth = Math.min(34, step * 0.48);
  ctx.textAlign = "center";
  labels.forEach((label, index) => {
    const x = padding.left + step * index + step / 2;
    const barHeight = (values[index] / 8) * chartHeight;
    const y = padding.top + chartHeight - barHeight;
    ctx.fillStyle = "#91b8d4";
    ctx.beginPath();
    ctx.roundRect(x - barWidth / 2, y, barWidth, barHeight, 5);
    ctx.fill();
    ctx.fillStyle = "#8e9baa";
    ctx.fillText(label, x, height - 12);
  });
}

async function refreshAll() {
  await loadApiData();
  const data = latestWeekEntries();
  const durations = data.map((item) => item.duration);
  const average = durations.length ? durations.reduce((sum, item) => sum + item, 0) / durations.length : 0;
  const longest = durations.length ? Math.max(...durations) : 0;
  const shortest = durations.length ? Math.min(...durations) : 0;
  let status = "Belum ada data";
  if (average >= 7) status = "Baik";
  else if (average > 0) status = "Perlu ditingkatkan";

  $("#homeAverage").textContent = formatDuration(average);
  $("#homeDays").textContent = `${durations.length} / 7`;
  $("#homeStatus").textContent = status;
  $("#statAverage").textContent = formatDuration(average);
  $("#statLongest").textContent = formatDuration(longest);
  $("#statShortest").textContent = formatDuration(shortest);
  $("#statDays").textContent = `${durations.length} hari`;
  $("#evaluationScore").textContent = average ? average.toFixed(1) : "0";
  if (durations.length) {
    const title = average >= 7 ? "Rata-rata tidurmu sudah cukup" : "Durasi tidurmu perlu ditingkatkan";
    const text = average >= 7
      ? "Pertahankan jadwal tidur yang teratur agar tubuh dan konsentrasi tetap optimal."
      : "Usahakan tidur setidaknya tujuh jam dan kurangi aktivitas yang membuatmu begadang.";
    $("#evaluationTitle").textContent = title;
    $("#evaluationText").textContent = text;
  }

  const recent = $("#recentEntries");
  if (!(apiEntries || entries()).length) {
    recent.innerHTML = '<p class="empty">Belum ada catatan tidur.</p>';
  } else {
    recent.innerHTML = (apiEntries || entries()).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).map((item) => `
      <div class="entry">
        <div><strong>${escapeHtml(item.date)}</strong><br><span>${escapeHtml(item.sleep)} - ${escapeHtml(item.wake)}</span></div>
        <strong>${formatDuration(item.duration)}</strong>
      </div>
    `).join("");
  }

  drawChart("homeChart");
  drawChart("mainChart");
  refreshReminder();
}

function setDefaultDate() {
  const dateInput = $("#sleepDate");
  const today = new Date();
  const offset = today.getTimezoneOffset();
  dateInput.value = new Date(today.getTime() - offset * 60000).toISOString().slice(0, 10);
}

$("#sleepForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const date = $("#sleepDate").value;
  const sleep = $("#sleepTime").value;
  const wake = $("#wakeTime").value;
  if (!date || !sleep || !wake) return;

  const duration = calculateDuration(sleep, wake);
  const item = {
    date,
    sleep,
    wake,
    duration,
    note: $("#sleepNote").value.trim()
  };
  try {
    await apiRequest("/api/sleep-entries", {
      method: "POST",
      body: JSON.stringify(item)
    });
  } catch (error) {
    const updated = entries().filter((entry) => entry.date !== date);
    updated.push(item);
    saveEntries(updated);
  }
  $("#sleepForm").reset();
  setDefaultDate();
  refreshAll();
  showToast("Catatan tidur berhasil disimpan");
});

document.querySelectorAll("[data-go]").forEach((button) => {
  button.addEventListener("click", () => navigate(button.dataset.go));
});

document.querySelectorAll(".nav-link").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    navigate(link.dataset.page);
  });
});

$("#menuButton").addEventListener("click", () => $(".sidebar").classList.toggle("open"));

$("#clearDataButton").addEventListener("click", async () => {
  if (!((apiEntries || entries()).length) || confirm("Hapus seluruh catatan tidur?")) {
    try {
      await apiRequest("/api/sleep-entries", { method: "DELETE" });
    } catch (error) {
      saveEntries([]);
    }
    refreshAll();
    showToast("Catatan tidur telah direset");
  }
});

$("#questionnaire").addEventListener("submit", (event) => {
  event.preventDefault();
  const score = Number($("#q1").value) + Number($("#q2").value);
  let title = "Kebiasaan tidur perlu diperbaiki";
  let text = "Mulai dengan jam tidur dan bangun yang konsisten.";
  if (score >= 5) {
    title = "Kebiasaan tidurmu cukup baik";
    text = "Pertahankan jadwal istirahat dan hindari penggunaan layar menjelang tidur.";
  } else if (score >= 4) {
    title = "Kebiasaan tidurmu cukup stabil";
    text = "Tetap konsisten dan evaluasi hal yang dapat mengganggu waktu istirahatmu.";
  }
  $("#questionResult").innerHTML = `<span class="eyebrow">HASIL: ${score}/6</span><h2>${title}</h2><p>${text}</p>`;
});

function refreshReminder() {
  const reminder = apiReminder || JSON.parse(localStorage.getItem(REMINDER_KEY) || "null");
  const status = $("#reminderStatus");
  const whatsappButton = $("#testWhatsappButton");
  if (!reminder) {
    status.className = "status-empty";
    status.textContent = "Belum ada pengingat aktif";
    whatsappButton.disabled = true;
    return;
  }
  status.className = "status-active";
  status.innerHTML = `<strong>Pengingat aktif</strong><br>Tidur: ${escapeHtml(reminder.sleep)} | Bangun: ${escapeHtml(reminder.wake)}<br>Nomor: ${escapeHtml(reminder.phone)}`;
  whatsappButton.disabled = false;
}

$("#reminderForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  let phone = $("#phoneNumber").value.replace(/\D/g, "");
  if (phone.startsWith("0")) phone = `62${phone.slice(1)}`;
  if (phone.length < 9) {
    showToast("Nomor WhatsApp tidak valid");
    return;
  }
  if ($("#enableBrowserReminder").checked && "Notification" in window) {
    if (Notification.permission === "default") {
      await Notification.requestPermission();
    }
  }
  const reminder = {
    phone,
    sleep: $("#reminderSleep").value,
    wake: $("#reminderWake").value,
    browser: $("#enableBrowserReminder").checked
  };
  localStorage.setItem(REMINDER_KEY, JSON.stringify(reminder));
  try {
    apiReminder = await apiRequest("/api/reminder", {
      method: "PUT",
      body: JSON.stringify({ ...reminder, whatsapp: true })
    });
  } catch (error) {
    showToast(error.message);
  }
  refreshReminder();
  showToast("Pengingat berhasil disimpan");
});

$("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("#loginError").textContent = "";
  try {
    await apiRequest("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password: $("#loginPassword").value })
    });
    $("#loginPassword").value = "";
    $("#loginOverlay").hidden = true;
    await refreshAll();
  } catch (error) {
    $("#loginError").textContent = error.message;
  }
});

$("#testWhatsappButton").addEventListener("click", async () => {
  const reminder = apiReminder || JSON.parse(localStorage.getItem(REMINDER_KEY) || "null");
  if (!reminder) return;
  try {
    await apiRequest("/api/reminder/test", { method: "POST", body: "{}" });
    showToast("Permintaan pengiriman WhatsApp dikirim");
    return;
  } catch (error) {
    showToast(error.message);
  }
  const message = encodeURIComponent(`Halo! Saatnya mulai mempersiapkan istirahat pukul ${reminder.sleep}. Tidur cukup membantu produktivitasmu.`);
  window.open(`https://wa.me/${reminder.phone}?text=${message}`, "_blank", "noopener");
});

let lastBrowserReminder = "";

function checkBrowserReminder() {
  const reminder = apiReminder || JSON.parse(localStorage.getItem(REMINDER_KEY) || "null");
  if (!reminder || !reminder.browser || !("Notification" in window) || Notification.permission !== "granted") return;
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  if (hhmm === reminder.sleep && lastBrowserReminder !== `${reminder.sleep}-${now.toDateString()}`) {
    lastBrowserReminder = `${reminder.sleep}-${now.toDateString()}`;
    new Notification("Waktunya memulai istirahat", {
      body: "Siapkan tempat tidurmu dan catat pola tidurmu di SleepCheck."
    });
  }
}

setDefaultDate();

window.addEventListener("resize", () => {
  drawChart("homeChart");
  drawChart("mainChart");
});

const initialPage = location.hash.slice(1);
const validPages = ["beranda", "diary", "statistik", "evaluasi", "edukasi", "pengingat"];
navigate(validPages.includes(initialPage) ? initialPage : "beranda");

apiRequest("/api/health")
  .then((health) => {
    if (health.authRequired && !health.authenticated) {
      $("#loginOverlay").hidden = false;
      $("#loginPassword").focus();
    }
  })
  .catch((error) => showToast(`Pemeriksaan server gagal: ${error.message}`));

setInterval(checkBrowserReminder, 30000);
