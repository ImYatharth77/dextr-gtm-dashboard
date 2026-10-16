// Pages a logged-out visitor may open. Everything else needs a login.
export const PUBLIC_PATHS = ["/login"] as const;

// Public pages a logged-in user has no reason to see.
export const LOGGED_OUT_ONLY_PATHS = ["/login"] as const;

// API routes check credentials themselves (a login or the cron secret), and
// must answer with an error rather than a redirect to the login page.
export const SELF_AUTH_PATHS = ["/api"] as const;

function matches(pathname: string, paths: readonly string[]): boolean {
  return paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isPublicPath(pathname: string): boolean {
  return matches(pathname, PUBLIC_PATHS);
}

export function isLoggedOutOnlyPath(pathname: string): boolean {
  return matches(pathname, LOGGED_OUT_ONLY_PATHS);
}

export function isSelfAuthPath(pathname: string): boolean {
  return matches(pathname, SELF_AUTH_PATHS);
}

// Someone whose password was set by an admin must choose their own before
// using the dashboard. Only these paths stay open to them.
export const CHANGE_PASSWORD_PATH = "/change-password";

export function allowedWhileMustChangePassword(pathname: string): boolean {
  return matches(pathname, [CHANGE_PASSWORD_PATH]) || isSelfAuthPath(pathname);
}
