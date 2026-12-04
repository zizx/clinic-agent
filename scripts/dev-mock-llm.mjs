// A tiny rule-based stand-in for the model, ONLY for building and screenshotting the UI offline.
// It is labelled "mock/dev-rules" in every trace so it can never be mistaken for the real agent.

export function devMockLLM() {
  return {
    model: "mock/dev-rules",
    async chat({ messages }) {
      const user = [...messages].reverse().find((m) => m.role === "user")?.content || "";
      const last = messages.at(-1);
      const en = /[a-z]/i.test(user) && !/[\u0600-\u06FF]/.test(user);
      const usage = { input_tokens: 1700 + messages.length * 40, cached_input_tokens: 1200, output_tokens: 45 };
      const call = (name, args) => ({ content: "", tool_calls: [{ id: `c${messages.length}`, name, arguments: args }], raw_tool_calls: [{ id: `c${messages.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }], usage });
      const say = (t) => ({ content: t, tool_calls: [], raw_tool_calls: [], usage });

      if (last.role === "tool") {
        const r = JSON.parse(last.content);
        if (r.slots?.length) return say(en ? `Free times: ${r.slots.slice(0, 3).map((s) => s.time).join(", ")}. Which one, and your first name?` : `المتاح: ${r.slots.slice(0, 3).map((s) => s.time).join("، ")}. أي وقت يناسبك؟ ووش اسمك الأول؟`);
        if (r.status === "closed") return say(en ? `We're closed that day. Next open day: ${r.next_open_date}.` : `العيادة مقفلة ذاك اليوم. أقرب يوم: ${r.next_open_date}.`);
        if (r.status === "awaiting_visitor_confirmation") return say(en ? "Please check the details and press Confirm." : "راجع التفاصيل واضغط «تأكيد».");
        if (r.status === "handed_over") return say(en ? "I've passed this to staff (demo: nobody will actually call)." : "حوّلت طلبك للموظفين (عرض تجريبي: ما أحد بيتصل فعليًا).");
        return say(en ? "Sorry, that didn't work. Could you rephrase?" : "المعذرة، ما زبطت. ممكن توضح أكثر؟");
      }
      const slotsSeen = messages.filter((m) => m.role === "tool").flatMap((m) => JSON.parse(m.content).slots || []);
      const nameMatch = user.match(/(?:اسمي|my name is|i'm)\s+([\p{L}]{2,20})/iu);
      if (nameMatch && slotsSeen.length) {
        const svc = messages.filter((m) => m.tool_calls).flatMap((m) => m.tool_calls).map((t) => JSON.parse(t.function.arguments).service).find(Boolean) || "checkup";
        return call("book_appointment", { slot_id: slotsSeen[0].slot_id, service: svc, first_name: nameMatch[1] });
      }
      if (/موظف|انسان|شخص|human|person|staff/i.test(user)) return call("request_human", { reason: "visitor_asked", summary: user.slice(0, 120) });
      const svc = /تنظيف|clean/i.test(user) ? "cleaning" : /تبييض|whiten/i.test(user) ? "whitening" : /اطفال|أطفال|kid|child/i.test(user) ? "kids" : /عصب|root/i.test(user) ? "root_canal" : "checkup";
      if (/موعد|احجز|book|appointment|slot|متاح/i.test(user)) {
        const date = /بكر|tomorrow/i.test(user) ? (en ? "tomorrow" : "بكرة") : /جمع|friday/i.test(user) ? (en ? "friday" : "الجمعة") : en ? "today" : "اليوم";
        return call("check_availability", { service: svc, date, time_of_day: /عصر|مساء|evening|afternoon/i.test(user) ? "afternoon" : "any" });
      }
      const info = messages.find((m) => m.role === "system" && m.content.startsWith("Now in Riyadh"))?.content.split("\n").find((l) => l.startsWith("["));
      if (info) return say(info.replace(/^\[[^\]]+\]\s*/, ""));
      return say(en ? "I can help with clinic info, bookings and changes. What do you need?" : "أقدر أساعدك في معلومات العيادة والحجز وتغيير المواعيد. وش تحتاج؟");
    }
  };
}
