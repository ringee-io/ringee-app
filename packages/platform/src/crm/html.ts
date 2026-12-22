/**
 * Some CRMs expect rich text for activity bodies. Escape user-entered notes
 * and transcripts before adding HTML markup.
 */

/**
 * A private-use character marks where a rendered link is put back after the
 * surrounding text is escaped. Stripped from the input first, so text cannot
 * forge one.
 */
const MARK = "";
const MARKS = //g;
const PLACEHOLDER = /(\d+)/g;
const BARE_URL = /\bhttps?:\/\/[^\s<>"']+/g;
const BOLD = /\*\*([^*\n]+?)\*\*/g;
/** Punctuation and markdown emphasis that end a sentence, not a URL. */
const TRAILING_PUNCTUATION = ".,;:!?)]*_";
const LIST_ITEM = /^\s*[-*]\s+/;
const HEADING = /^#{1,6}\s+/;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The URL when it is an absolute http(s) URL, otherwise null. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** An anchor for a URL that already passed `safeHttpUrl`. */
export function htmlLink(url: string, label: string): string {
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

/** Plain text as HTML: escaped, line breaks kept. */
export function textToHtml(text: string): string {
  return escapeHtml(text.replace(/\r\n?/g, "\n")).replace(/\n/g, "<br>");
}

/**
 * The small markdown dialect the CRM services write note bodies in —
 * `**bold**`, `[label](url)`, `- item` lists, `#` heading lines and
 * blank-line paragraphs — plus bare URLs, which become links. Anything else
 * is kept as literal, escaped text.
 */
export function markdownToHtml(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map(renderBlock)
    .join("");
}

function renderBlock(block: string): string {
  const lines = block.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) return "";

  if (lines.every((line) => LIST_ITEM.test(line))) {
    const items = lines.map(
      (line) => `<li>${renderInline(line.replace(LIST_ITEM, ""))}</li>`,
    );
    return `<ul>${items.join("")}</ul>`;
  }

  const rendered = lines.map((line) =>
    HEADING.test(line)
      ? `<strong>${renderInline(line.replace(HEADING, ""))}</strong>`
      : renderInline(line),
  );
  return `<p>${rendered.join("<br>")}</p>`;
}

function renderInline(text: string): string {
  const anchors: string[] = [];
  const stash = (html: string) => `${MARK}${anchors.push(html) - 1}${MARK}`;

  let out = renderMarkdownLinks(text.replace(MARKS, ""), stash);
  out = out.replace(BARE_URL, (match) => {
    let end = match.length;
    while (end > 0 && TRAILING_PUNCTUATION.includes(match[end - 1])) end--;
    const trimmed = match.slice(0, end);
    const url = safeHttpUrl(trimmed);
    return url
      ? stash(htmlLink(url, trimmed)) + match.slice(trimmed.length)
      : match;
  });
  out = escapeHtml(out).replace(BOLD, "<strong>$1</strong>");
  return out.replace(
    PLACEHOLDER,
    (_match, index: string) => anchors[Number(index)] ?? "",
  );
}

function renderMarkdownLinks(
  text: string,
  stash: (anchor: string) => string,
): string {
  const chunks: string[] = [];
  let labelStart = -1;
  let copiedThrough = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "[" && labelStart === -1) labelStart = i;
    if (text[i] !== "]" || labelStart === -1) continue;
    const start = labelStart;
    labelStart = -1;
    if (i === start + 1 || text[i + 1] !== "(") continue;

    const hrefStart = i + 2;
    let end = hrefStart;
    while (end < text.length && text[end] !== ")" && !/\s/.test(text[end]))
      end++;
    if (end > hrefStart && text[end] === ")") {
      const url = safeHttpUrl(text.slice(hrefStart, end));
      if (url) {
        chunks.push(
          text.slice(copiedThrough, start),
          stash(htmlLink(url, text.slice(start + 1, i))),
        );
        copiedThrough = end + 1;
      }
    }
    // Resume at the delimiter without rescanning the URL.
    i = end - 1;
  }
  chunks.push(text.slice(copiedThrough));
  return chunks.join("");
}

/**
 * Renders `render(text)`, shortening `text` until the result fits `limit`.
 * What gets cut is the long free text (a transcript), never the markup around
 * it — cutting rendered HTML would leave a tag half open. If the fixed part
 * alone is over the limit the result stays over it; nothing Ringee writes
 * comes close.
 */
export function fitWithin(
  text: string,
  render: (text: string) => string,
  limit: number,
): string {
  let current = text;
  let html = render(current);
  for (
    let attempt = 0;
    html.length > limit && current.length > 0 && attempt < 8;
    attempt++
  ) {
    const keep = Math.floor(current.length * (limit / html.length) * 0.9);
    current =
      keep > 0 ? `${current.slice(0, keep).trimEnd()} … [truncated]` : "";
    html = render(current);
  }
  return html;
}
