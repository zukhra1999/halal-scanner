const $ = id => document.getElementById(id);
const show = (el, on = true) => el.classList.toggle("hidden", !on);

const TG = window.Telegram && Telegram.WebApp;
const initData = TG ? TG.initData : "";
let subscribeUrl = "";

// ===== Язык =====
function initialLang() {
  const ok = l => STR[l] ? l : null;
  const q = new URLSearchParams(location.search).get("lang");
  let saved = null;
  try { saved = localStorage.getItem("lang"); } catch (e) {}
  const tgLang = TG && TG.initDataUnsafe && TG.initDataUnsafe.user && TG.initDataUnsafe.user.language_code;
  return ok(q) || ok(saved) || ok((tgLang || "").slice(0, 2)) || "ru";
}
let lang = initialLang();
const t = k => STR[lang][k];
// без эмодзи в начале (простой цикл, чтобы работало в старых браузерах)
const plain = s => { s = String(s); let i = 0; while (i < s.length && !/[0-9A-Za-z\u00C0-\u024F\u0400-\u04FF«"]/.test(s[i])) i++; return s.slice(i); };

// ===== Мазхаб =====
let madhab = (() => { try { return localStorage.getItem("madhab"); } catch (e) { return null; } })();
if (!MADHAB_LIST.includes(madhab)) madhab = "hanafi";

function renderMadhabs() {
  $("madhabSel").innerHTML = MADHAB_LIST.map(m =>
    `<button type="button" role="radio" data-m="${m}" aria-checked="${m === madhab}" title="${t("m_" + m)}">${t("s_" + m)}</button>`).join("");
}
$("madhabSel").addEventListener("click", e => {
  const b = e.target.closest("button[data-m]");
  if (!b || b.dataset.m === madhab) return;
  madhab = b.dataset.m;
  try { localStorage.setItem("madhab", madhab); } catch (e) {}
  renderMadhabs();
  if (lastResult) renderResult(lastResult.text, false);
});

function applyLang() {
  document.documentElement.lang = lang;
  document.title = t("title");
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = plain(t(el.dataset.i18n)); });
  renderMadhabs();
  document.querySelectorAll("[data-i18n-ph]").forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
  $("langSel").value = lang;
}

function setLang(l) {
  if (!STR[l] || l === lang) return;
  lang = l;
  try { localStorage.setItem("lang", l); } catch (e) {}
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  applyLang();
  if (worker) { worker.terminate(); worker = null; } // распознавание перезагрузится с новым языком
  if (lastResult) renderResult(lastResult.text, false);
  if (!$("gate").classList.contains("hidden")) checkAccess();
}

$("langSel").innerHTML = LANG_LIST.map(([c, n]) => `<option value="${c}">${n}</option>`).join("");
$("langSel").addEventListener("change", e => setLang(e.target.value));

let aiOcr = false; // сервер умеет читать состав ИИ
async function api(path, body, timeout) {
  const ctrl = window.AbortController ? new AbortController() : null;
  const timer = setTimeout(() => ctrl && ctrl.abort(), timeout || 15000);
  try {
    var r = await fetch(CONFIG.BACKEND_URL + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData, ...body }),
      signal: ctrl ? ctrl.signal : undefined,
    });
  } finally { clearTimeout(timer); }
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

// ===== Доступ: проверка подписки на сервере =====
async function checkAccess() {
  show($("gate"));
  show($("start"), false);
  ["subscribeBtn", "recheckBtn", "botLink"].forEach(id => show($(id), false));

  if (!initData) {
    $("gateText").textContent = t("onlyTg");
    $("botLink").href = "https://t.me/" + CONFIG.BOT_USERNAME;
    show($("botLink"));
    return;
  }
  $("gateText").textContent = t("checking");
  try {
    const { data } = await api("/access", {});
    aiOcr = !!data.ai_ocr;
    show($("aiNote"), aiOcr);
    subscribeUrl = data.subscribe_url || "";
    if (data.subscribed) {
      freeNow = null; show($("freeBar"), false);
      show($("gate"), false);
      show($("start"));
      return;
    }
    freeTotal = data.free_total || 3;
    if (data.free_left > 0) {
      setFree(data.free_left);
      show($("gate"), false);
      show($("start"));
      return;
    }
    showPaywall(true);
  } catch (e) {
    $("gateText").textContent = t("noServer");
    show($("recheckBtn"));
  }
}

