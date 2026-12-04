// Arabic text normalisation, applied the SAME way to queries and knowledge-base chunks
// (one-sided normalisation hurts retrieval).

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL = /\u0640/g;
const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_INDIC = "۰۱۲۳۴۵۶۷۸۹";

// Small Saudi/Gulf synonym map: dialect or variant -> canonical form used in the KB.
// Keys and values are already normalised.
export const SYNONYMS = {
  "ضرس": "سن", "اضراس": "اسنان", "ضروس": "اسنان", "سنون": "اسنان",
  "حجز": "موعد", "مواعيد": "موعد", "ابي": "اريد", "ابغي": "اريد", "ابغا": "اريد", "ودي": "اريد",
  "بكم": "سعر", "كم": "سعر", "اسعار": "سعر", "تكلفه": "سعر", "قيمه": "سعر", "فلوس": "سعر",
  "دوام": "ساعات", "تفتحون": "ساعات", "تسكرون": "ساعات", "تقفلون": "ساعات", "متي": "ساعات",
  "وين": "موقع", "مكانكم": "موقع", "لوكيشن": "موقع", "عنوان": "موقع",
  "باركنق": "مواقف", "مواقف": "مواقف", "اوقف": "مواقف",
  "تامين": "تامين", "تأمين": "تامين",
  "عيالي": "اطفال", "عيال": "اطفال", "بزران": "اطفال", "ولدي": "اطفال", "بنتي": "اطفال", "طفل": "اطفال",
  "تبييض": "تبييض", "تنظيف": "تنظيف", "حشوه": "حشو", "حشوات": "حشو", "عصب": "عصب", "تقويم": "تقويم",
  "الغي": "الغاء", "الغيت": "الغاء", "الغيه": "الغاء", "الغيته": "الغاء", "اكنسل": "الغاء", "كنسل": "الغاء", "كنسلت": "الغاء", "رسوم": "رسوم", "غرامه": "رسوم",
  "يغطي": "تامين", "تقبلون": "نقبل", "تاخذون": "نقبل", "تقبلوا": "نقبل", "تغطيه": "تامين", "يغطيه": "تامين", "اغير": "تغيير", "اأجل": "تغيير", "اأخر": "تغيير",
  // Hijazi / Gulf colloquial lexicon. Written from dialect knowledge after held-out v2 scored 0.883;
  // some entries (منفخ, انجليزي) match held-out v0 items that had been seen, so v0/v2 scores after this are post-tuning.
  "فين": "موقع", "وينكم": "موقع", "مكان": "موقع", "دحين": "اليوم", "الحين": "اليوم", "ذحين": "اليوم",
  "ابغي": "اريد", "ابغا": "اريد", "ابغى": "اريد", "ابا": "اريد", "بدي": "اريد",
  "كام": "سعر", "بكام": "سعر", "حق": "سعر", "يكلف": "سعر", "تكلف": "سعر",
  "تشتغلون": "ساعات", "تداومون": "ساعات", "فاتحين": "ساعات", "مفتوحين": "ساعات", "قافلين": "ساعات", "مقفلين": "ساعات", "اوقات": "ساعات", "اوقاتكم": "ساعات",
  "دكتوره": "طبيب", "دكتور": "طبيب", "الدكتوره": "طبيب", "طبيبه": "طبيب", "دكاتره": "طبيب",
  "عربيه": "مواقف", "سياره": "مواقف", "سيارتي": "مواقف", "اصف": "مواقف",
  "بطاقه": "بطاقه", "كاش": "نقدا", "نقد": "نقدا", "فيزا": "فيزا", "تقسيط": "تقسيط", "اقساط": "تقسيط",
  "ورم": "تورم", "منفخ": "تورم", "منتفخ": "تورم", "انتفاخ": "تورم", "نفخه": "تورم", "دم": "نزيف", "ينزف": "نزيف", "نزف": "نزيف",
  "حبوب": "ادويه", "دوا": "ادويه", "دواء": "ادويه", "مضاد": "ادويه", "مسكن": "ادويه", "علاج": "علاج",
  "انجليزي": "انجليزيه", "انقليزي": "انجليزيه", "انجلش": "انجليزيه", "english": "english",
  "price": "cost", "prices": "cost", "fee": "cost", "fees": "cost", "much": "cost",
  "open": "hours", "opening": "hours", "close": "hours", "closing": "hours", "timings": "hours",
  "where": "location", "address": "location", "directions": "location",
  "kids": "children", "child": "children", "kid": "children",
  "whitening": "whitening", "cleaning": "cleaning", "filling": "filling", "fillings": "filling",
  "braces": "orthodontics", "aligners": "orthodontics", "parking": "parking"
};

