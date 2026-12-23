const $ = id => document.getElementById(id);
const show = (el, on = true) => el.classList.toggle("hidden", !on);

const TG = window.Telegram && Telegram.WebApp;
const initData = TG ? TG.initData : "";
let subscribeUrl = "";

async function api(path, body) {
  const r = await fetch(CONFIG.BACKEND_URL + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ initData, ...body }),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

// Пускаем к сканеру только подписчиков. Проверка на сервере.
async function checkAccess() {
  show($("gate"));
  show($("start"), false);
  ["subscribeBtn", "recheckBtn", "botLink"].forEach(id => show($(id), false));

  if (!initData) {
    $("gateText").textContent = "Сканер работает внутри Telegram. Откройте его через нашего бота.";
    $("botLink").href = "https://t.me/" + CONFIG.BOT_USERNAME;
    show($("botLink"));
    return;
  }
  $("gateText").textContent = "Проверяю подписку…";
  try {
    const { data } = await api("/access", {});
    subscribeUrl = data.subscribe_url || "";
    if (data.subscribed) {
      show($("gate"), false);
      show($("start"));
      return;
    }
    showPaywall();
  } catch (e) {
    $("gateText").textContent = "Не удалось связаться с сервером. Проверьте интернет и попробуйте ещё раз.";
    show($("recheckBtn"));
  }
}

function showPaywall() {
  ["progress", "textBox", "result", "againBtn", "start"].forEach(id => show($(id), false));
  show($("gate"));
  $("gateText").textContent = "Сканер доступен по подписке. Оплатите по СБП, затем вернитесь сюда и нажмите «Я оплатил».";
  show($("subscribeBtn"));
  show($("recheckBtn"));
}

