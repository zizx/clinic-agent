// Scripted mock model for tests and local dev without a key.
// Each step is either { tool_calls: [{name, arguments}] } or { content }.
// A step can be a function (messages) => step, to react to tool results.

export function scriptedLLM(steps, { model = "mock/scripted", usage = { input_tokens: 1800, output_tokens: 60, cached_input_tokens: 1200 } } = {}) {
  let i = 0;
  const calls = [];
  return {
    model,
    calls,
    async chat({ messages, tools }) {
      calls.push({ messages: structuredClone(messages), tools });
      let step = steps[i++];
      if (typeof step === "function") step = step(messages);
      if (!step) step = { content: "..." };
      if (step.throw) throw new Error(step.throw);
      const tool_calls = (step.tool_calls || []).map((t, k) => ({ id: `call_${i}_${k}`, name: t.name, arguments: t.arguments }));
      return {
        content: step.content || "",
        tool_calls,
        raw_tool_calls: tool_calls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: JSON.stringify(t.arguments) } })),
        usage: { ...usage }
      };
    }
  };
}

export function lastToolResult(messages) {
  for (let k = messages.length - 1; k >= 0; k--) if (messages[k].role === "tool") return JSON.parse(messages[k].content);
  return null;
}
