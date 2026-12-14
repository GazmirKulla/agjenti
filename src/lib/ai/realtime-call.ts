import type { RealtimeSessionCreateRequest } from "openai/resources/realtime/realtime";
import OpenAI from "./openai";

export type RealtimeCall = { ok: true; sdp: string } | { ok: false; reason: "unconfigured" | "timeout" | "provider" };

/**
 * Opens a Realtime WebRTC call from a browser's SDP offer (the "unified interface"): the server sends the offer with
 * the session it decides, and only the SDP answer goes back, so no key or token reaches the browser.
 * https://developers.openai.com/api/docs/guides/realtime-webrtc
 */
export async function openRealtimeCall(call: {
  offer: string;
  session: RealtimeSessionCreateRequest;
  /** Stable and not personal (a hash), at most 128 characters. */
  safetyIdentifier: string;
  timeoutMs: number;
}): Promise<RealtimeCall> {
  if (!process.env.OPENAI_API_KEY) return { ok: false, reason: "unconfigured" };
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: call.timeoutMs, maxRetries: 0 });
  try {
    const response = await client.realtime.calls.create(
      { sdp: call.offer, session: call.session },
      { headers: { "OpenAI-Safety-Identifier": call.safetyIdentifier } },
    );
    return { ok: true, sdp: await response.text() };
  } catch (error) {
    if (error instanceof OpenAI.APIConnectionTimeoutError) return { ok: false, reason: "timeout" };
    // The status only: the provider's text may repeat what was sent.
    console.error("[ai.realtime] call refused", error instanceof OpenAI.APIError ? error.status : "unknown");
    return { ok: false, reason: "provider" };
  }
}
