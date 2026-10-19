// The small part of Markdown the assistant writes, read into blocks the chat
// panel draws itself (never as raw HTML): paragraphs, bullet and numbered
// lists, simple tables, **bold**, `code` and links. Only links to pages in
// the dashboard become links; anything else stays plain text.

export type Inline = { kind: "text"; text: string } | { kind: "bold"; text: string } | { kind: "code"; text: string } | { kind: "link"; text: string; href: string };
export type Block =
  | { kind: "p"; parts: Inline[] }
  | { kind: "ul" | "ol"; items: Inline[][] }
  | { kind: "table"; head: Inline[][]; rows: Inline[][][] }
  | { kind: "h"; parts: Inline[] };

/** A link the panel may open: a dashboard path, not another site or a script. */
export function safeHref(href: string): string | null {
  const h = href.trim();
  return /^\/(?!\/)[\w\-./?=&%+#,]*$/.test(h) ? h : null;
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ kind: "text", text: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ kind: "bold", text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: "code", text: m[2] });
    else {
      const href = safeHref(m[4]);
      out.push(href ? { kind: "link", text: m[3], href } : { kind: "text", text: m[3] });
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => parseInline(c.trim()));

export function parseMarkdown(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: "p", parts: parseInline(para.join(" ")) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(t);
    if (heading) {
      flush();
      blocks.push({ kind: "h", parts: parseInline(heading[1]) });
      continue;
    }
    // A table: a header row, a |---| row, then rows.
    if (t.startsWith("|") && /^\|?\s*:?-{2,}/.test(lines[i + 1]?.trim() ?? "")) {
      flush();
      const head = cells(t);
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(cells(lines[i++]));
      i--;
      blocks.push({ kind: "table", head, rows });
      continue;
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(t);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(t);
    if (bullet || numbered) {
      flush();
      const kind = bullet ? "ul" : "ol";
      const prev = blocks.at(-1);
      const item = parseInline((bullet ?? numbered)![1]);
      if (prev && prev.kind === kind) prev.items.push(item);
      else blocks.push({ kind, items: [item] });
      continue;
    }
    // A line indented under a list item continues it.
    const prev = blocks.at(-1);
    if (/^\s{2,}/.test(line) && prev && (prev.kind === "ul" || prev.kind === "ol") && !para.length) {
      prev.items[prev.items.length - 1].push({ kind: "text", text: " " }, ...parseInline(t));
      continue;
    }
    para.push(t);
  }
  flush();
  return blocks;
}
