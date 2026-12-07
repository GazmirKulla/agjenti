"use client";
import Image from "next/image";
import { useState } from "react";
import type { NoticeSubject } from "@/lib/conversations/notice-subject";
import { Icon } from "./icon";
import "./notice-avatar.css";

const channelNames = { instagram: "Instagram", whatsapp: "WhatsApp" } as const;

/** The customer a notice is about (photo or initials, with the channel's mark), or a bell for a general notice. */
export function NoticeAvatar({ subject }: { subject: NoticeSubject | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!subject) return <span className="notice-avatar is-general" aria-hidden="true"><Icon name="bell" size={16} /></span>;
  const photo = subject.avatarUrl && failed !== subject.avatarUrl ? subject.avatarUrl : null;
  const channel = subject.channel === "panel" ? null : subject.channel;
  return <span className="notice-avatar">
    {photo ? <Image src={photo} alt="" width={36} height={36} unoptimized onError={() => setFailed(photo)} />
      : <span className="notice-avatar-initials" aria-hidden="true">{subject.name.slice(0, 2).toUpperCase()}</span>}
    {channel && <span className={`notice-avatar-channel is-${channel}`} role="img" aria-label={channelNames[channel]} title={channelNames[channel]}>
      <Icon name={channel} size={10} />
    </span>}
  </span>;
}