let freeTotal = 3, freeNow = null;
function setFree(n) {
  freeNow = n;
  $("freeText").textContent = n === 0 ? t("freeLast") : t("freeLeft").replace("{n}", n).replace("{t}", freeTotal);
  show($("freeBar"), n !== null);
}
$("freeSub").addEventListener("click", () => openSubscribe());

function showPaywall(freeUsed) {
  ["progress", "textBox", "result", "againBtn", "start", "freeBar", "cropBox"].forEach(id => show($(id), false));
  show($("gate"));
  $("gateText").textContent = t(freeUsed || freeNow !== null ? "freeOver" : "paywall");
  show($("subscribeBtn"));
  show($("recheckBtn"));
}

$("subscribeBtn").addEventListener("click", () => openSubscribe());
function openSubscribe() {
  if (!subscribeUrl) return;
  if (TG && /^https:\/\/t\.me\//.test(subscribeUrl)) TG.openTelegramLink(subscribeUrl);
  else if (TG) TG.openLink(subscribeUrl);
  else location.href = subscribeUrl;
}
$("recheckBtn").addEventListener("click", checkAccess);

// ===== Распознавание текста =====
let worker = null;

// Библиотеку распознавания грузим только когда она нужна
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
    const timer = setTimeout(() => reject(new Error("timeout")), 30000);
    s.onload = () => { clearTimeout(timer); resolve(); };
    s.onerror = () => { clearTimeout(timer); reject(new Error("load")); };
    document.head.appendChild(s);
  });
}

async function getWorker(onProgress) {
  await loadTesseract();
  if (!worker) {
    worker = await Tesseract.createWorker(OCR_LANGS[lang], 1, {
      logger: m => onProgress && onProgress(m),
    });
  }
  return worker;
}

// ===== Подготовка фото =====
let srcImg = null;      // исходное фото
let sel = null;         // выделение в координатах исходного фото {x,y,w,h}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

// Вырезаем область, масштабируем так, чтобы мелкий шрифт стал крупнее, ч/б и автоконтраст
function prepareImage(img, r) {
  r = r || { x: 0, y: 0, w: img.width, h: img.height };
  const target = sel ? 2200 : 2400;                        // длинная сторона после масштаба
  const k = Math.min(sel ? 4 : 1.5, target / Math.max(r.w, r.h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(r.w * k));
  c.height = Math.max(1, Math.round(r.h * k));
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height), p = d.data, n = p.length / 4;
  const g = new Uint8ClampedArray(n), hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) { g[i] = 0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2]; hist[g[i]]++; }
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.01) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > n * 0.01) { hi = v; break; } }
  // Светлый текст на тёмном фоне переворачиваем
  let sum = 0; for (let i = 0; i < n; i += 7) sum += g[i];
  const invert = sum / (n / 7) < 110;
  const s = 255 / Math.max(1, hi - lo);
  for (let i = 0; i < n; i++) {
    let v = (g[i] - lo) * s;
    if (invert) v = 255 - v;
    p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = v;
  }
  ctx.putImageData(d, 0, 0);
  return c;
}

