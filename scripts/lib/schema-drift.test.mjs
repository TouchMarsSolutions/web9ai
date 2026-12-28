import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { schemaDrift } from "./schema-drift.mjs";

const seed = JSON.parse(readFileSync(new URL("../../seed/seed.json", import.meta.url), "utf8"));
const types = new Map(seed.blockTypes.map((t) => [t.slug, t]));
/** A seed collection in the shape MCP schema_get_collection returns (blocks fields carry their blockTypes). */
const live = (c) => ({ ...c, fields: c.fields.map((f) => (f.type === "blocks" ? { ...f, blockTypes: f.validation.allowedTypes.map((t) => types.get(t)) } : f)) });

describe("schemaDrift", () => {
	it("finds none in the seed's collections", () => {
		for (const c of seed.collections) expect(schemaDrift(live(c)), c.slug).toEqual([]);
	});
	it("reports a portableText or image field the pinned tables lack", () => {
		const docs = live(seed.collections.find((c) => c.slug === "docs"));
		docs.fields.push({ slug: "summary", type: "portableText" }, { slug: "cover", type: "image" });
		expect(schemaDrift(docs)).toEqual([
			"schema drift: docs.summary is a portableText field missing from PT_FIELDS",
			"schema drift: docs.cover is an image field missing from IMAGE_FIELDS",
		]);
		expect(schemaDrift({ slug: "products", fields: [{ slug: "body", type: "portableText" }] })).toEqual([
			"schema drift: products.body is a portableText field missing from PT_FIELDS",
		]);
	});
	it("reports an image path in any version of a block type that BLOCK_IMAGE_FIELDS lacks", () => {
		const pages = live(seed.collections.find((c) => c.slug === "pages"));
		const layout = pages.fields.find((f) => f.slug === "layout");
		const hero = layout.blockTypes.find((t) => t.slug === "hero");
		layout.blockTypes = [
			...layout.blockTypes.filter((t) => t !== hero),
			{ ...hero, versions: [...hero.versions, { version: 2, fields: [{ slug: "background", type: "image" }, { slug: "logos", type: "repeater", validation: { subFields: [{ slug: "img", type: "image" }] } }] }] },
		];
		expect(schemaDrift(pages)).toEqual([
			'schema drift: pages.layout hero v2 has image path "background" missing from BLOCK_IMAGE_FIELDS',
			'schema drift: pages.layout hero v2 has image path "logos[].img" missing from BLOCK_IMAGE_FIELDS',
			'schema drift: pages.layout hero v2 has text path "background.alt" missing from BLOCK_TEXT_FIELDS',
			'schema drift: pages.layout hero v2 has text path "logos[].img.alt" missing from BLOCK_TEXT_FIELDS',
		]);
	});
	it("reports a text path (string, text, url, an image's alt) in any version of a block type that BLOCK_TEXT_FIELDS lacks", () => {
		const pages = live(seed.collections.find((c) => c.slug === "pages"));
		const layout = pages.fields.find((f) => f.slug === "layout");
		const grid = layout.blockTypes.find((t) => t.slug === "feature_grid");
		const fields = [
			{ slug: "title", type: "string" },
			{ slug: "kicker", type: "string" },
			{ slug: "note", type: "text" },
			{ slug: "more", type: "url" },
			{ slug: "logo", type: "image" },
			{ slug: "count", type: "number" },
			{ slug: "features", type: "repeater", validation: { subFields: [{ slug: "title", type: "string" }, { slug: "cta", type: "string" }, { slug: "icon", type: "image" }] } },
		];
		layout.blockTypes = [...layout.blockTypes.filter((t) => t !== grid), { ...grid, versions: [...grid.versions, { version: 2, fields }] }];
		expect(schemaDrift(pages)).toEqual([
			'schema drift: pages.layout feature_grid v2 has image path "logo" missing from BLOCK_IMAGE_FIELDS',
			'schema drift: pages.layout feature_grid v2 has image path "features[].icon" missing from BLOCK_IMAGE_FIELDS',
			'schema drift: pages.layout feature_grid v2 has text path "kicker" missing from BLOCK_TEXT_FIELDS',
			'schema drift: pages.layout feature_grid v2 has text path "note" missing from BLOCK_TEXT_FIELDS',
			'schema drift: pages.layout feature_grid v2 has text path "more" missing from BLOCK_TEXT_FIELDS',
			'schema drift: pages.layout feature_grid v2 has text path "logo.alt" missing from BLOCK_TEXT_FIELDS',
			'schema drift: pages.layout feature_grid v2 has text path "features[].cta" missing from BLOCK_TEXT_FIELDS',
			'schema drift: pages.layout feature_grid v2 has text path "features[].icon.alt" missing from BLOCK_TEXT_FIELDS',
		]);
	});
	it("reports what the Markdown write budget does not measure: search_text as portableText, a block type's portableText field", () => {
		const pages = live(seed.collections.find((c) => c.slug === "pages"));
		pages.fields = pages.fields.map((f) => (f.slug === "search_text" ? { ...f, type: "portableText" } : f));
		const layout = pages.fields.find((f) => f.slug === "layout");
		const hero = layout.blockTypes.find((t) => t.slug === "hero");
		const fields = [...hero.versions.at(-1).fields, { slug: "intro", type: "portableText" }, { slug: "rows", type: "repeater", validation: { subFields: [{ slug: "note", type: "portableText" }] } }];
		layout.blockTypes = [...layout.blockTypes.filter((t) => t !== hero), { ...hero, versions: [...hero.versions, { version: 9, fields }] }];
		expect(schemaDrift(pages)).toEqual([
			"schema drift: pages.search_text is a portableText field missing from PT_FIELDS",
			"schema drift: pages.search_text is a portableText field that the Markdown write budget leaves out (NOT_CONVERTED)",
			'schema drift: pages.layout hero v9 has portableText field "intro", whose Markdown the write budget does not measure',
		]);
	});
	it("reads a collection without fields, and a field without a slug, as no drift", () => {
		for (const c of [{}, { slug: "x" }, { slug: "x", fields: "y" }, { slug: "x", fields: [null, 5, { type: "blocks" }, { type: "portableText" }] }]) expect(schemaDrift(c)).toEqual([]);
	});
	it("throws on a blocks field whose block types it cannot read, rather than reading them as no image paths", () => {
		const blocks = (blockTypes) => ({ slug: "pages", fields: [{ slug: "layout", type: "blocks", blockTypes }] });
		for (const blockTypes of [undefined, null, "hero", { hero: {} }]) expect(() => schemaDrift(blocks(blockTypes)), String(blockTypes)).toThrow("schema_get_collection: pages.layout is a blocks field without a blockTypes array");
		for (const type of [null, "hero", { versions: [] }, { slug: "hero" }, { slug: "hero", versions: "v" }]) {
			expect(() => schemaDrift(blocks([type])), JSON.stringify(type)).toThrow("schema_get_collection: pages.layout has a block type without a slug and a versions array");
		}
		for (const version of [null, { version: 1 }, { version: 1, fields: "f" }]) {
			expect(() => schemaDrift(blocks([{ slug: "hero", versions: [version] }])), JSON.stringify(version)).toThrow("schema_get_collection: pages.layout hero has a version without a fields array");
		}
		expect(schemaDrift(blocks([]))).toEqual([]);
	});
});
