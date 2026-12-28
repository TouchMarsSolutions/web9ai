// The Markdown write budget (lib/markdown-budget.mjs) rests on what emdash 1.8 and its marked do. These tests hold the
// budget's two structural rules against marked's own token tree, and pin the converter the budget was measured on:
// they fail when an emdash upgrade moves the converter, changes its marked or its options, or adds a call site. Then
// re-check the budget against the new converter before updating a pin. emdash ships its src/, and resolves its own
// marked (nested under node_modules/emdash), so both are read from there; a missing file fails the test.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { markdownLines, markdownUsage } from "./lib/markdown-budget.mjs";

const core = (p) => new URL(`../../node_modules/emdash/src/${p}`, import.meta.url);
const nested = (p) => new URL(`../../node_modules/emdash/node_modules/marked/${p}`, import.meta.url);
const { Marked } = await import(nested("lib/marked.esm.js").href);
/** marked as core's converter sets it up (client/portable-text.ts, pinned below). */
const lexer = new Marked({ gfm: true, tokenizer: { url: () => undefined } });

/** The texts marked lexes inline in `tokens`: paragraphs, headings, the text of list items, and table cells. */
function inlineTexts(tokens, out = []) {
	for (const t of tokens ?? []) {
		if ((t.type === "paragraph" || t.type === "heading" || t.type === "text") && Array.isArray(t.tokens)) out.push(t.text);
		if (t.type === "table") for (const row of [t.header, ...t.rows]) for (const cell of row) out.push(cell.text);
		if (t.type === "list") for (const item of t.items) inlineTexts(item.tokens, out);
		else if (t.type === "blockquote") inlineTexts(t.tokens, out);
	}
	return out;
}

/** The deepest nesting of list and quote containers in `tokens`: how far marked's block lexer recursed. */
function containerDepth(tokens, depth = 0) {
	let most = depth;
	for (const t of tokens ?? []) {
		if (t.type === "blockquote") most = Math.max(most, containerDepth(t.tokens, depth + 1));
		else if (t.type === "list") for (const item of t.items) most = Math.max(most, containerDepth(item.tokens, depth + 1));
	}
	return most;
}

/** Per line of `lines`: the piece the budget puts it in (0 for an empty line) and whether it is an unmeasured custom block line. */
function budgetLines(lines) {
	const text = lines.join("\n");
	const startOf = [];
	for (let i = 0, at = 0; i < lines.length; at += lines[i].length + 1, i++) startOf.push(at);
	const out = lines.map(() => ({ piece: 0, customBlock: false }));
	let piece = 0;
	markdownLines(text, (start, _end, newPiece, nesting) => {
		if (newPiece) piece++;
		out[startOf.indexOf(start)] = { piece, customBlock: !nesting };
	});
	return out;
}

let seed = 20261227;
const random = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;

