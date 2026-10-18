import { reportBrowserError } from "@/lib/report-error";

// Errors in people's browsers that nothing else caught.
window.addEventListener("error", (event) => reportBrowserError(event.error ?? event.message, { kind: "uncaught" }));
window.addEventListener("unhandledrejection", (event) => reportBrowserError(event.reason, { kind: "unhandled promise" }));