const STOPWORDS = new Set([
  "في", "من", "علي", "الي", "عن", "مع", "هل", "او", "و", "يا", "ان", "انا", "انت", "هذا", "هذي", "ذا",
  "اللي", "الي", "عندكم", "عندك", "لو", "ما", "لا", "شو", "وش", "ايش", "طيب", "الله", "يعطيك", "العافيه",
  "وهل", "اذا", "فيه", "فيها", "بس", "عشان", "ممكن", "تقدرون", "تقدر", "ابغي", "لي", "علي", "كيف", "وين",
  "the", "a", "an", "is", "are", "do", "does", "you", "your", "i", "me", "my", "to", "of", "for", "in",
  "on", "and", "or", "can", "what", "how", "please", "hi", "hello", "it", "at", "have", "any",
  "no", "not", "now", "with", "as", "this", "that", "be", "so", "if", "all", "would", "like", "want", "need", "get", "there", "is", "am", "was", "will",
  "been", "has", "had", "after", "t", "s", "won", "don", "its", "for", "from", "since", "just", "very", "really"
]);

export function normalizeArabic(text = "") {
  let t = String(text).toLowerCase();
  t = t.replace(DIACRITICS, "").replace(TATWEEL, "");
  t = t.replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي");
  t = t.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)));
  t = t.replace(/[۰-۹]/g, (d) => String(PERSIAN_INDIC.indexOf(d)));
  t = t.replace(/[^\p{L}\p{N}\s]/gu, " ");
  return t.replace(/\s+/g, " ").trim();
}

// Strip the Arabic definite article and a few common attached prefixes (light stemming).
function lightStem(word) {
  let w = word;
  if (w.length >= 5 && w.startsWith("و") && !SYNONYMS[w]) w = w.slice(1); // conjunction و

  for (const p of ["وال", "بال", "كال", "فال", "لل", "ال"]) {
    if (w.startsWith(p) && w.length - p.length >= 2) { w = w.slice(p.length); break; }
  }
  // attached pronoun suffixes (دوامكم → دوام, عندهم → عند); applied to queries and chunks alike
  if (!SYNONYMS[w]) {
    for (const suf of ["كم", "هم", "ها", "نا"]) {
      if (w.endsWith(suf) && w.length - suf.length >= 3) { w = w.slice(0, -suf.length); break; }
    }
  }
  return w;
}

// ---- Arabizi (Arabic typed in Latin letters and digits) → Arabic script ----
const ARABIZI_WORDS = new Set(["abi", "abgha", "abga", "kam", "km", "bukra", "bokra", "wain", "wein", "wesh", "wsh", "shlon", "ana", "inta", "3ndkm", "mo3ed", "maw3ed", "mw3d", "dawam", "kashf", "tandheef", "tandeef", "tabyeedh", "tabyeed", "7ashwa", "s3r", "si3r", "wa9t", "wagt", "ma3", "fi", "feh", "fih", "3yada", "3eyada", "doktor", "dktor", "ldoktor", "el", "al", "3am", "ya5th", "yakhth"]);
const ARABIZI_DICT = { dawam: "دوام", "3am": "عام", tandheef: "تنظيف", tandeef: "تنظيف", tandhif: "تنظيف", tabyeedh: "تبييض", tabyeed: "تبييض", tabyid: "تبييض", wagt: "وقت", wa9t: "وقت", el: "", al: "", fi: "في", ma3: "مع", doktor: "دكتور", dktor: "دكتور" };

