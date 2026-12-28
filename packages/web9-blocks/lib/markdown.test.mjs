import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderInlineMarkdown, renderMarkdown, safeTone } from "./markdown.mjs";

describe("renderMarkdown sanitizer", () => {
	it("keeps cosmetic inline styles, gradients included", () => {
		expect(
			renderMarkdown('<div style="background: linear-gradient(135deg, #9400D3, #4B0082); padding: 20px; color: #E6E6FA">ok</div>'),
		).toBe('<div style="background:linear-gradient(135deg, #9400D3, #4B0082);padding:20px;color:#E6E6FA">ok</div>');
	});
	it("drops positioning so content cannot overlay the page", () => {
		expect(renderMarkdown('<div style="position: fixed; inset: 0; z-index: 9999; background: red">x</div>')).toBe(
			'<div style="background:red">x</div>',
		);
	});
	it("strips Tailwind utility classes that would build an overlay", () => {
		expect(renderMarkdown('<div class="fixed inset-0 z-50 bg-black">x</div>')).toBe("<div>x</div>");
	});
	it("drops url() and CSS escapes", () => {
		expect(renderMarkdown('<div style="background: url(https://evil.example/t.gif)">x</div>')).toBe("<div>x</div>");
		expect(renderMarkdown('<div style="background: u\\72l(https://evil.example)">x</div>')).toBe("<div>x</div>");
	});
	it("removes scripts, event handlers and javascript: links", () => {
		expect(renderMarkdown("<img src=x onerror=alert(1)><script>alert(1)</script>")).toBe('<p><img src="x" /></p>\n');
		expect(renderMarkdown("[x](javascript:alert(1))")).not.toContain("javascript:");
	});
	it("forces rel/target on links", () => {
		expect(renderMarkdown("[ok](https://example.com)")).toBe(
			'<p><a href="https://example.com" rel="noopener noreferrer" target="_blank">ok</a></p>\n',
		);
	});
	it("drops arbitrary class and id attributes", () => {
		expect(renderMarkdown('<div class="w9-tabs" id="evil">x</div>')).toBe("<div>x</div>");
	});
	it("renders :::tone admonitions as whitelisted callout markup", () => {
		expect(renderMarkdown(":::tip Title\nbody **bold**\n:::")).toBe(
			'<aside class="callout callout--tip"><p class="callout__title">Title</p><p>body <strong>bold</strong></p>\n</aside>',
		);
	});
	it("reads the tone of an admonition up to the end of the word, and opens none on a line that no line break ends", () => {
		expect(renderMarkdown(":::tip\tTitle\nbody\n:::")).toBe('<aside class="callout callout--tip"><p class="callout__title">Title</p><p>body</p>\n</aside>');
		// what follows the word without a space is the title
		expect(renderMarkdown(":::tip: Title\nbody\n:::")).toBe(renderMarkdown(":::tip : Title\nbody\n:::"));
		expect(renderMarkdown(":::tip")).toBe("<p>:::tip</p>\n");
		expect(renderMarkdown(":::tip Title")).toBe("<p>:::tip Title</p>\n");
		expect(renderMarkdown(":::tipTitle")).toBe("<p>:::tipTitle</p>\n");
	});
	describe("admonitions open only at the start of a block, in time linear in the field", () => {
		const elapsed = (src) => {
			const t0 = performance.now();
			renderMarkdown(src);
			return performance.now() - t0;
		};
		const fill = (unit) => unit.repeat(Math.ceil(25000 / unit.length)).slice(0, 25000);
		it("opens at the start of the field, after a blank line and after another block", () => {
			const tip = '<aside class="callout callout--tip"><p>x</p>\n</aside>';
			expect(renderMarkdown(":::tip\nx\n:::")).toBe(tip);
			expect(renderMarkdown("para\n\n:::tip\nx\n:::")).toBe(`<p>para</p>\n${tip}`);
			expect(renderMarkdown("# h\n:::tip\nx\n:::")).toBe(`<h1>h</h1>\n${tip}`);
		});
		it("stays text when glued to a paragraph line", () => {
			expect(renderMarkdown("para\n:::note\nx\n:::")).toBe("<p>para\n:::note\nx\n:::</p>\n");
		});
		it("leaves an opener unclosed when the next opener line comes before a closing line", () => {
			expect(renderMarkdown(":::note\nx\n\n:::tip\ny\n:::")).toBe(
				'<p>:::note\nx</p>\n<aside class="callout callout--tip"><p>y</p>\n</aside>',
			);
		});
		it("renders 25000 \":\" and 105 dense unclosed openers in well under 200 ms (3.6 s and 0.46 s before)", () => {
			renderMarkdown(":::tip\nwarm up\n:::");
			expect(elapsed(":".repeat(25000))).toBeLessThan(200);
			expect(elapsed(fill(`${":::note a\n".repeat(105)}${"lorem ipsum ".repeat(2000)}`))).toBeLessThan(200);
		});
		it("renders unclosed openers, each at a block start, in well under 200 ms (0.6 s with a search to the field's end)", () => {
			expect(elapsed(fill(":::note\n\n"))).toBeLessThan(200);
			expect(elapsed(fill(":::x\n\n"))).toBeLessThan(200);
		});
	});
	it("renders mermaid fences as escaped <pre class=mermaid>", () => {
		expect(renderMarkdown("```mermaid\ngraph TD; A-->B\n```")).toBe('<pre class="mermaid">graph TD; A--&gt;B</pre>');
	});
	it("keeps language-* classes on code blocks", () => {
		expect(renderMarkdown("```js\nconst a = 1;\n```")).toContain('<code class="language-js">');
	});
	it("sanitizes inline markdown too", () => {
		expect(renderInlineMarkdown('<b onclick="x()">hi</b>')).toBe("<b>hi</b>");
	});
	it("drops url() smuggled past a newline", () => {
		expect(renderMarkdown('<div style="background: red\nurl(//evil.example/t.gif)">x</div>')).toBe("<div>x</div>");
		expect(renderMarkdown('<div style="background: red&#10;url(//evil.example/t.gif)">x</div>')).toBe("<div>x</div>");
	});
	it("drops every function that can fetch or leak: image-set, cross-fade, src, attr, var", () => {
		for (const fn of ["image-set", "-webkit-image-set", "cross-fade", "src", "element", "paint"]) {
			expect(renderMarkdown(`<div style="background: ${fn}('//evil.example/t.gif' 1x)">x</div>`)).toBe("<div>x</div>");
		}
		expect(renderMarkdown('<div style="width: attr(data-w px)">x</div>')).toBe("<div>x</div>");
	});
	it("drops protocol-relative URLs", () => {
		expect(renderMarkdown('<div style="background: //evil.example/t.gif">x</div>')).toBe("<div>x</div>");
	});
	it("keeps rgb() and gradients, drops calc() and min()", () => {
		expect(renderMarkdown('<div style="color: rgb(10, 20, 30); background: radial-gradient(circle, rgba(255,255,255,.4), transparent)">x</div>')).toBe(
			'<div style="color:rgb(10, 20, 30);background:radial-gradient(circle, rgba(255,255,255,.4), transparent)">x</div>',
		);
		expect(renderMarkdown('<div style="width: calc(100% - 20px); max-width: min(100%, 600px)">x</div>')).toBe("<div>x</div>");
	});
	it("drops exponent lengths and calc() that would paint past the page", () => {
		expect(renderMarkdown('<div style="box-shadow:0 0 0 1e4px red;margin:calc(0px - 1e4px)">x</div>')).toBe("<div>x</div>");
	});
	it("drops relative font sizes, em shadows and negative margins together", () => {
		expect(renderMarkdown('<div style="font-size:larger;box-shadow:0 0 0 .5em red;margin:0-256px">x</div>')).toBe("<div>x</div>");
	});
	it("keeps box properties on block tags only: inline padding, border and shadow paint outside the line box", () => {
		expect(renderMarkdown('Later <span style="padding:256% 0;background:#fff">x</span>')).toBe('<p>Later <span style="background:#fff">x</span></p>\n');
		expect(renderInlineMarkdown('<a href="/x" style="padding:256% 0;background:#fff">x</a>')).toBe('<a href="/x" style="background:#fff">x</a>');
		expect(renderMarkdown('<span style="font-size:128px;padding:16em 0;border:2em solid #fff">x</span>')).toBe('<p><span style="font-size:128px">x</span></p>\n');
	});
	it("keeps text and box properties together on block tags", () => {
		expect(renderMarkdown('<div style="color:red;padding:1em;border:1px solid #ccc">x</div>')).toBe(
			'<div style="color:red;padding:1em;border:1px solid #ccc">x</div>',
		);
	});
	it("drops line-height outside normal or 1 to 4", () => {
		expect(renderMarkdown('<p style="line-height:0">x</p>')).toBe("<p>x</p>");
		expect(renderMarkdown('<p style="line-height:1.6">x</p>')).toBe('<p style="line-height:1.6">x</p>');
	});
	it("drops full-page box-shadow spreads and viewport units", () => {
		expect(renderMarkdown('<div style="box-shadow: 0 0 0 9999px red">x</div>')).toBe("<div>x</div>");
		expect(renderMarkdown('<div style="box-shadow: 0 0 0 100vmax #000">x</div>')).toBe("<div>x</div>");
		expect(renderMarkdown('<div style="width: 100vw; color: red">x</div>')).toBe('<div style="color:red">x</div>');
		expect(renderMarkdown('<div style="box-shadow: 0 2px 8px rgba(0,0,0,0.2)">x</div>')).toBe('<div style="box-shadow:0 2px 8px rgba(0,0,0,0.2)">x</div>');
	});
	it("drops negative margins and absurd sizes", () => {
		expect(renderMarkdown('<div style="margin: -9999px 0 0 -9999px">x</div>')).toBe("<div>x</div>");
		expect(renderMarkdown('<div style="margin: -1px">x</div>')).toBe("<div>x</div>");
		expect(renderMarkdown('<div style="padding: 99999px; font-size: 9999px">x</div>')).toBe("<div>x</div>");
		expect(renderMarkdown('<div style="margin: 0 auto; padding: 100px 20px">x</div>')).toBe('<div style="margin:0 auto;padding:100px 20px">x</div>');
	});
	it("drops ruby tags: CSS Ruby inlinifies block children, which would carry block-only box styles into inline boxes", () => {
		expect(renderMarkdown('<div><ruby><li style="padding:256% 0;background:#fff">x</li></ruby></div>')).toBe(
			'<div><li style="padding:256% 0;background:#fff">x</li></div>',
		);
		expect(renderMarkdown('<div><ruby>a<rt><summary style="padding:256% 0;background:#fff">x</summary></rt></ruby></div>')).toBe(
			'<div>a<summary style="padding:256% 0;background:#fff">x</summary></div>',
		);
		expect(renderInlineMarkdown('<div><ruby><li style="padding:256% 0;background:#fff">x</li></ruby></div>')).toBe(
			'<div><li style="padding:256% 0;background:#fff">x</li></div>',
		);
	});
	it("keeps the text of ruby annotations and drops ruby, rb, rt, rtc and rp", () => {
		expect(renderMarkdown("<ruby>漢<rt>kan</rt></ruby>")).toBe("<p>漢kan</p>\n");
		expect(renderMarkdown("<ruby>a<rb>b</rb><rt>c</rt><rtc>d</rtc><rp>(</rp></ruby>")).toBe("<p>abcd(</p>\n");
	});
	it("drops upper-case property names (the whitelist is case-sensitive, so they fail closed)", () => {
		expect(renderMarkdown('<div style="POSITION: fixed; Background-Color: red; color: red">x</div>')).toBe('<div style="color:red">x</div>');
	});
	it("opens only external links in a new tab", () => {
		expect(renderMarkdown("[a](/docs/intro) [b](#top) [c](https://example.com)")).toBe(
			'<p><a href="/docs/intro">a</a> <a href="#top">b</a> <a href="https://example.com" rel="noopener noreferrer" target="_blank">c</a></p>\n',
		);
		expect(renderMarkdown('<a href="/docs/x" target="_top">t</a>')).toBe('<p><a href="/docs/x">t</a></p>\n');
	});
	describe("links follow the site's href rule (href.mjs, core isSafeHref)", () => {
		const a = (href) => renderInlineMarkdown(`<a href="${href}" target="_top" rel="opener">x</a>`);
		it("drops an href a browser resolves to another host, or that core would not render", () => {
			for (const href of ["/\\evil.example", "\\\\evil.example", " //evil.example", "//evil.example", "\\/evil.example", "foo/bar", "?q=1"]) {
				expect(a(href), href).toBe("<a>x</a>");
			}
		});
		it("opens http:host, tel: and mailto: in a new tab", () => {
			for (const href of ["http:evil.example", "tel:+15551234567", "mailto:a@example.com", "https://example.com/a"]) {
				expect(renderInlineMarkdown(`<a href="${href}">x</a>`), href).toBe(`<a href="${href}" rel="noopener noreferrer" target="_blank">x</a>`);
				expect(a(href), href).toBe(`<a href="${href}" target="_blank" rel="noopener noreferrer">x</a>`);
			}
		});
		it("keeps site paths and fragments in the same tab", () => {
			expect(a("/docs/intro")).toBe('<a href="/docs/intro" rel="opener">x</a>');
			expect(a("#top")).toBe('<a href="#top" rel="opener">x</a>');
		});
		it("holds inside an admonition too", () => {
			const out = renderMarkdown(':::tip T\n<a href="/\\evil.example">Docs</a> <a href="http:evil.example">More</a>\n:::');
			expect(out).toContain("<a>Docs</a>");
			expect(out).toContain('<a href="http:evil.example" rel="noopener noreferrer" target="_blank">More</a>');
		});
	});
});

