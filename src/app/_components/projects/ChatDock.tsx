"use client";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { Maximize2, MessageSquare, X } from "lucide-react";
import { SkeletonLines } from "../Skeleton";
import type { TabProps } from "./ProjectDetail";

const ProjectChatTab = dynamic(() => import("./ProjectChatTab").then((mod) => mod.ProjectChatTab), { loading: () => <SkeletonLines label="Đang tải trao đổi…" /> });

/** Nút Message nổi ở góc dưới mọi tab của dự án: mở khung trao đổi, giao việc mà không rời màn hình đang làm. */
export function ChatDock(props: Pick<TabProps, "data" | "viewer" | "setNotice"> & { open: boolean; unread: number; onOpen: (open: boolean) => void; onFull: () => void }) {
  // Đã mở một lần thì giữ lại khi đóng, để tin đang soạn dở không mất
  const [used, setUsed] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => { props.onOpen(false); window.setTimeout(() => button.current?.focus(), 0); };
  return <>
    {(used || props.open) && (
      <section className="pj-dock" role="dialog" aria-label="Trao đổi và giao việc" hidden={!props.open}
        onKeyDown={(event) => { if (event.key === "Escape" && !(event.target as HTMLElement).matches("input, textarea, select")) close(); }}>
        <header>
          <b>Message</b><small>{props.data.project.code}</small>
          <button type="button" aria-label="Mở toàn trang" title="Mở toàn trang" onClick={props.onFull}><Maximize2 size={17} aria-hidden="true" /></button>
          <button type="button" aria-label="Đóng" title="Đóng" onClick={close}><X size={19} aria-hidden="true" /></button>
        </header>
        <div className="pj-dock-body"><ProjectChatTab data={props.data} viewer={props.viewer} setNotice={props.setNotice} active={props.open} /></div>
      </section>
    )}
    {!props.open && (
      <button ref={button} type="button" className="pj-dock-button" aria-label={props.unread ? `Message, ${props.unread} tin mới` : "Message"} onClick={() => { setUsed(true); props.onOpen(true); }}>
        <MessageSquare size={20} aria-hidden="true" /> Message
        {props.unread > 0 && <span className="pj-tab-count">{props.unread > 99 ? "99+" : props.unread}</span>}
      </button>
    )}
  </>;
}
