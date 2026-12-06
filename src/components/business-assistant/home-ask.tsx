"use client";

import { useState } from "react";
import { Icon } from "@/components/dashboard/icon";
import { AssistantAttention, AttentionCount } from "./attention";
import { useAssistantWorkspace } from "./workspace";
import { PersonalAssistantAvatar } from "./personal-assistant";

/** Kreu: a field that sends the owner's request straight into the Assistant's conversation, the same one the
 * header button and the Assistant page open. It holds no conversation of its own. */
export function HomeAsk() {
  const assistant = useAssistantWorkspace();
  const [text, setText] = useState("");
  if (!assistant) return null;
  return (
    <form className="home-ask" onSubmit={(event) => {
      event.preventDefault();
      const prompt = text.trim();
      if (!prompt) { assistant.launch(); return; }
      assistant.send(prompt);
      setText("");
    }}>
      <PersonalAssistantAvatar />
      <input aria-label="Shkruaji Asistentit" value={text} maxLength={4000} autoComplete="off" enterKeyHint="send"
        placeholder="Pyet Asistentin ose kërko diçka…" onChange={(event) => setText(event.target.value)} />
      <button type="submit" className="home-ask-send" aria-label={text.trim() ? "Dërgo" : "Hap Asistentin"}>
        <Icon name="up" size={18} />
      </button>
    </form>
  );
}

/** Kreu: a single line when follow-ups are open; the list is on Aktiviteti. */
export function HomeAttention({ slug, href }: { slug: string; href: string }) {
  return <AttentionCount slug={slug} href={href} />;
}

/** Aktiviteti: the open follow-ups, with the owner's feedback on each. */
export function ActivityAttention({ slug }: { slug: string }) {
  const assistant = useAssistantWorkspace();
  return <AssistantAttention slug={slug} active={!assistant?.open} onResume={id => assistant?.resumeRef.current?.(id)} />;
}
