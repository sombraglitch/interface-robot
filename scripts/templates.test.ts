// Templates engine: the listen button is generated from the manifest, and a
// fill may rearrange the template's declared blocks. Pure engine tests over
// manifest/code overrides; nothing is served or persisted.

import { expect, test } from "bun:test";
import {
  parseManifest,
  renderTemplate,
  templateCatalogText,
  type TemplateCode,
  type TemplateEntry,
} from "../server/src/actions/templates";

function entry(overrides: {
  listenButton?: boolean;
  blocks?: string[];
} = {}): TemplateEntry {
  const parsed = parseManifest(
    JSON.stringify({
      version: 1,
      templates: [
        {
          id: "t",
          name: "T",
          enabled: true,
          order: 1,
          keywords: [],
          bestFor: "tests",
          notFor: "",
          fields: {
            title: { type: "text", required: true, maxChars: 60 },
            lines: {
              type: "list",
              required: true,
              minItems: 1,
              maxItems: 5,
              item: "text",
              itemMaxChars: 140,
              itemTag: "li",
            },
          },
          audio: {
            listenButton: overrides.listenButton ?? true,
            reads: ["title", "lines"],
            label: "🔊",
            className: "tpl-listen",
            ariaLabel: "Listen to this card",
          },
          blocks: overrides.blocks ?? ["header", "lines"],
          checklist: [],
        },
      ],
    }),
  );
  if (!parsed[0]) throw new Error("fixture manifest did not parse");
  return parsed[0];
}

const CODE: Record<string, TemplateCode> = {
  t: {
    html:
      `<div><!-- block:header --><h1>{{title}}</h1>{{listenButton}}<!-- /block:header -->` +
      `<!-- block:lines --><ul>{{lines}}</ul><!-- /block:lines --></div>`,
    css: ".x {}",
    js: `const t = "{{title}}";`,
  },
};

test("the listen button is generated from the manifest's audio declaration", () => {
  const on = renderTemplate(
    { id: "t", fields: { title: "Hello", lines: ["one"] } },
    { manifest: [entry()], code: CODE },
  );
  expect(on?.edits.html.code).toContain(
    `<button class="tpl-listen" data-say="Hello. one." aria-label="Listen to this card">🔊</button>`,
  );

  const off = renderTemplate(
    { id: "t", fields: { title: "Hello", lines: ["one"] } },
    { manifest: [entry({ listenButton: false })], code: CODE },
  );
  expect(off?.edits.html.code).not.toContain("<button");
});

test("a fill may rearrange the declared blocks (named first, rest follow)", () => {
  const e = entry();
  const swapped = renderTemplate(
    {
      id: "t",
      fields: { title: "Hello", lines: ["one"] },
      arrangement: { blocks: ["lines", "header"] },
    },
    { manifest: [e], code: CODE },
  );
  const html = swapped?.edits.html.code ?? "";
  expect(html.indexOf("<ul>")).toBeGreaterThan(-1);
  expect(html.indexOf("<ul>")).toBeLessThan(html.indexOf("<h1>"));

  const partial = renderTemplate(
    {
      id: "t",
      fields: { title: "Hello", lines: ["one"] },
      arrangement: { blocks: ["lines"] },
    },
    { manifest: [e], code: CODE },
  );
  const partialHtml = partial?.edits.html.code ?? "";
  expect(partialHtml.indexOf("<ul>")).toBeLessThan(partialHtml.indexOf("<h1>"));

  // Unknown or duplicated blocks void the fill (freeform fallback upstream).
  expect(
    renderTemplate(
      {
        id: "t",
        fields: { title: "Hello", lines: ["one"] },
        arrangement: { blocks: ["nope"] },
      },
      { manifest: [e], code: CODE },
    ),
  ).toBeNull();
  expect(
    renderTemplate(
      {
        id: "t",
        fields: { title: "Hello", lines: ["one"] },
        arrangement: { blocks: ["lines", "lines"] },
      },
      { manifest: [e], code: CODE },
    ),
  ).toBeNull();
});

test("the catalog names the rearrangeable blocks", () => {
  const text = templateCatalogText([entry()], CODE);
  expect(text).toContain("Blocks you may rearrange");
  expect(text).toContain("header, lines");
});

test("the shipped answer-card renders its generated button and rearranges", () => {
  const plain = renderTemplate({
    id: "answer-card",
    fields: { title: "T", lines: ["a"] },
  });
  expect(plain?.edits.html.code).toContain('data-say="T. a."');
  expect(plain?.edits.html.code).toContain('class="tpl-answer-listen"');

  const swapped = renderTemplate({
    id: "answer-card",
    fields: { title: "T", lines: ["a"] },
    arrangement: { blocks: ["lines", "header"] },
  });
  const html = swapped?.edits.html.code ?? "";
  expect(html.indexOf("tpl-answer-lines")).toBeLessThan(
    html.indexOf("tpl-answer-head"),
  );
});
