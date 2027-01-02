import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CANONICAL_ORIGIN, RETIRED_DOMAIN } from "./canonical-host.mjs";
import { siteNotice } from "./site-notice.mjs";

describe("siteNotice", () => {
	it("names the address the site moved to and the domain it left, in both locales", () => {
		for (const locale of ["en", "zh-CN"]) {
			const { label, text } = siteNotice(locale);
			expect(label, locale).not.toBe("");
			expect(text, locale).toContain(new URL(CANONICAL_ORIGIN).host);
			expect(text, locale).toContain(RETIRED_DOMAIN);
		}
		expect(siteNotice("en").text).toBe(
			"Web9.AI has moved to web9.tijiai.com. The web9.ai domain is being retired and all of its content now lives here, so please update your bookmarks and links.",
		);
		expect(siteNotice("zh-CN").text).toBe("本站已迁到 web9.tijiai.com。web9.ai 这个域名今后不再使用，全部内容都搬到了这里，请更新书签和链接。");
	});
	it("gives each locale its own text, and a locale without one the en text", () => {
		expect(siteNotice("zh-CN")).not.toEqual(siteNotice("en"));
		expect(siteNotice("fr")).toBe(siteNotice("en"));
		expect(siteNotice("constructor")).toBe(siteNotice("en"));
	});
	it("cuts the sentence around the host, which links to the home page of the locale on the canonical origin", () => {
		for (const locale of ["en", "zh-CN"]) {
			const { before, host, after, text } = siteNotice(locale);
			expect(host, locale).toBe(new URL(CANONICAL_ORIGIN).host);
			expect(`${before}${host}${after}`, locale).toBe(text);
			for (const part of [before, host, after]) expect(part, locale).not.toMatch(/[<>&]/);
		}
		expect(siteNotice("en").href).toBe(`${CANONICAL_ORIGIN}/`);
		expect(siteNotice("zh-CN").href).toBe(`${CANONICAL_ORIGIN}/zh-CN/`);
	});
	it("is rendered once by Base.astro, above the header, with the host as a link and no markup from a string", () => {
		const base = readFileSync(new URL("../../../src/layouts/Base.astro", import.meta.url), "utf8");
		expect(base).toContain("const notice = siteNotice(locale);");
		// One line, so that no whitespace of the template lands between the words and the link
		const line =
			'{notice.before}<a href={notice.href} class="font-medium text-text underline underline-offset-2 hover:text-brand">{notice.host}</a>{notice.after}';
		expect(base.split(line)).toHaveLength(2);
		expect(base.indexOf(line)).toBeLessThan(base.indexOf('<header class="site-header'));
		expect(base).not.toContain("{notice.text}");
		expect(base.match(/\{notice\.\w+\}/g).toSorted()).toEqual(["{notice.after}", "{notice.before}", "{notice.host}", "{notice.href}", "{notice.label}"]);
	});
});
