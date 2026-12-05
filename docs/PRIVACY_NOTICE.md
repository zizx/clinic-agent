# Privacy notice: clinic-agent demo

Reviewed by copy review on 2026-12-04 and their edits applied. The code was changed so that the statements below are true: redaction catches spaced, dashed and Arabic-Indic numbers; IP hashes are deleted the next day; routing uses only the three named providers. Fill in the date on publish day. If the model or providers change, update this notice before deploying.

## English
**Privacy notice: Mithal clinic demo**

This page is a public demo of an AI assistant for a **fictional** dental clinic. No real appointments are made, and nobody will contact you.

- **Please use made-up details.** Don't type your real phone number, ID number or health information. The assistant asks only for a first name. Phone-like and ID-like numbers (9 or more digits, including ones written with spaces, dashes or Arabic-Indic digits) are removed before your message is processed or stored.
- **What we keep.** We keep your messages, the assistant's replies, and technical records of each step: which tool ran, how long it took and what it cost. We use them to test and improve the demo, and we delete them after **30 days**. Published statistics are totals only and never include message text.
- **Who processes your messages.** The demo runs on Cloudflare (hosting, storage and the bot check). Your messages are sent to an AI model, DeepSeek V4.1 Flash, through OpenRouter. We ask OpenRouter to use Cohere first, then Tenstorrent, then DeepInfra, and no other provider. All three are listed by OpenRouter as not storing prompts or training on them.
- **Your IP address** is not stored. We keep a salted one-way hash of it with a daily count, to limit each visitor to 5 demo sessions per day, and we delete it the next day.
- **Cookies.** The demo sets no cookies of its own. Cloudflare Turnstile may set what it needs for the bot check.
- **Contact:** azizx@outlook.com.

Last updated: 4 December 2026

## العربية
**إشعار الخصوصية: العرض التجريبي لعيادة مثال**

هذه الصفحة عرض تجريبي عام لمساعد يعمل بالذكاء الاصطناعي لعيادة أسنان **خيالية**. لا تُحجز مواعيد حقيقية، ولن يتواصل معك أحد.

- **استخدم بيانات غير حقيقية.** لا تكتب رقم جوالك أو هويتك أو أي معلومات صحية حقيقية. المساعد يطلب الاسم الأول فقط. تُحذف الأرقام التي تشبه أرقام الجوال أو الهوية (٩ أرقام فأكثر، حتى لو كُتبت بمسافات أو شرطات أو بالأرقام الهندية) قبل معالجة رسالتك أو حفظها.
- **ماذا نحفظ.** نحفظ رسائلك وردود المساعد وسجلًا تقنيًا لكل خطوة: الأداة المستخدمة، والمدة، والتكلفة. نستخدمها لاختبار العرض وتحسينه، ونحذفها بعد **30 يومًا**. الإحصاءات المنشورة أرقام إجمالية فقط ولا تتضمن نص أي رسالة.
- **من يعالج رسائلك.** العرض يعمل على Cloudflare (الاستضافة والتخزين والتحقق من أنك لست روبوتًا). تُرسل رسائلك إلى نموذج ذكاء اصطناعي (DeepSeek V4.1 Flash) عبر OpenRouter. نطلب من OpenRouter تشغيله لدى Cohere أولًا، ثم Tenstorrent، ثم DeepInfra، ولا يُستخدم أي مزوّد آخر. والثلاثة يصنّفهم OpenRouter بأنهم لا يحفظون الرسائل ولا يدرّبون عليها.
- **عنوان IP لجهازك** لا يُحفظ. نحفظ بصمة مُجزّأة (Hash) منه لا يمكن عكسها مع عدّاد يومي، لنحدّ كل زائر بخمس جلسات تجريبية في اليوم، وتُحذف في اليوم التالي.
- **ملفات تعريف الارتباط.** لا يضع العرض ملفات تعريف ارتباط خاصة به. قد يضع Cloudflare Turnstile ما يحتاجه للتحقق.
- **للتواصل:** azizx@outlook.com.

آخر تحديث: 4 ديسمبر 2026
