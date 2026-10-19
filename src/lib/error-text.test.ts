import { describe, expect, it } from "vitest";
import { oneLineError } from "./error-text";

const page = `<!DOCTYPE html>
<!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]-->
<head>
<title>supabase.co | 502: Bad gateway</title>
</head>
<body>
<p>The web server reported a bad gateway error.</p>
<span class="cf-footer-item sm:block sm:mb-1">Cloudflare Ray ID: <strong class="font-semibold">a4ce8196cccef031</strong></span>
</body>
</html>`;

describe("oneLineError", () => {
  it("turns a gateway's HTML error page into one line, keeping what was being done", () => {
    expect(oneLineError(`Couldn't mark deleted contact records: ${page}`)).toBe(
      "Couldn't mark deleted contact records: Supabase returned 502: Bad gateway (Cloudflare ray a4ce8196cccef031)",
    );
  });

  it("works when the page is the whole message, or has no title", () => {
    expect(oneLineError(page)).toBe("Supabase returned 502: Bad gateway (Cloudflare ray a4ce8196cccef031)");
    expect(oneLineError("Couldn't read deals: <html><body>Oops</body></html>")).toBe("Couldn't read deals: The server returned an error page");
  });

  it("names other hosts as they are", () => {
    expect(oneLineError("<html><title>api.hubapi.com | 503: Service unavailable</title></html>")).toBe("api.hubapi.com returned 503: Service unavailable");
  });

  it("leaves ordinary messages alone, on one line and at most 500 characters", () => {
    expect(oneLineError("canceling statement\n  due to statement timeout")).toBe("canceling statement due to statement timeout");
    expect(oneLineError("Use a < b and x > y")).toBe("Use a < b and x > y");
    expect(oneLineError("x".repeat(900))).toHaveLength(500);
    expect(oneLineError(null)).toBe("");
  });
});