$("subscribeBtn").addEventListener("click", () => {
  if (!subscribeUrl) return;
  if (TG && /^https:\/\/t\.me\//.test(subscribeUrl)) TG.openTelegramLink(subscribeUrl);
  else if (TG) TG.openLink(subscribeUrl);
  else location.href = subscribeUrl;
});
$("recheckBtn").addEventListener("click", checkAccess);

let worker = null;

async function getWorker(onProgress) {
  if (!worker) {
    worker = await Tesseract.createWorker(["rus", "eng"], 1, {
      logger: m => onProgress && onProgress(m),
    });
  }
  return worker;
}

// Уменьшаем, переводим в ч/б и усиливаем контраст: так OCR работает точнее
function prepareImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = 2000;
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const d = ctx.getImageData(0, 0, c.width, c.height);
      const p = d.data;
      for (let i = 0; i < p.length; i += 4) {
        let g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
        g = Math.max(0, Math.min(255, (g - 128) * 1.4 + 128));
        p[i] = p[i + 1] = p[i + 2] = g;
      }
      ctx.putImageData(d, 0, 0);
      resolve(c);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

async function handleFile(file) {
  if (!file) return;
  show($("start"), false);
  show($("progress"));
  $("preview").src = URL.createObjectURL(file);
  setProgress(0, "Загружаю распознавание текста…");

  try {
    const w = await getWorker(m => {
      if (m.status === "recognizing text") setProgress(m.progress, "Читаю состав…");
      else if (m.status && m.status.includes("loading")) setProgress(m.progress * 0.3, "Загружаю распознавание (первый раз дольше)…");
    });
    const canvas = await prepareImage(file);
    const { data } = await w.recognize(canvas);
    $("text").value = cleanText(data.text);
    show($("progress"), false);
    show($("textBox"));
    if ($("text").value.trim().length > 5) runCheck();
  } catch (e) {
    console.error(e);
    setProgress(0, "Не получилось распознать. Попробуйте ещё раз или введите состав вручную.");
    show($("againBtn"));
  }
}

function cleanText(t) {
  return t.replace(/-\n/g, "").replace(/\s*\n\s*/g, " ").replace(/\s{2,}/g, " ").trim();
}

function setProgress(p, text) {
  $("barFill").style.width = Math.round(p * 100) + "%";
  $("progressText").textContent = text;
}

const VERDICT = {
  halal: { icon: "✅", title: "Можно", desc: "Запрещённых и сомнительных ингредиентов не найдено." },
  doubtful: { icon: "⚠️", title: "Сомнительно", desc: "Есть ингредиенты, происхождение которых неизвестно. Лучше выбрать продукт с сертификатом Халяль." },
  haram: { icon: "⛔", title: "Нельзя", desc: "В составе есть запрещённые ингредиенты." },
};

function esc(s) {
  return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function renderItems(list, cls) {
  return list.map(h => `
    <div class="item ${cls}">
      <div class="name">${esc(h.name)}</div>
      <div class="found">Найдено: ${h.matched.map(esc).join(", ")}</div>
      <div class="why">${esc(h.why)}</div>
    </div>`).join("");
}

async function runCheck() {
  const text = $("text").value;
  if (!text.trim()) return;
  $("checkBtn").disabled = true;
  $("checkBtn").textContent = "Проверяю…";
  let resp;
  try {
    resp = await api("/analyze", { text });
  } catch (e) {
    resp = { status: 0, data: {} };
  }
  $("checkBtn").disabled = false;
  $("checkBtn").textContent = "Проверить";
  if (resp.status === 402 || resp.status === 401) return showPaywall();
  if (!resp.data.ok) {
    $("result").innerHTML = '<div class="card"><p>Не получилось проверить. Попробуйте ещё раз.</p></div>';
    show($("result"));
    return;
  }
  const r = resp.data.result;
  const v = VERDICT[r.verdict];
  let html = `
    <div class="verdict ${r.verdict}">
      <div class="icon">${v.icon}</div>
      <div class="title">${v.title}</div>
      <div class="desc">${v.desc}</div>
    </div>`;
  if (r.haram.length) html += `<div class="group-title">⛔ Почему нельзя</div>` + renderItems(r.haram, "haram");
  if (r.doubtful.length) html += `<div class="group-title">⚠️ Почему сомнительно</div>` + renderItems(r.doubtful, "doubtful");
  html = html.replace("</div>\n    </div>", "</div>\n    </div><button id=\"speakBtn\" class=\"btn ghost speak\">🔊 Озвучить объяснение</button>");
  $("result").innerHTML = html;
  $("speakBtn").addEventListener("click", () => toggleSpeak(r));
  show($("result"));
  speak(r);
  show($("againBtn"));
  $("result").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ===== Озвучка результата =====
function speechText(r) {
  const v = VERDICT[r.verdict];
  const parts = [v.title + ". " + v.desc];
  if (r.haram.length) {
    parts.push("Почему нельзя.");
    r.haram.forEach(h => parts.push(h.name.replace(/\(E/g, "(Е") + ". " + h.why));
  }
  if (r.doubtful.length) {
    parts.push("Почему сомнительно.");
    r.doubtful.forEach(h => parts.push(h.name + ". " + h.why));
  }
  // «E471» читаем как «Е 471»
  return parts.join(" ").replace(/\bE(\d)/g, "Е $1").replace(/[–—]/g, " до ");
}

function speak(r) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(speechText(r));
  u.lang = "ru-RU";
  const ru = speechSynthesis.getVoices().find(v => v.lang && v.lang.startsWith("ru"));
  if (ru) u.voice = ru;
  u.rate = 1;
  const btn = $("speakBtn");
  u.onstart = () => btn && (btn.textContent = "⏹ Остановить");
  u.onend = u.onerror = () => btn && (btn.textContent = "🔊 Озвучить объяснение");
  speechSynthesis.speak(u);
}

function toggleSpeak(r) {
  if (speechSynthesis.speaking) speechSynthesis.cancel();
  else speak(r);
}

function reset() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  ["progress", "textBox", "result", "againBtn", "gate"].forEach(id => show($(id), false));
  show($("start"));
  $("text").value = "";
  $("camera").value = "";
  $("gallery").value = "";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$("camera").addEventListener("change", e => handleFile(e.target.files[0]));
$("gallery").addEventListener("change", e => handleFile(e.target.files[0]));
$("manualBtn").addEventListener("click", () => {
  show($("start"), false);
  show($("textBox"));
  $("text").focus();
});
$("checkBtn").addEventListener("click", runCheck);

if (TG) { TG.ready(); TG.expand(); }
checkAccess();
$("againBtn").addEventListener("click", reset);
