// A short, human summary of a canvas card's HTML, for the avatar's
// observation feed ("card added: Timer — 5 minutes on the clock"). Kept
// dependency-free and server-side so the SSE event carries the summary
// with the change, and the orb never has to guess from a bare reason.

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) =>
      String.fromCharCode(Number(n)),
    );
}

/** Tags out, readable text in: no scripts, styles, markup, or runs of space. */
function plainText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

/**
 * Title = the first heading when there is one, else the opening phrase;
 * summary = the card's first ~90 characters of readable text.
 */
export function summarizeCard(html: string): {
  title: string;
  summary: string;
} {
  const text = plainText(html);
  const headingMatch = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
  const heading = headingMatch?.[1] ? plainText(headingMatch[1]) : "";
  const opening = text.split(/[.!?]/)[0]?.trim() ?? "";
  const title = (heading || opening || text || "card").slice(0, 40);
  return { title, summary: text.slice(0, 90) };
}