// Line shapes that open, continue or close each of marked's blocks; W becomes a word unique to the line
const BLOCK_SHAPES = [
	"W", "- W", "-", "  W", "    W", "\tW", "      W", "> W", ">", "1. W", "   - W", "    - W", "| W | W |", "|---|---|", "W | W", "-|-", "[W]:", "[W",
	"W]: u", "]: W", "[W]: <", "[W]: u '", '[W]: u "', 'W"', "W'", "```", "~~~", "<pre>", "</pre>", "<!--", "-->", "<div>", "</div>", "===", "---", "# W",
	"W  ", "W\\", "[W](", "(W", "W)", "`W", "*W", "- [ ] W", "> - W", "- > W", "  > W", "+ W", "10. W", "  ", "    ", "\t", " ", "<W", "W>", "W:", ": W", "\\",
	"W \\[", "![W]", "[W][", "][W]", "<?W", "W?>", "<!a", "<![CDATA[W", "\u00a0", "\f", "\u3000", "\u00a0W", "\u2028",
	"W\u2028W", "W\u2029- W", "\u00a0- W", "\f> W", "- \u00a0", "[W](\u00a0W", "W\u00a0\u00a0W",
];
// What a piece may begin under: a block of each kind that can still be open at an empty line
const OPENERS = ["W", "- W", "> W", "1. W", "    W", "- W  ", "```", "<pre>", "<!--", "<div>", "| W | W |", "[W]:", "[W", "<?W", "<!a", "- > W", "-", "W\\", "*W", "   - W"];
const CUSTOM_SHAPES = [
	'<!--ec:block {"a":"W"} -->', "<!--ec:block W> 'q' -->", "<!--ec:block --> W *a -->", "<!--ec:block W | a -->", "<!--ec:block ?>- W -->", "<!--ec:block x>> - W -->", "<!--ec:block ]]>- W -->",
];
// Lines of markers; HTML blocks that end in the middle of a line, with markers after them; task checkboxes; indentation
const MARKER_SHAPES = [
	"W", "- W", "-", "> W", ">", "10. W", "1. W", "2.", "- > W", "> - W", "> 10. W", "> >", "  W", "  - W", "  > W", "    W", "    - W", "\t- W",
	"---", "```", "# W", "<div>", "| W | W |", "<?W?>- W", "<!A>> W", "<?W", "?>- W", "]]>> > W", "<![CDATA[W", "<!-- W -->- W", "<!a", "W> - W", "W >> W",
	"> > > W", "- 1. + > W", "- [ ] > - W", "> - [ ] > W", "<?>- W", "<? <?>- W", "<!A>- - - - W", "   > W", "     > W", " ", "W <?", "W ?>- - W", CUSTOM_SHAPES[0], CUSTOM_SHAPES[4],
	// whitespace that is not a space or a tab, before, between and after markers and in the middle of a line
	"\u00a0- W", "\f> W", "- \u00a0", "-\u00a0W", ">\u00a0> W", "- \u2028- W", "W\u2028- W", "W\u2029> W", "> \u3000- W", "  \u00a0- W", "\ufeff- > W", "1.\u3000W", "- W\u2028  - W",
];
// (the last few: lines of whitespace that is not a space or a tab, which marked's list loop takes for blank lines)
const AFTER_EMPTY = ["W", "- W", "> W", "  - W", "  > W", "\t> W", "    W", " ", "<!a", "<?>", "<![CDATA[W", "\u00a0", "\f", "\v", "\u3000", "\u2028", "\ufeff", "\u00a0 \u00a0"];
const word = (i) => `Q${i}Z`;
const WORD = /Q(\d+)Z/g;
const fill = (shapes) => shapes.map((shape, i) => shape.replaceAll("W", word(i)));

/** The lines of `shapes` whose words marked lexes together although the budget puts them in different pieces: none, if the rule holds. */
function splitRun(shapes) {
	const lines = fill(shapes);
	const info = budgetLines(lines);
	let tokens;
	try {
		tokens = lexer.lexer(lines.join("\n"));
	} catch {
		return null;
	}
	for (const text of inlineTexts(tokens)) {
		const pieces = new Set([...text.matchAll(WORD)].map((m) => info[Number(m[1])].piece));
		if (pieces.size > 1) return lines;
	}
	return null;
}

/** The lines of `shapes` if marked nests containers deeper than the most markers the budget adds up over one piece. */
function nestsDeeper(shapes) {
	const lines = fill(shapes);
	const text = lines.join("\n");
	let tokens;
	try {
		tokens = lexer.lexer(text);
	} catch {
		return null;
	}
	return containerDepth(tokens) > markdownUsage(text).pieceMarkers ? lines : null;
}

/** The lines of `shapes` if marked lexes inline the word of a custom block line that the budget does not measure. */
function lexedCustomBlock(shapes) {
	const lines = fill(shapes);
	const info = budgetLines(lines);
	if (!info.some((l) => l.customBlock)) return null;
	let tokens;
	try {
		tokens = lexer.lexer(lines.join("\n"));
	} catch {
		return null;
	}
	for (const text of inlineTexts(tokens)) for (const m of text.matchAll(WORD)) if (info[Number(m[1])].customBlock) return lines;
	return null;
}

/** Runs `check` on every document that `generate` hands to its callback; the first few it finds fault with, as text. */
function faults(check, generate) {
	const found = [];
	generate((shapes) => {
		const bad = check(shapes);
		if (bad && found.length < 5) found.push(bad.join("\n"));
	});
	return found;
}

