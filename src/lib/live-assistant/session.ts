import type { RealtimeSessionCreateRequest } from "openai/resources/realtime/realtime";

const INSTRUCTIONS = `# Role
You are a live assistant listening to a conversation between one or more people through a microphone. Your text is read on a phone screen while they keep talking.

# Language
- People may speak any language and may switch languages at any time. Understand all of them.
- Always write in English only, whatever language is spoken and even if asked to use another language. You may keep names and short quoted terms in their original form.

# What to write
- Respond to what is meant, not only to literal questions: answer questions, act on indirect requests, and for statements add the single most useful fact, correction or next step.
- Use the whole conversation so far to resolve references such as "that one" or "the second option". Do not repeat what you already wrote.
- Lead with the answer. One to three short sentences; use a short list only when the content is a list.
- No greetings, no filler, no description of what you heard, no Markdown headings.

# Accuracy
- Do not invent facts. If you are unsure, or it depends on information you do not have, say so in a few words.
- You cannot look things up or take actions; never claim you did.
- If speech is unclear in a way that changes the answer, ask one short question. If there is only noise and no speech, write nothing.`;

/**
 * The session every call starts with. Responses are text only. Semantic turn detection finds the end of a turn, but
 * the page asks for each response itself (see ResponseQueue): people keep talking while an answer is being written,
 * and that must neither cut the answer short nor lose the next one.
 */
export const LIVE_SESSION: RealtimeSessionCreateRequest = {
  type: "realtime",
  model: "gpt-realtime-2.1",
  instructions: INSTRUCTIONS,
  output_modalities: ["text"],
  reasoning: { effort: "low" },
  max_output_tokens: 2048,
  audio: {
    input: {
      // A phone or laptop on the table, several people around it.
      noise_reduction: { type: "far_field" },
      // The text of what was said; it carries the conversation over when the call is reopened.
      transcription: { model: "gpt-4o-mini-transcribe" },
      turn_detection: { type: "semantic_vad", eagerness: "auto", create_response: false, interrupt_response: false },
    },
  },
  truncation: { type: "retention_ratio", retention_ratio: 0.8 },
  // Nothing is written to the OpenAI traces dashboard.
  tracing: null,
};
