// Password rules shared by the browser and the server.

export const MIN_PASSWORD_LENGTH = 10;

/** Problem with a new password, or null if it's fine. */
export function newPasswordProblem(password: string, confirm: string, current?: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > 72) return "Use 72 characters or fewer.";
  if (password !== confirm) return "The two new passwords don't match.";
  if (current !== undefined && password === current) return "Pick a password different from your current one.";
  return null;
}

// No look-alikes (0/O, 1/l/I), so a starting password is easy to read out
// and type.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

/** A random starting password, e.g. "kQ7m-Xr2p-Ht9w-Bv4n". About 94 bits of entropy. */
export function generatePassword(groups = 4, groupSize = 4): string {
  const bytes = new Uint32Array(groups * groupSize);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]);
  return Array.from({ length: groups }, (_, i) => chars.slice(i * groupSize, (i + 1) * groupSize).join("")).join("-");
}
