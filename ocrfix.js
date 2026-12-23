// Обработка распознанного текста: вырезаем сам состав, чиним буквы-двойники, оцениваем качество.

// Слово, с которого начинается состав, на наших языках
const START_RE = /(состав|ingredients?|құрамы|курамы|tarkibi|таркиби|tarkib)\s*[:：.\-]?/i;
// С чего обычно начинается текст после состава
const END_RE = /(срок\s*годност|годен\s*до|хранить|услови[яе]\s*хранен|пищевая\s*ценност|энергетическ|изготовител|производител|ГОСТ|ТУ\s*\d|масса\s*нетто|нетто|best\s*before|storage|nutrition|сақтау|сактоо|saqlash|ишлаб\s*чиқар|контрол|контро\s|штрих|дата\s*изготовлен|срок|хранен|белки\s*[:\d]|углевод|ккал|кдж|\d+\s*°|\d+\s*сут)/i;

// Латинские буквы, похожие на кириллические (и частые ошибки распознавания)
const LAT2CYR = { A: "А", B: "В", C: "С", E: "Е", H: "Н", K: "К", M: "М", O: "О", P: "Р", T: "Т", X: "Х", Y: "У",
  a: "а", c: "с", e: "е", o: "о", p: "р", x: "х", y: "у", g: "д", n: "п", u: "и", m: "т", r: "г", b: "ь", k: "к" };
const CYR = /[\u0400-\u04FF]/;
const LAT = /[A-Za-z]/;

function fixLookalikes(text, cyrillicMain) {
  return text.replace(/[A-Za-z\u0400-\u04FF]+/g, w => {
    if (/^[EeЕе]\d/.test(w)) return w;                 // E-коды не трогаем
    const mixed = CYR.test(w) && LAT.test(w);
    // Слово целиком латиницей в русском тексте: чиним, только если все буквы «двойники»
    const allLat = !CYR.test(w) && cyrillicMain && w.length >= 3 && [...w].every(ch => LAT2CYR[ch]);
    if (!mixed && !allLat) return w;
    return [...w].map(ch => LAT2CYR[ch] || ch).join("");
  });
}

// Похоже ли слово на настоящее (буквы одного алфавита, есть гласные, не мусор)
function looksLikeWord(w) {
  if (w.length < 3) return false;
  if (/^[EeЕе]\d{3,4}[a-zа-я]?$/.test(w)) return true;
  const letters = w.replace(/[^A-Za-z\u0400-\u04FF]/g, "");
  if (letters.length < w.length * 0.8) return false;
  if (CYR.test(letters) && LAT.test(letters)) return false;
  return /[аеёиоуыэюяәіөүұaeiouy]/i.test(letters);
}

function processOcr(raw, lang, confidence) {
  let text = raw.replace(/-\n/g, "").replace(/\s*\n\s*/g, " ").replace(/[|_]+/g, " ").replace(/\s{2,}/g, " ").trim();
  let foundStart = false;
  const m = text.match(START_RE);
  if (m) {
    foundStart = true;
    text = text.slice(m.index + m[0].length);
    const e = text.search(END_RE);
    if (e > 10) text = text.slice(0, e);
    text = text.replace(/[\s.,;]+$/, "");
  }
  const cyrMain = lang !== "en" && lang !== "uz" ||
    (text.match(/[\u0400-\u04FF]/g) || []).length > (text.match(/[A-Za-z]/g) || []).length;
  text = fixLookalikes(text, cyrMain).trim();

  const tokens = text.split(/[\s,;:()«»"]+/).filter(Boolean);
  const good = tokens.filter(looksLikeWord).length;
  const ratio = tokens.length ? good / tokens.length : 0;
  // Плохо, если мало слов, много мусора или низкая уверенность распознавания
  const poor = tokens.length < 3 || ratio < 0.65 || (confidence != null && confidence < 55);
  return { text, foundStart, ratio, poor };
}

if (typeof window !== "undefined") window.processOcr = processOcr;