describe("safeTone", () => {
	it("passes known tones through", () => {
		expect(safeTone("danger")).toBe("danger");
	});
	it("refuses anything else, so block data cannot inject classes", () => {
		expect(safeTone("x fixed inset-0 z-50")).toBe("info");
		expect(safeTone(undefined)).toBe("info");
	});
});

describe("renderMarkdown and renderInlineMarkdown when marked throws", () => {
	it("render nothing and warn without the field: 3000 nested quotes overflow marked's recursion", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			expect(renderMarkdown(`${"> ".repeat(3000)}a`)).toBe("");
			expect(warn).toHaveBeenCalledExactlyOnceWith("web9-blocks: a Markdown field did not render (RangeError)");
		} finally {
			warn.mockRestore();
		}
	});
	it("keep both renderers' parse and sanitize inside a try (source pin; it is the inline renderer's only coverage)", () => {
		const src = readFileSync(new URL("./markdown.mjs", import.meta.url), "utf8");
		for (const [name, parse] of [["renderMarkdown", "marked.parse(dedent(src))"], ["renderInlineMarkdown", "marked.parseInline(src)"]]) {
			const body = src.slice(src.indexOf(`export function ${name}(src) {`)).split("\n}\n")[0];
			expect(body, name).toMatch(new RegExp(`try \\{\\n\\t\\treturn sanitizeHtml\\(${parse.replace(/[()]/g, "\\$&")}, SANITIZE\\);\\n\\t\\} catch \\(e\\) \\{\\n\\t\\treturn failed\\(e\\);`));
		}
	});
});

