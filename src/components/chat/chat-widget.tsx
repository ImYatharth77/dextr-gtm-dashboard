"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { Section } from "@/lib/access";
import { parseMarkdown, type Block, type Inline } from "@/lib/chat/markdown";
import styles from "./chat.module.css";

// The chat panel: a button in the bottom-right corner that opens a panel for
// asking questions about the dashboard's data. Answers stream in from
// /api/chat; each person's chats are saved privately (/api/chat/chats).

type Message = { role: "user" | "assistant"; content: string; failed?: boolean };
type ChatListItem = { id: string; title: string; updated_at: string };

const GENERAL_STARTERS = ["Who needs attention today?", "Who has the best conversion this month?", "How are we tracking against this month's target?", "Which open deals haven't been touched in over a week?"];
const DEAL_STARTERS = ["What's going on with this deal?", "What should happen next on this deal?"];
const DELIVERY_STARTERS = ["Which onboarding projects need attention?", "Which won deals are still waiting for an onboarding project?", "What is each delivery owner working on?"];
const CUSTOMER_STARTERS = ["Which customers need attention?", "Who hasn't been asked for a review yet?", "Which asks need a follow-up?"];
const COMPANY_STARTERS = ["What's our live MRR?", "What's our net new MRR this month?", "Which hand-offs are stuck?"];
const STARTERS: Record<Section, string[]> = { company: COMPANY_STARTERS, sales: GENERAL_STARTERS, delivery: DELIVERY_STARTERS, customers: CUSTOMER_STARTERS };
const TOPICS: Record<Section, string[]> = { company: ["MRR and growth"], sales: ["deals", "reps", "calls", "the funnel", "the forecast"], delivery: ["onboarding projects"], customers: ["customers and their asks"] };