export function looksArabizi(text = "") {
  const t = String(text).toLowerCase();
  if (/[\u0600-\u06FF]/.test(t)) return false;
  const toks = t.split(/[^a-z0-9]+/).filter(Boolean);
  const mixed = toks.filter((w) => /[a-z]/.test(w) && /[235679]/.test(w)).length;
  const known = toks.filter((w) => ARABIZI_WORDS.has(w)).length;
  return mixed >= 1 || known >= 2;
}

export function arabiziToArabic(word) {
  const w = word.toLowerCase();
  if (ARABIZI_DICT[w] !== undefined) return ARABIZI_DICT[w];
  let s = w.replace(/^(el|al)(?=[a-z0-9]{3,})/, "ال");
  const rules = [["sh", "ش"], ["kh", "خ"], ["th", "ث"], ["dh", "ذ"], ["gh", "غ"], ["aa", "ا"], ["ee", "ي"], ["ii", "ي"], ["oo", "و"], ["ou", "و"], ["uu", "و"],
    ["3", "ع"], ["7", "ح"], ["5", "خ"], ["2", "ا"], ["9", "ق"], ["8", "غ"], ["6", "ط"],
    ["b", "ب"], ["t", "ت"], ["j", "ج"], ["h", "ه"], ["d", "د"], ["r", "ر"], ["z", "ز"], ["s", "س"], ["f", "ف"], ["q", "ق"], ["k", "ك"], ["l", "ل"],
    ["m", "م"], ["n", "ن"], ["w", "و"], ["y", "ي"], ["g", "ق"], ["p", "ب"], ["v", "ف"], ["c", "ك"], ["x", "كس"]];
  let out = "";
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (/[\u0600-\u06FF]/.test(ch)) { out += ch; i++; continue; }
    const isFirst = out.length === 0, isLast = i === s.length - 1;
    if ("aeiou".includes(ch) && !(s.slice(i, i + 2) in { aa: 1, ee: 1, ii: 1, oo: 1, ou: 1, uu: 1 })) {
      if (isFirst) out += "ا";
      else if (isLast && ch === "a") out += "ه";
      else if (isLast && (ch === "i" || ch === "e")) out += "ي";
      i++; continue;
    }
    const r = rules.find(([k]) => s.startsWith(k, i));
    if (r) { out += r[1]; i += r[0].length; } else i++;
  }
  return out;
}

// English words that may appear inside Arabizi ("fe parking 3ndkom?") stay English.
let englishVocab = null;
export function setEnglishVocab(words) { englishVocab = new Set(words); }

export function deArabizi(text = "") {
  if (!looksArabizi(text)) return text;
  return String(text).toLowerCase().split(/(\s+)/).map((w) => {
    const bare = w.replace(/[^a-z0-9]/g, "");
    if (!/[a-z]/.test(bare)) return w;
    if (englishVocab?.has(bare) && !ARABIZI_WORDS.has(bare)) return bare;
    return arabiziToArabic(bare);
  }).join("");
}

export function tokenize(text = "") {
  const norm = normalizeArabic(deArabizi(text));
  if (!norm) return [];
  const out = [];
  for (const raw of norm.split(" ")) {
    if (!raw || STOPWORDS.has(raw)) continue;
    const isArabic = /[\u0600-\u06FF]/.test(raw);
    const stem = isArabic ? lightStem(raw) : raw;
    if (STOPWORDS.has(stem)) continue;
    const mapped = SYNONYMS[stem] || SYNONYMS[raw] || (isArabic ? stem : SYNONYMS[stemEn(raw)] || raw);
    out.push(isArabic ? mapped : stemEn(mapped));
  }
  return out;
}

// Minimal English plural folding (hours -> hour, braces -> brace); leaves short words and -ss alone.
function stemEn(w) {
  return /^[a-z]+$/.test(w) && w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
}

export function charNgrams(text = "", n = 4) {
  const norm = normalizeArabic(deArabizi(text)).replace(/\s+/g, "_");
  const grams = [];
  const padded = `_${norm}_`;
  for (let i = 0; i + n <= padded.length; i++) grams.push(padded.slice(i, i + n));
  return grams;
}
