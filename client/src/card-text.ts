// Readable title + summary of the canvas card's HTML, for the orb's host
// context. The server computes the same shape for the SSE observation
// (server/src/card-summary.ts); this is the client-side read of the live
// slots, deliberately dependency-free and small.

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)));
}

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

export function summarizeCardText(html: string): {
  title: string;
  summary: string;
} {
  const text = plainText(html);
  const headingMatch = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
  const heading = headingMatch?.[1] ? plainText(headingMatch[1]) : "";
  const opening = text.split(/[.!?]/)[0]?.trim() ?? "";
  return {
    title: (heading || opening || text || "card").slice(0, 40),
    summary: text.slice(0, 90),
  };
}
