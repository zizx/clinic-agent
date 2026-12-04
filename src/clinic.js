// Single source of truth for the fictional clinic's structured facts.
// Used by the knowledge base (src/kb.js) and the tools (src/tools.js).

export const CLINIC = {
  name_ar: "عيادة ابتسامة لطب الأسنان",
  name_en: "Ebtisama Dental Clinic",
  timezone: "Asia/Riyadh",
  // Opening hours per weekday (0 = Sunday ... 6 = Saturday). null = closed.
  hours: {
    0: [9, 21], 1: [9, 21], 2: [9, 21], 3: [9, 21], 4: [9, 21], 5: null, 6: [14, 21]
  },
  slot_minutes: 30,
  booking_horizon_days: 14,
  services: [
    { id: "checkup", name_ar: "كشف وتقييم", name_en: "Check-up and assessment", minutes: 30, price_min: 150, price_max: 150,
      note_ar: "يشمل فحص الأسنان والأشعة البسيطة عند الحاجة.", note_en: "Includes an exam and simple X-rays if needed." },
    { id: "cleaning", name_ar: "تنظيف الأسنان", name_en: "Cleaning", minutes: 30, price_min: 200, price_max: 300,
      note_ar: "يُنصح به كل ٦ أشهر.", note_en: "Recommended every 6 months." },
    { id: "filling", name_ar: "حشو", name_en: "Filling", minutes: 60, price_min: 250, price_max: 450,
      note_ar: "السعر حسب حجم الحشوة ونوعها، ويحدده الطبيب بعد الكشف.", note_en: "Price depends on size and material; the dentist confirms it after the exam." },
    { id: "root_canal", name_ar: "علاج عصب", name_en: "Root canal treatment", minutes: 60, price_min: 900, price_max: 1600,
      note_ar: "قد يحتاج أكثر من جلسة.", note_en: "May need more than one visit." },
    { id: "whitening", name_ar: "تبييض الأسنان", name_en: "Teeth whitening", minutes: 60, price_min: 800, price_max: 1200,
      note_ar: "جلسة في العيادة، وليس لمن هم دون ١٨ سنة.", note_en: "In-clinic session; not for under-18s." },
    { id: "orthodontics", name_ar: "استشارة تقويم", name_en: "Orthodontic consultation", minutes: 30, price_min: 200, price_max: 200,
      note_ar: "استشارة فقط؛ خطة التقويم وسعرها بعد الفحص.", note_en: "Consultation only; the treatment plan and price follow the exam." },
    { id: "kids", name_ar: "طب أسنان الأطفال", name_en: "Children's dentistry", minutes: 30, price_min: 150, price_max: 350,
      note_ar: "من عمر سنتين، مع حضور ولي الأمر.", note_en: "From age 2, with a parent or guardian." },
    { id: "urgent", name_ar: "موعد طارئ لألم الأسنان", name_en: "Urgent toothache slot", minutes: 30, price_min: 200, price_max: 200,
      note_ar: "في نفس اليوم إن توفر.", note_en: "Same day if available." }
  ],
  doctors: [
    { id: "dr_sara", name_ar: "د. سارة (اسم خيالي)", name_en: "Dr. Sara (fictional)",
      title_ar: "طبيبة أسنان عامة", title_en: "General dentist",
      services: ["checkup", "cleaning", "filling", "whitening", "urgent"],
      days: [0, 1, 2, 3, 4], days_ar: "الأحد إلى الخميس", days_en: "Sunday to Thursday" },
    { id: "dr_fahad", name_ar: "د. فهد (اسم خيالي)", name_en: "Dr. Fahad (fictional)",
      title_ar: "أخصائي علاج العصب والتقويم", title_en: "Root canal and orthodontics specialist",
      services: ["checkup", "root_canal", "orthodontics", "urgent"],
      days: [0, 2, 4, 6], days_ar: "الأحد والثلاثاء والخميس والسبت", days_en: "Sunday, Tuesday, Thursday and Saturday" },
    { id: "dr_reem", name_ar: "د. ريم (اسم خيالي)", name_en: "Dr. Reem (fictional)",
      title_ar: "طبيبة أسنان أطفال", title_en: "Children's dentist",
      services: ["kids", "checkup", "cleaning"],
      days: [1, 3, 6], days_ar: "الاثنين والأربعاء والسبت", days_en: "Monday, Wednesday and Saturday" }
  ]
};

export const SERVICE_IDS = CLINIC.services.map((s) => s.id);
export const DOCTOR_IDS = CLINIC.doctors.map((d) => d.id);
