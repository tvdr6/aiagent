/**
 * Removes ASCII control characters and trims leading/trailing whitespace
 * before persisting user-supplied strings to state or action logs.
 *
 * @param input - Raw string input from a tool argument.
 * @returns Sanitized, trimmed string safe for storage and JSONL logging.
 */
export function sanitizeUserText(input: string): string {
  // Strip C0/C1 control characters except horizontal tab and newline, then normalize whitespace
  let cleaned = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13) {
      cleaned += " ";
    } else if (code >= 32 && code !== 127) {
      cleaned += input.charAt(i);
    }
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

/**
 * Normalizes a string for case-insensitive, whitespace-insensitive matching.
 *
 * @param input - Raw text to normalize.
 * @returns Lowercased string with collapsed single spaces.
 */
export function normalizeLookupText(input: string): string {
  return sanitizeUserText(input).toLowerCase();
}