export function ChatWidget({ sections }: { sections: Section[] }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const dealId = pathname === "/deals" && /^\d+$/.test(params.get("deal") ?? "") ? Number(params.get("deal")) : null;

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"chat" | "history">("chat");
  const [chatId, setChatId] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  const [chats, setChats] = useState<ChatListItem[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    field.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);

  // Follow the answer as it streams, unless the reader has scrolled up.
  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  function newChat() {
    abort.current?.abort();
    setChatId(null);
    setTitle(null);
    setMessages([]);
    setStatus(null);
    setNotice(null);
    setView("chat");
    setTimeout(() => field.current?.focus(), 0);
  }

  async function showHistory() {
    setView("history");
    setNotice(null);
    setChats(null);
    try {
      const res = await fetch("/api/chat/chats", { cache: "no-store" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setChats(j.chats);
    } catch (e) {
      setNotice(e instanceof Error && e.message ? e.message : "Couldn't load your chats.");
      setChats([]);
    }
  }

  async function openChat(id: string) {
    setNotice(null);
    try {
      const res = await fetch(`/api/chat/chats/${id}`, { cache: "no-store" });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setChatId(j.chat.id);
      setTitle(j.chat.title);
      setMessages(j.messages.map((m: Message) => ({ role: m.role, content: m.content })));
      setView("chat");
    } catch (e) {
      setNotice(e instanceof Error && e.message ? e.message : "Couldn't open that chat.");
    }
  }

  async function deleteChat(id: string) {
    const res = await fetch(`/api/chat/chats/${id}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) {
      setNotice("Couldn't delete that chat.");
      return;
    }
    setChats((c) => c?.filter((x) => x.id !== id) ?? null);
    if (id === chatId) newChat();
  }

  async function ask(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    setInput("");
    setNotice(null);
    setView("chat");
    setBusy(true);
    setStatus("Thinking");
    setMessages((m) => [...m, { role: "user", content: question }, { role: "assistant", content: "" }]);
    const controller = new AbortController();
    abort.current = controller;
    const update = (f: (last: Message) => Message) => setMessages((m) => [...m.slice(0, -1), f(m[m.length - 1])]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, message: question, page: { path: pathname + (dealId ? `?deal=${dealId}` : ""), dealId } }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? "Something went wrong. Try again.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const e = JSON.parse(line);
          if (e.type === "chat") {
            setChatId(e.id);
            setTitle(e.title);
          } else if (e.type === "status") setStatus(e.text);
          else if (e.type === "text") {
            setStatus(null);
            update((last) => ({ ...last, content: last.content + e.delta }));
          } else if (e.type === "error") update((last) => ({ ...last, content: last.content || e.message, failed: !last.content }));
        }
      }
    } catch (e) {
      if (controller.signal.aborted) update((last) => ({ ...last, content: last.content || "Stopped.", failed: !last.content }));
      else update((last) => ({ ...last, content: last.content || (e instanceof Error ? e.message : "Something went wrong."), failed: !last.content }));
    } finally {
      setBusy(false);
      setStatus(null);
      abort.current = null;
    }
  }

  // Questions from the section on screen, else the first one this person sees.
  const onScreen: Section = pathname.startsWith("/company") ? "company" : pathname.startsWith("/delivery") ? "delivery" : pathname.startsWith("/customers") ? "customers" : "sales";
  const starterSection = sections.includes(onScreen) ? onScreen : sections[0];
  const starters = dealId ? [...DEAL_STARTERS, ...GENERAL_STARTERS.slice(0, 2)] : STARTERS[starterSection];
  const topics = sections.flatMap((s) => TOPICS[s]);
  const askAbout = topics.length > 1 ? `${topics.slice(0, -1).join(", ")} or ${topics.at(-1)}` : topics[0];
  const closeOnPhone = () => {
    if (window.matchMedia("(max-width: 640px)").matches) setOpen(false);
  };

  return (
    <>
      <button ref={button} type="button" className={styles.launcher} aria-expanded={open} aria-controls="chat-panel" aria-label={open ? "Close the assistant" : "Ask the assistant"} onClick={() => (open ? close() : setOpen(true))}>
        {open ? (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        ) : (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
            <path d="M8.5 11h.01M12 11h.01M15.5 11h.01" strokeWidth="2.6" />
          </svg>
        )}
      </button>

      {open && (
        <section id="chat-panel" role="dialog" aria-label="Assistant" className={styles.panel}>
          <header className={styles.head}>
            <div className={styles.headTitle}>
              <strong>{view === "history" ? "Your chats" : (title ?? "Ask about your pipeline")}</strong>
              <span className="muted small">{view === "history" ? "Only you can see these. Kept for 90 days." : "Answers use the dashboard's data, synced every 15 minutes."}</span>
            </div>
            <div className={styles.headTools}>
              <button type="button" className={styles.iconButton} onClick={() => (view === "history" ? setView("chat") : showHistory())} aria-label={view === "history" ? "Back to the chat" : "Your chats"} title={view === "history" ? "Back to the chat" : "Your chats"}>
                {view === "history" ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M15 18l-6-6 6-6" />
                  </svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5M12 7v5l3 2" />
                  </svg>
                )}
              </button>
              <button type="button" className={styles.iconButton} onClick={newChat} aria-label="New chat" title="New chat">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
              <button type="button" className={`${styles.iconButton} ${styles.phoneOnly}`} onClick={close} aria-label="Close the assistant">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          </header>

          {notice && (
            <p role="alert" className={styles.notice}>
              {notice}
            </p>
          )}

          {view === "history" ? (
            <div className={styles.body}>
              {chats === null && <p className="muted">Loading…</p>}
              {chats?.length === 0 && !notice && <p className="muted">No chats yet. Ask a question to start one.</p>}
              <ul className={styles.history}>
                {chats?.map((c) => (
                  <li key={c.id} className={c.id === chatId ? styles.historyCurrent : undefined}>
                    <button type="button" className={styles.historyOpen} onClick={() => openChat(c.id)}>
                      <span className={styles.historyTitle}>{c.title}</span>
                      <span className="muted small">{whenLabel(c.updated_at)}</span>
                    </button>
                    <button type="button" className={styles.iconButton} onClick={() => deleteChat(c.id)} aria-label={`Delete "${c.title}"`} title="Delete">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                      </svg>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className={styles.body} ref={scroller} aria-live="polite">
              {messages.length === 0 && (
                <div className={styles.empty}>
                  <p className="muted">{`Ask about ${askAbout}.`}{dealId ? " You can ask about the deal on screen." : ""}</p>
                  <div className={styles.starters}>
                    {starters.map((s) => (
                      <button key={s} type="button" className={styles.starter} onClick={() => ask(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((m, i) =>
                m.role === "user" ? (
                  <div key={i} className={styles.user}>
                    {m.content}
                  </div>
                ) : (
                  <div key={i} className={m.failed ? `${styles.assistant} ${styles.failed}` : styles.assistant}>
                    {m.content ? <Answer text={m.content} onNavigate={closeOnPhone} /> : busy && i === messages.length - 1 ? null : <span className="muted">No answer.</span>}
                    {busy && i === messages.length - 1 && status && (
                      <span className={styles.status}>
                        <span className={styles.dots} aria-hidden="true" />
                        {status}…
                      </span>
                    )}
                  </div>
                ),
              )}
            </div>
          )}

          <form
            className={styles.composer}
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <label htmlFor="chat-input" className="sr-only">
              Your question
            </label>
            <textarea
              id="chat-input"
              ref={field}
              rows={1}
              value={input}
              maxLength={2000}
              placeholder={dealId ? "Ask about this deal or anything else…" : "Ask a question…"}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  ask(input);
                }
              }}
            />
            {busy ? (
              <button type="button" className={styles.send} onClick={() => abort.current?.abort()} aria-label="Stop the answer" title="Stop">
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" />
                </svg>
              </button>
            ) : (
              <button type="submit" className={styles.send} disabled={!input.trim()} aria-label="Send" title="Send">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5M5 12l7-7 7 7" />
                </svg>
              </button>
            )}
          </form>
        </section>
      )}
    </>
  );
}

function Answer({ text, onNavigate }: { text: string; onNavigate: () => void }) {
  return (
    <>
      {parseMarkdown(text).map((b, i) => (
        <BlockView key={i} block={b} onNavigate={onNavigate} />
      ))}
    </>
  );
}

function BlockView({ block, onNavigate }: { block: Block; onNavigate: () => void }) {
  const inl = (parts: Inline[]) => <Inlines parts={parts} onNavigate={onNavigate} />;
  switch (block.kind) {
    case "p":
      return <p>{inl(block.parts)}</p>;
    case "h":
      return <p className={styles.subhead}>{inl(block.parts)}</p>;
    case "ul":
    case "ol": {
      const List = block.kind;
      return (
        <List>
          {block.items.map((item, i) => (
            <li key={i}>{inl(item)}</li>
          ))}
        </List>
      );
    }
    case "table":
      return (
        <div className={styles.tableWrap}>
          <table>
            <thead>
              <tr>
                {block.head.map((c, i) => (
                  <th key={i}>{inl(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>{inl(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

function Inlines({ parts, onNavigate }: { parts: Inline[]; onNavigate: () => void }) {
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {p.kind === "text" && p.text}
          {p.kind === "bold" && <strong>{p.text}</strong>}
          {p.kind === "code" && <code>{p.text}</code>}
          {p.kind === "link" && (
            <Link href={p.href} onClick={onNavigate}>
              {p.text}
            </Link>
          )}
        </Fragment>
      ))}
    </>
  );
}

/** "2:14 PM", "Yesterday" or "Oct 12", in Pacific time. */
function whenLabel(iso: string): string {
  const tz = "America/Los_Angeles";
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: tz });
  const d = new Date(iso);
  const now = new Date();
  if (day(d) === day(now)) return d.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
  if (day(d) === day(new Date(now.getTime() - 86_400_000))) return "Yesterday";
  return d.toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric" });
}
