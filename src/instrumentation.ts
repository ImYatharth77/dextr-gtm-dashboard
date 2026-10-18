import type { Instrumentation } from "next";

// Every server error (a page, route, server action or the proxy failing) is
// saved to the Logs page as well as Vercel's own logs, which only keep an hour.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { describeError, logEvent } = await import("@/lib/logs");
  const { message, detail, digest } = describeError(err);
  await logEvent({
    level: "error",
    source: "server",
    message,
    digest,
    path: request.path,
    detail: { ...detail, method: request.method, routePath: context.routePath, routeType: context.routeType, renderSource: context.renderSource },
  });
};