describe("renderMarkdown and renderInlineMarkdown on a value that is not a string", () => {
	it("render nothing: a stored {toString:1} or deep array used to throw in String() and take the page down", () => {
		let deep = [];
		for (let i = 0; i < 3000; i++) deep = [deep];
		for (const v of [JSON.parse('{"toString":1}'), deep, 5, true, null, undefined, { a: 1 }, ["a"]]) {
			expect(renderMarkdown(v), JSON.stringify(v)?.slice(0, 20)).toBe("");
			expect(renderInlineMarkdown(v), JSON.stringify(v)?.slice(0, 20)).toBe("");
		}
	});
});

describe("renderMarkdown image sizes", () => {
	it("gives an image under /img its width and height from image-sizes.json", () => {
		expect(renderMarkdown("![ChatGPT](/img/chatgpt-models.png)")).toBe('<p><img src="/img/chatgpt-models.png" alt="ChatGPT" width="582" height="696" /></p>\n');
		expect(renderMarkdown('<img src="/img/chatgpt-models.png" onerror="x">')).toBe('<img src="/img/chatgpt-models.png" width="582" height="696" />');
	});
	it("keeps a width or height the content gives itself", () => {
		expect(renderMarkdown('<img src="/img/chatgpt-models.png" width="300">')).toBe('<img src="/img/chatgpt-models.png" width="300" />');
		expect(renderMarkdown('<img src="/img/chatgpt-models.png" height="40">')).toBe('<img src="/img/chatgpt-models.png" height="40" />');
	});
	it("adds nothing for a URL without a fixed size: elsewhere, unlisted, a fill SVG, a prototype name", () => {
		for (const src of ["https://x.y/a.png", "/img/nope.png", "/img/event/20250314_poster6.svg", "/img/chatgpt-models.png?v=2", "constructor", "__proto__"]) {
			expect(renderMarkdown(`![a](${src})`), src).not.toMatch(/width=|height=/);
		}
	});
});
