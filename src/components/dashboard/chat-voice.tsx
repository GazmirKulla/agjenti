"use client";
import { useState } from "react";

/**
 * A voice message or video inside the conversation, played where it is: the channel's own link, with what the agent
 * heard under it when it was transcribed. Instagram's links expire; then it says so instead of showing a dead player.
 */
export function ChatVoice({ kind, url, transcript, failed, labels }: {
  kind: "audio" | "video"; url: string | null; transcript?: string | null; failed?: boolean;
  labels: { title: string; open: string; expired: string; notHeard: string };
}) {
  const [broken, setBroken] = useState(false);
  const playable = !!url && !broken;
  return <div className={`chat-attachment chat-voice chat-voice-${kind}`}>
    <small>{labels.title}{playable && <> · <a href={url!} target="_blank" rel="noopener noreferrer">{labels.open} ↗</a></>}</small>
    {playable && (kind === "audio"
      ? <audio controls preload="metadata" src={url!} onError={() => setBroken(true)} />
      : <video controls preload="metadata" src={url!} onError={() => setBroken(true)} />)}
    {url && broken && <span className="muted-copy">{labels.expired}</span>}
    {transcript ? <span className="chat-voice-transcript">“{transcript}”</span> : failed && <span className="muted-copy">{labels.notHeard}</span>}
  </div>;
}
