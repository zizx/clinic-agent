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
  "no", "not", "now", "with", "as", "this", "that", "be", "so", "if", "all", "would", "like", "want", "need", "get", "there", "is", "am", "was", "will"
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
  return w;
}

export function tokenize(text = "") {
  const norm = normalizeArabic(text);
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
  const norm = normalizeArabic(text).replace(/\s+/g, "_");
  const grams = [];
  const padded = `_${norm}_`;
  for (let i = 0; i + n <= padded.length; i++) grams.push(padded.slice(i, i + n));
  return grams;
}