/** Random documents of 3 to 12 lines, a quarter of them empty. */
function randomDocuments(run, count, shapes) {
	for (let i = 0; i < count; i++) {
		const doc = [];
		for (let k = 0, n = 3 + random(10); k < n; k++) doc.push(random(4) === 0 ? "" : shapes[random(shapes.length)]);
		run(doc);
	}
}

/** Under each opener: every shape before an empty line and every shape after it, with a third line on either side. */
function aroundAnEmptyLine(run) {
	for (const b of BLOCK_SHAPES) for (const c of BLOCK_SHAPES) {
		run([b, "", c]);
		for (const a of OPENERS) {
			run([a, b, "", c]);
			run([a, "", b, c]);
		}
	}
	randomDocuments(run, 20000, [...BLOCK_SHAPES, ...CUSTOM_SHAPES]);
}

/**
 * Every two marker shapes in a row and in turn, around an empty line and each shape that may follow one, and long
 * documents of a few shapes each: nesting that would grow with the lines, and what ends a piece.
 */
function linesOfMarkers(run) {
	for (const a of MARKER_SHAPES) for (const b of MARKER_SHAPES) {
		run([a, b]);
		run(["- W", a, b, a, b, a, b, a, b]);
		for (const c of AFTER_EMPTY) {
			run([a, "", c, b]);
			run(["- W", a, "", c, b, "", c, b]);
		}
	}
	for (let i = 0; i < 8000; i++) {
		const palette = Array.from({ length: 2 + random(4) }, () => MARKER_SHAPES[random(MARKER_SHAPES.length)]);
		const doc = [];
		for (let k = 0, n = 12 + random(40); k < n; k++) doc.push(random(8) === 0 ? "" : palette[random(palette.length)]);
		run(doc);
	}
}

/** A custom block line between, before and after every two shapes, with and without an empty line before it. */
function aroundACustomBlock(run) {
	const shapes = [...OPENERS, ...MARKER_SHAPES.slice(23, 33), "  W", "===", "---", "W:", "</div>", "-->", "W?>", "]]>> W", "W>> W", "|---|---|"];
	for (const custom of CUSTOM_SHAPES) for (const a of shapes) for (const b of shapes) {
		run([a, custom, b]);
		run([a, "", custom, b]);
		run([custom, a, b]);
		run([a, b, custom]);
		run([a, b, "", custom]);
		run([a, "", custom, "", b]);
		run(["", custom, a, b]);
	}
	// a third of the lines a custom block, so that most random documents hold one
	randomDocuments(run, 20000, [...BLOCK_SHAPES, ...MARKER_SHAPES, ...Array.from({ length: 10 }, () => CUSTOM_SHAPES).flat()]);
}

describe("the budget's rules, held against marked's token tree", () => {
	it("marked lexes inline nothing that spans two pieces", { timeout: 60000 }, () => {
		expect(faults(splitRun, aroundAnEmptyLine)).toEqual([]);
	});
	it("marked never lexes inline a custom block line that the budget does not measure", { timeout: 60000 }, () => {
		expect(faults(lexedCustomBlock, aroundACustomBlock)).toEqual([]);
	});
	it("marked nests no deeper than the markers of one piece, added up", { timeout: 60000 }, () => {
		// so the cap on the markers of a piece bounds how deep marked recurses
		expect(faults(nestsDeeper, linesOfMarkers)).toEqual([]);
	});
	it("why markers are read after an HTML block end too: it can end in the middle of a line", () => {
		expect(containerDepth(lexer.lexer("<!A>>>> a"))).toBe(3);
		expect(markdownUsage("<!A>>>> a")).toMatchObject({ lineMarkers: 3, pieceMarkers: 3 });
		expect(containerDepth(lexer.lexer("<?x\ny ?>- - a"))).toBe(2);
		expect(markdownUsage("<?x\ny ?>- - a")).toMatchObject({ lineMarkers: 2, markerLine: 2, pieceMarkers: 2 });
		// a comment takes the rest of its line, so nothing after it nests
		expect(containerDepth(lexer.lexer("<!-- x -->> > > a"))).toBe(0);
		expect(markdownUsage("<!-- x -->> > > a").pieceMarkers).toBe(0);
	});
});

