const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/**
 * Extract unique valid email addresses from arbitrary CSV, TSV, or plain-text content.
 * Preserves first-seen order and deduplicates case-insensitively.
 */
export function parseEmailsFromText(raw: string): string[] {
  const matches = raw.match(EMAIL_REGEX) ?? [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const m of matches) {
    const lower = m.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      result.push(lower);
    }
  }
  return result;
}

export function formatScheduledBadge(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

export function stripHtml(html: string): string {
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  return (tmp.textContent || tmp.innerText || '').trim();
}
