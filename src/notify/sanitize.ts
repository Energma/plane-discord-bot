const ZWSP = '​';

/**
 * Make Plane text inert in Discord. The client already sends `allowedMentions: { parse: [] }`,
 * so nothing can ping; this also stops content from *looking* like a mention or channel link
 * (`@everyone`, `<@123>`, `<@&123>`, `<#123>`), which would still render as one in an embed.
 */
export function escapeMentions(text: string): string {
  return text
    .replace(/@(everyone|here)/gi, `@${ZWSP}$1`)
    .replace(/<(@[!&]?|#)(\d{17,20})>/g, `<${ZWSP}$1$2>`);
}

/**
 * Shorten to at most `max` characters (by code point, so an emoji is never cut in half),
 * ending in "…" when something was dropped.
 */
export function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars
    .slice(0, Math.max(0, max - 1))
    .join('')
    .trimEnd()}…`;
}

/** Escape, collapse whitespace and truncate: for one-line values (titles, names, fields). */
export function inline(text: string, max: number): string {
  return truncate(escapeMentions(text.replace(/\s+/g, ' ').trim()), max);
}

/** Escape and truncate multi-line text (comment bodies), keeping at most two blank lines in a row. */
export function block(text: string, max: number): string {
  return truncate(escapeMentions(text.replace(/\n{3,}/g, '\n\n').trim()), max);
}
