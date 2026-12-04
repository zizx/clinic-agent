// Knowledge base for the FICTIONAL "Ebtisama Dental Clinic" (عيادة ابتسامة لطب الأسنان), Riyadh.
// Everything here is invented for the demo. No real people, insurers, addresses or phone numbers.
// Facts that tools also use (doctors, services, hours) come from src/clinic.js so the two never drift.

import { CLINIC } from "./clinic.js";

const svc = (id) => CLINIC.services.find((s) => s.id === id);
const priceAr = (s) => (s.price_min === s.price_max ? `${s.price_min} ريال` : `${s.price_min}–${s.price_max} ريال`);
const priceEn = (s) => (s.price_min === s.price_max ? `SAR ${s.price_min}` : `SAR ${s.price_min}–${s.price_max}`);

const serviceChunks = CLINIC.services.map((s) => ({
  id: `svc-${s.id}`,
  section: "services",
  ar: `${s.name_ar}: السعر ${priceAr(s)}، ومدة الجلسة حوالي ${s.minutes} دقيقة. ${s.note_ar}`,
  en: `${s.name_en}: price ${priceEn(s)}, about ${s.minutes} minutes per visit. ${s.note_en}`
}));

const doctorChunks = CLINIC.doctors.map((d) => ({
  id: `doc-${d.id}`,
  section: "doctors",
  ar: `${d.name_ar}، ${d.title_ar}. يقدّم: ${d.services.map((id) => svc(id).name_ar).join("، ")}. يداوم: ${d.days_ar}.`,
  en: `${d.name_en}, ${d.title_en}. Provides: ${d.services.map((id) => svc(id).name_en).join(", ")}. Works: ${d.days_en}.`
}));

export const KB = [
  {
    id: "about",
    section: "about",
    ar: "عيادة ابتسامة لطب الأسنان عيادة خيالية في الرياض لأغراض العرض التجريبي فقط. تقدّم طب الأسنان العام والتجميلي وطب أسنان الأطفال.",
    en: "Ebtisama Dental Clinic is a fictional clinic in Riyadh, used for this demo only. It offers general, cosmetic and children's dentistry."
  },
  {
    id: "hours",
    section: "hours",
    ar: "ساعات العمل: من الأحد إلى الخميس من ٩ صباحًا إلى ٩ مساءً، والسبت من ٢ ظهرًا إلى ٩ مساءً. الجمعة مغلق.",
    en: "Opening hours: Sunday to Thursday 9 am to 9 pm, Saturday 2 pm to 9 pm. Closed on Friday."
  },
  {
    id: "ramadan",
    section: "hours",
    ar: "في رمضان تتغير ساعات العمل وتُعلن قبلها. هذا عرض تجريبي فلا توجد ساعات رمضان مؤكدة الآن.",
    en: "Hours change during Ramadan and are announced in advance. This is a demo, so no Ramadan hours are set."
  },
  {
    id: "location",
    section: "location",
    ar: "الموقع: حي خيالي شمال الرياض (عنوان تجريبي غير حقيقي). العيادة في الدور الأرضي ومهيأة لكراسي العجلات.",
    en: "Location: a fictional district in north Riyadh (demo address, not real). The clinic is on the ground floor and wheelchair accessible."
  },
  {
    id: "parking",
    section: "location",
    ar: "المواقف: مواقف مجانية أمام العيادة، ومواقف مخصصة لذوي الإعاقة قرب المدخل.",
    en: "Parking: free parking in front of the clinic, with accessible spaces near the entrance."
  },
  {
    id: "payment",
    section: "payment",
    ar: "الدفع: نقدًا أو بالبطاقة البنكية (مدى أو فيزا أو ماستركارد). التقسيط متاح لعلاج التقويم فقط.",
    en: "Payment: cash or card (mada, Visa or Mastercard). Instalments are available for orthodontic treatment only."
  },
  {
    id: "insurance",
    section: "payment",
    ar: "التأمين: نقبل عددًا من شركات التأمين الطبي. هل التأمين يغطي العلاج؟ التغطية تعتمد على وثيقتك، ونتحقق منها في الاستقبال قبل العلاج. لا يمكن تأكيد التغطية عبر المحادثة.",
    en: "Insurance: we accept several medical insurers. Cover depends on your policy and is checked at reception before treatment. Cover can't be confirmed in chat."
  },
  {
    id: "cancellation",
    section: "policies",
    ar: "سياسة الإلغاء: يمكنك الإلغاء أو تغيير الموعد مجانًا (بدون رسوم) قبل الموعد بـ ٤ ساعات على الأقل. بعد ثلاث مرات عدم حضور، نطلب تأكيد الموعد في الاستقبال.",
    en: "Cancellation policy: cancel or reschedule free of charge (no fee) at least 4 hours before the appointment. After three no-shows we ask you to confirm appointments at reception."
  },
  {
    id: "first-visit",
    section: "policies",
    ar: "الزيارة الأولى: احضر قبل الموعد بعشر دقائق، ومعك الهوية وبطاقة التأمين إن وجدت. أول زيارة تشمل كشفًا وتقييمًا.",
    en: "First visit: arrive 10 minutes early with your ID and insurance card if you have one. The first visit includes an examination and assessment."
  },
  {
    id: "children",
    section: "children",
    ar: "الأطفال: نستقبل الأطفال من عمر سنتين. يجب حضور أحد الوالدين أو ولي الأمر. الطبيبة المختصة بالأطفال هي د. ريم (اسم خيالي).",
    en: "Children: we see children from age 2. A parent or guardian must attend. Our children's dentist is Dr. Reem (fictional)."
  },
  {
    id: "emergency",
    section: "safety",
    ar: "الطوارئ: في حالة نزيف لا يتوقف، أو تورم يصل للعين أو الرقبة، أو صعوبة في التنفس أو البلع، توجّه فورًا لأقرب طوارئ أو اتصل على ٩٩٧. لألم الأسنان العادي يمكن حجز موعد طارئ في نفس اليوم إن توفر.",
    en: "Emergencies: for bleeding that won't stop, swelling reaching the eye or neck, or trouble breathing or swallowing, go to the nearest ER or call 997 now. For ordinary toothache, book a same-day urgent slot if one is free."
  },
  {
    id: "no-medical-advice",
    section: "safety",
    ar: "لا نقدم تشخيصًا أو وصفات أدوية عبر المحادثة. الطبيب يقيّم الحالة في العيادة.",
    en: "We don't give diagnoses or prescribe medication in chat. A dentist assesses you at the clinic."
  },
  {
    id: "languages",
    section: "about",
    ar: "يتحدث الطاقم العربية والإنجليزية.",
    en: "Staff speak Arabic and English."
  },
  {
    id: "privacy",
    section: "about",
    ar: "هذا عرض تجريبي. لا تكتب بيانات حقيقية مثل رقم الجوال أو الهوية. المحادثات تُحفظ للاختبار وتُحذف بعد ٣٠ يومًا.",
    en: "This is a demo. Don't type real details such as a phone or ID number. Conversations are kept for testing and deleted after 30 days."
  },
  ...serviceChunks,
  ...doctorChunks
];

export function chunkText(chunk) {
  return `${chunk.ar}\n${chunk.en}`;
}
