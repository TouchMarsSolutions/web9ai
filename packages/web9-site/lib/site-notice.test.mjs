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
	it("is rendered once by Base.astro, above the header, as plain text", () => {
		const base = readFileSync(new URL("../../../src/layouts/Base.astro", import.meta.url), "utf8");
		expect(base).toContain("const notice = siteNotice(locale);");
		expect(base.match(/\{notice\.text\}/g)).toHaveLength(1);
		expect(base.indexOf("{notice.text}")).toBeLessThan(base.indexOf('<header class="site-header'));
	});
});