// Картинка для ИИ: цветная, длинная сторона до 1600, JPEG
function aiImage(img, r) {
  r = r || { x: 0, y: 0, w: img.width, h: img.height };
  const k = Math.min(rect2k(r), 1600 / Math.max(r.w, r.h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(r.w * k));
  c.height = Math.max(1, Math.round(r.h * k));
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}
function rect2k(r) { return Math.max(r.w, r.h) < 800 ? 2 : 1; }

// ===== Выделение состава пальцем =====
const cropCanvas = $("cropCanvas");
let drag = null;

function drawCrop(rect) {
  const ctx = cropCanvas.getContext("2d");
  ctx.drawImage(srcImg, 0, 0, cropCanvas.width, cropCanvas.height);
  if (!rect) return;
  const k = cropCanvas.width / srcImg.width;
  const x = rect.x * k, y = rect.y * k, w = rect.w * k, h = rect.h * k;
  ctx.fillStyle = "rgba(0,0,0,.55)";
  ctx.fillRect(0, 0, cropCanvas.width, y);
  ctx.fillRect(0, y + h, cropCanvas.width, cropCanvas.height - y - h);
  ctx.fillRect(0, y, x, h);
  ctx.fillRect(x + w, y, cropCanvas.width - x - w, h);
  ctx.strokeStyle = "#e7c873"; ctx.lineWidth = Math.max(3, cropCanvas.width / 200);
  ctx.strokeRect(x, y, w, h);
}

function pointOnImage(e) {
  const b = cropCanvas.getBoundingClientRect();
  const k = srcImg.width / b.width;
  return { x: Math.max(0, Math.min(srcImg.width, (e.clientX - b.left) * k)), y: Math.max(0, Math.min(srcImg.height, (e.clientY - b.top) * k)) };
}

const CROP_ENABLED = false; // выделение пальцем выключено по просьбе владельца
if (CROP_ENABLED) cropCanvas.addEventListener("pointerdown", e => { cropCanvas.setPointerCapture(e.pointerId); drag = pointOnImage(e); });
cropCanvas.addEventListener("pointermove", e => {
  if (!drag) return;
  const p = pointOnImage(e);
  sel = { x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) };
  drawCrop(sel);
});
cropCanvas.addEventListener("pointerup", () => {
  drag = null;
  if (sel && (sel.w < srcImg.width * 0.05 || sel.h < srcImg.height * 0.02)) { sel = null; drawCrop(null); }
});

async function handleFile(file) {
  if (!file) return;
  if (freeNow === 0) return showPaywall(true);
  show($("start"), false);
  try { srcImg = await loadImage(file); } catch (e) { show($("start")); return; }
  sel = null;
  const k = Math.min(1, 1400 / Math.max(srcImg.width, srcImg.height));
  cropCanvas.width = Math.round(srcImg.width * k);
  cropCanvas.height = Math.round(srcImg.height * k);
  drawCrop(null);
  show($("cropBox"));
  $("cropBox").scrollIntoView({ behavior: "smooth", block: "start" });
  loadTesseract().catch(() => {}); // заранее начинаем грузить распознавание
}

$("cropGo").addEventListener("click", () => runOcr(null));

