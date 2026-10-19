// Tests run outside Next.js, where the "server-only" guard would refuse to load
// any server file. Pure helpers that share a file with server code (such as
// lib/settings.ts) are still tested, so the guard is a no-op here.
export {};
