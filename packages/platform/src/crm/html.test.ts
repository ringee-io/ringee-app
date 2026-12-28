import { describe, expect, it } from "vitest";
import { markdownToHtml } from "./html";

describe("CRM note markup", () => {
  it("keeps trailing punctuation and escapes labels and adjacent text", () => {
    expect(
      markdownToHtml(
        "# Résumé & notes\n[Réunion <à venir>](https://example.test/meet)\n**See https://example.test/info**, please.",
      ),
    ).toBe(
      "<p><strong>Résumé &amp; notes</strong><br>" +
        '<a href="https://example.test/meet" target="_blank" rel="noopener noreferrer">Réunion &lt;à venir&gt;</a><br>' +
        '<strong>See <a href="https://example.test/info" target="_blank" rel="noopener noreferrer">https://example.test/info</a></strong>, please.</p>',
    );
  });

  it("keeps an incomplete link literal and renders a later complete link", () => {
    expect(
      markdownToHtml(
        "[Pending](next week) [Agenda](https://example.test/agenda)",
      ),
    ).toBe(
      '<p>[Pending](next week) <a href="https://example.test/agenda" target="_blank" rel="noopener noreferrer">Agenda</a></p>',
    );
  });
});
