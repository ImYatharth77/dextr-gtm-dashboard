import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LinkedText } from "./linked-text";

describe("LinkedText", () => {
  it("shows a [label](url) link by its label and opens it in a new tab", () => {
    const html = renderToStaticMarkup(<LinkedText text="[WATCH FATHOM CLIP](https://fathom.video/share/abc?timestamp=18&x=1)" />);
    expect(html).toBe('<a href="https://fathom.video/share/abc?timestamp=18&amp;x=1" target="_blank" rel="noreferrer noopener">WATCH FATHOM CLIP</a>');
  });
  it("links bare addresses but not the full stop after them, and leaves other text alone", () => {
    const html = renderToStaticMarkup(<LinkedText text={"Deck: https://dextr.ai/deck. Thanks <b>"} />);
    expect(html).toBe('Deck: <a href="https://dextr.ai/deck" target="_blank" rel="noreferrer noopener">https://dextr.ai/deck</a>. Thanks &lt;b&gt;');
  });
  it("never links anything but http and https", () => {
    expect(renderToStaticMarkup(<LinkedText text="[x](javascript:alert(1))" />)).not.toContain("<a");
  });
});