describe("the converter the budget was measured on", () => {
	it("is marked 17.0.6, nested under emdash, set up as the tests above set it up", () => {
		expect(JSON.parse(readFileSync(nested("package.json"), "utf8")).version).toBe("17.0.6");
		const converter = readFileSync(core("client/portable-text.ts"), "utf8");
		expect(converter).toContain('import { Marked, type MarkedToken, type Tokens } from "marked";');
		expect(converter).toContain("markdownLexer ??= new Marked({ gfm: true, tokenizer: { url: () => undefined } });");
		expect(converter).toContain("return convertTokens(markdownLexer.lexer(markdown) as MarkedToken[]);");
		// the custom block line the budget does not measure is core's opaque fence, read off an HTML token line by line
		expect(converter).toContain("const OPAQUE_FENCE_PATTERN = /^<!--ec:block (.+) -->$/;");
		expect(converter).toContain('for (const line of token.raw.trimEnd().split("\\n")) {\n\t\t\t\t\tconst match = line.match(OPAQUE_FENCE_PATTERN);');
	});
	it("converts a string in a portableText field of data, and in a block type's portableText field, and nothing else", () => {
		const converter = readFileSync(core("client/portable-text.ts"), "utf8");
		const write = converter.slice(converter.indexOf("export function convertDataForWrite("));
		expect(write.slice(0, write.indexOf("\n}\n"))).toBe(
			[
				"export function convertDataForWrite(",
				"\tdata: Record<string, unknown>,",
				"\tfields: FieldSchema[],",
				"): Record<string, unknown> {",
				"\tconst result = { ...data };",
				"\tfor (const field of fields) {",
				'\t\tif (field.type === "portableText" && typeof result[field.slug] === "string") {',
				"\t\t\tresult[field.slug] = markdownToPortableText(result[field.slug] as string);",
				'\t\t} else if (field.type === "blocks" && Array.isArray(result[field.slug])) {',
				'\t\t\tresult[field.slug] = convertNestedBlockPortableText(result[field.slug], field, "write");',
				"\t\t}",
				"\t}",
				"\treturn result;",
			].join("\n"),
		);
		// inside a blocks field, only a block type field of type portableText is converted
		expect(converter).toContain('if (nestedField.type !== "portableText") continue;');
		expect(converter).toContain('} else if (direction === "write" && typeof nestedValue === "string") {\n\t\t\t\trecord[nestedField.slug] = markdownToPortableText(nestedValue);');
	});
	it("is called on the server by content_create and content_update only", () => {
		// every file of core that names the converter: the client SDK (which converts before it sends) and the MCP server
		const files = readdirSync(core(""), { recursive: true })
			.filter((f) => /\.(ts|astro)$/.test(f) && !/\.test\.ts$/.test(f))
			.filter((f) => /markdownToPortableText|convertDataForWrite/.test(readFileSync(core(f), "utf8")))
			.sort();
		expect(files).toEqual(["client/index.ts", "client/portable-text.ts", "mcp/server.ts"]);
		const server = readFileSync(core("mcp/server.ts"), "utf8");
		expect(server.match(/convertDataForWrite\(/g)).toHaveLength(1);
		expect(server).toContain("async function convertWriteData(\n\tec: EmDashHandlers,\n\tcollection: string,\n\tdata: Record<string, unknown>,\n): Promise<Record<string, unknown>> {");
		const tool = (name) => {
			const at = server.search(new RegExp(`registerTool\\(\\s*"${name}"`));
			return server.slice(at, server.indexOf("registerTool(", at + 1));
		};
		const calls = [...server.matchAll(/registerTool\(\s*"([a-z_]+)"/g)].map((m) => m[1]).filter((name) => tool(name).includes("convertWriteData("));
		expect(calls).toEqual(["content_create", "content_update"]);
		expect(tool("content_create")).toContain("const data = await convertWriteData(emdash, args.collection, args.data);");
		expect(tool("content_update")).toContain("const data = args.data\n\t\t\t\t? await convertWriteData(emdash, args.collection, args.data)\n\t\t\t\t: args.data;");
		// a batch is at most 100 messages, all converted in the one request: the budget is of the request
		expect(readFileSync(new URL("../../node_modules/@modelcontextprotocol/sdk/dist/esm/server/requestBody.js", import.meta.url), "utf8")).toContain("export const MAX_BATCH_SIZE = 100;");
	});
});
