import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeHref } from "./markdown";

describe("safeHref", () => {
  it("allows dashboard paths only", () => {
    expect(safeHref("/accounts?deal=12")).toBe("/accounts?deal=12");
    expect(safeHref("/accounts?owner=Divya%20Arora")).toBe("/accounts?owner=Divya%20Arora");
    expect(safeHref("https://evil.example")).toBeNull();
    expect(safeHref("//evil.example/x")).toBeNull();
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("/x\"><script>")).toBeNull();
  });
});

describe("parseInline", () => {
  it("bold, code and dashboard links", () => {
    expect(parseInline("**$19,200** closed by [Raghu Ramdas](/accounts?owner=Raghu%20Ramdas), see `Pipeline`")).toEqual([
      { kind: "bold", text: "$19,200" },
      { kind: "text", text: " closed by " },
      { kind: "link", text: "Raghu Ramdas", href: "/accounts?owner=Raghu%20Ramdas" },
      { kind: "text", text: ", see " },
      { kind: "code", text: "Pipeline" },
    ]);
  });
  it("outside links become plain text", () => {
    expect(parseInline("[click](https://evil.example)")).toEqual([{ kind: "text", text: "click" }]);
  });
  it("text that looks like HTML stays text", () => {
    expect(parseInline("<img src=x onerror=alert(1)>")).toEqual([{ kind: "text", text: "<img src=x onerror=alert(1)>" }]);
  });
});

describe("parseMarkdown", () => {
  it("paragraphs, lists and headings", () => {
    const b = parseMarkdown("Harbor Inn is in **Demo Held**.\nIt was booked Oct 2.\n\n### Next\n- Call them\n- Add a next step\n  in HubSpot\n\n1. First\n2. Second");
    expect(b.map((x) => x.kind)).toEqual(["p", "h", "ul", "ol"]);
    expect(b[0]).toEqual({ kind: "p", parts: [{ kind: "text", text: "Harbor Inn is in " }, { kind: "bold", text: "Demo Held" }, { kind: "text", text: ". It was booked Oct 2." }] });
    expect((b[2] as { items: unknown[] }).items).toHaveLength(2);
    expect(JSON.stringify(b[2])).toContain("in HubSpot");
  });
  it("tables with a header and rows", () => {
    const b = parseMarkdown("| Rep | Rate |\n|---|---:|\n| Divya | 88.5% |\n| Raghu | 84% |\n\nDone.");
    expect(b[0].kind).toBe("table");
    const t = b[0] as Extract<(typeof b)[number], { kind: "table" }>;
    expect(t.head.map((c) => c[0])).toEqual([{ kind: "text", text: "Rep" }, { kind: "text", text: "Rate" }]);
    expect(t.rows).toHaveLength(2);
    expect(b[1]).toEqual({ kind: "p", parts: [{ kind: "text", text: "Done." }] });
  });
  it("a half-written answer still parses while streaming", () => {
    expect(() => parseMarkdown("| Rep | Ra")).not.toThrow();
    expect(() => parseMarkdown("**bold not closed")).not.toThrow();
    expect(parseMarkdown("")).toEqual([]);
  });
});