async function runOcr(rect) {
  show($("cropBox"), false);
  show($("progress"));
  const canvas = prepareImage(srcImg, rect);
  $("preview").src = canvas.toDataURL("image/jpeg", 0.7);
  // 1) Сначала ИИ на сервере: отправляем только выделенную часть, в цвете
  if (aiOcr) {
    setProgress(0.4, t("reading"));
    try {
      const { status, data } = await api("/ocr", { image: aiImage(srcImg, rect), lang }, 40000);
      if (status === 200 && data.ok) {
        const r = processOcr(data.text || "", lang, data.none ? 0 : 90);
        if (rect || !r.foundStart) r.foundStart = true;
        $("text").value = r.text;
        show($("progress"), false);
        show($("textBox"));
        if (data.none || r.poor) {
          $("ocrWarnText").textContent = t(data.none ? "noIngr" : "ocrPoor");
          show($("ocrWarn"));
          $("textBox").scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        runCheck();
        return;
      }
      if (status === 429) { $("ocrWarnText").textContent = t("aiLimit"); show($("ocrWarn")); }
    } catch (e) { console.warn("ai ocr", e); }
    // не получилось — читаем на телефоне
  }
  setProgress(0, t("loadingOcr"));
  try {
    const w = await getWorker(m => {
      if (m.status === "recognizing text") setProgress(m.progress, t("reading"));
      else if (m.status && m.status.includes("loading")) setProgress(m.progress * 0.3, t("loadingFirst"));
    });
    // Выделенный кусок — один блок текста
    await w.setParameters({ tessedit_pageseg_mode: rect ? "6" : "3", preserve_interword_spaces: "1" });
    const { data } = await w.recognize(canvas);
    const r = processOcr(data.text, lang, data.confidence);
    // Если выделил сам — слово «Состав» может не попасть, это нормально
    if (rect && !r.foundStart) r.foundStart = true;
    $("text").value = r.text;
    show($("progress"), false);
    show($("textBox"));
    if (r.poor) {
      $("ocrWarnText").textContent = t("ocrPoor");
      show($("ocrWarn"));
      $("textBox").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (!r.foundStart) { $("ocrWarnText").textContent = t("noStart"); show($("ocrWarn")); }
    runCheck();
  } catch (e) {
    console.error(e);
    setProgress(0, t("ocrFail"));
    show($("textBox"));
    show($("againBtn"));
  }
}

function cleanText(s) {
  return s.replace(/-\n/g, "").replace(/\s*\n\s*/g, " ").replace(/\s{2,}/g, " ").trim();
}

function setProgress(p, text) {
  $("barFill").style.width = Math.round(p * 100) + "%";
  $("progressText").textContent = text;
}

// ===== Результат =====
let lastResult = null;

function esc(s) {
  return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

const BADGE = {
  halal: '<path d="M8 12.5l3 3 5.5-6" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  doubtful: '<path d="M12 7v6M12 16.5v.5" fill="none" stroke-width="2.8" stroke-linecap="round"/>',
  haram: '<path d="M8.5 8.5l7 7M15.5 8.5l-7 7" fill="none" stroke-width="2.6" stroke-linecap="round"/>',
};

function renderItems(list, cls) {
  return list.map(h => `
    <div class="item ${cls}">
      <div>
        <div class="name">${esc(h.name)}</div>
        <div class="chips">${h.matched.map(m => `<span class="chip">${esc(m)}</span>`).join("")}</div>
        <div class="why">${esc(h.why)}</div>
      </div>
    </div>`).join("");
}

async function runCheck() {
  const text = $("text").value;
  if (!text.trim()) return;
  await renderResult(text, true);
}

async function renderResult(text, speakNow) {
  $("checkBtn").disabled = true;
  $("checkBtn").textContent = plain(t("checkingBtn"));
  let resp;
  try {
    resp = await api("/analyze", { text, lang, madhab });
  } catch (e) {
    resp = { status: 0, data: {} };
  }
  $("checkBtn").disabled = false;
  $("checkBtn").textContent = plain(t("check"));
  if (resp.status === 402) return showPaywall(true);
  if (resp.status === 401) return showPaywall();
  if (!resp.data.ok) {
    $("result").innerHTML = `<div class="card"><p>${esc(t("checkFail"))}</p></div>`;
    show($("result"));
    return;
  }
  const r = resp.data.result;
  lastResult = { text, r };
  if (resp.data.free_left !== null && resp.data.free_left !== undefined) setFree(resp.data.free_left);
  const [title, desc] = t("v_" + r.verdict);
  let html = `
    <div class="verdict ${r.verdict}">
      <div class="badge"><svg viewBox="0 0 24 24">${BADGE[r.verdict]}</svg></div>
      <div class="title">${esc(title)}</div>
      <div class="desc">${esc(desc)}</div>
      <div class="mz">${esc(t("byMadhab"))}: ${esc(t("m_" + (r.madhab || madhab)))}</div>
    </div>
    <button id="speakBtn" class="btn ghost speak"><svg class="ico"><use href="#i-sound"/></svg><span>${esc(plain(t("speak")))}</span></button>
    <p id="noVoice" class="muted small center-text hidden">${esc(t("noVoice"))}</p>`;
  if (r.haram.length) html += `<div class="group-title">${esc(t("whyHaram"))}</div>` + renderItems(r.haram, "haram");
  if (r.doubtful.length) html += `<div class="group-title">${esc(t("whyDoubt"))}</div>` + renderItems(r.doubtful, "doubtful");
  if (r.allowed && r.allowed.length) html += `<div class="group-title">${esc(t("allowed"))}</div>` + renderItems(r.allowed, "allowed");
  $("result").innerHTML = html;
  $("speakBtn").addEventListener("click", () => toggleSpeak(r));
  show($("result"));
  show($("againBtn"));
  if (speakNow) {
    speak(r);
    $("result").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

// ===== Озвучка =====
function speechText(r) {
  const [title, desc] = t("v_" + r.verdict);
  const strip = plain;
  const parts = [title + ". " + desc];
  if (r.haram.length) {
    parts.push(strip(t("whyHaram")) + ".");
    r.haram.forEach(h => parts.push(h.name + ". " + h.why));
  }
  if (r.doubtful.length) {
    parts.push(strip(t("whyDoubt")) + ".");
    r.doubtful.forEach(h => parts.push(h.name + ". " + h.why));
  }
  let s = parts.join(" ");
  if (lang !== "en" && lang !== "uz") s = s.replace(/\bE(\d)/g, "Е $1"); // кириллическое «Е»
  return s.replace(/[–—]/g, " - ");
}

function findVoice() {
  const want = VOICE_LANGS[lang];
  const voices = speechSynthesis.getVoices();
  return voices.find(v => v.lang && v.lang.replace("_", "-").toLowerCase() === want.toLowerCase())
    || voices.find(v => v.lang && v.lang.toLowerCase().startsWith(lang));
}

function speak(r) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const voice = findVoice();
  if (!voice && lang !== "ru" && lang !== "en") {
    // Голоса для этого языка на телефоне нет: не читаем чужим голосом
    show($("noVoice"));
    return;
  }
  const u = new SpeechSynthesisUtterance(speechText(r));
  u.lang = VOICE_LANGS[lang];
  if (voice) u.voice = voice;
  const btn = $("speakBtn");
  const lbl = btn && btn.querySelector("span");
  u.onstart = () => lbl && (lbl.textContent = plain(t("stop")));
  u.onend = u.onerror = () => lbl && (lbl.textContent = plain(t("speak")));
  speechSynthesis.speak(u);
}

function toggleSpeak(r) {
  if (speechSynthesis.speaking) speechSynthesis.cancel();
  else speak(r);
}

function reset() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  ["progress", "textBox", "result", "againBtn", "gate", "ocrWarn", "cropBox"].forEach(id => show($(id), false));
  show($("start"));
  lastResult = null;
  $("text").value = "";
  $("camera").value = "";
  $("gallery").value = "";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$("camera").addEventListener("change", e => handleFile(e.target.files[0]));
$("gallery").addEventListener("change", e => handleFile(e.target.files[0]));
$("manualBtn").addEventListener("click", () => {
  if (freeNow === 0) return showPaywall(true);
  show($("start"), false);
  show($("textBox"));
  $("text").focus();
});
$("checkBtn").addEventListener("click", () => { show($("ocrWarn"), false); runCheck(); });
$("retakeBtn").addEventListener("click", () => { show($("ocrWarn"), false); reset(); $("camera").click(); });
$("againBtn").addEventListener("click", reset);

if (TG) {
  TG.ready(); TG.expand();
  try { TG.setHeaderColor("#0f5c4a"); TG.setBackgroundColor(TG.colorScheme === "dark" ? "#0e1513" : "#f3f1ea"); } catch (e) {}
  if (TG.colorScheme === "dark") document.documentElement.dataset.theme = "dark";
}
// ===== Ярлык на экране «Домой» (Telegram 8.0+) =====
function setupHomeScreen() {
  if (!TG || !TG.isVersionAtLeast || !TG.isVersionAtLeast("8.0") || !TG.checkHomeScreenStatus) return;
  const btn = $("homeBtn");
  TG.checkHomeScreenStatus(status => {
    // unsupported — телефон не умеет, added — уже добавлено
    show(btn, status === "missed" || status === "unknown");
  });
  btn.addEventListener("click", () => TG.addToHomeScreen());
  TG.onEvent("homeScreenAdded", () => {
    show(btn, false);
    try { TG.showAlert(t("homeDone")); } catch (e) {}
  });
}

window.__started = true;
setupHomeScreen();
applyLang();
checkAccess();
