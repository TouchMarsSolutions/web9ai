import { describe, expect, it } from "vitest";
import { OTHER_SPACE_RUN, markdownDensity, spaceRuns } from "../../web9-blocks/lib/markdown-density.mjs";
import { MARKDOWN_BUDGET, convertedStrings, markdownBudgetProblems, markdownUsage } from "./markdown-budget.mjs";

const usage = (text) => {
	const { characters, items, work, definitions, lineMarkers } = markdownUsage(text);
	return { characters, items, work, definitions, lineMarkers };
};
// The scan work of the pieces alone, without what the whitespace runs add (tested on its own below)
const scan = (text) => markdownUsage(text).work - spaceRuns(text).spaceSquares;
const CUSTOM = '<!--ec:block {"_type":"callout","body":"*a* _b_ [c](d) \\\\n e@f"} -->';

describe("markdownUsage", () => {
	it("counts nothing but characters in plain text", () => {
		expect(usage("")).toEqual({ characters: 0, items: 0, work: 0, definitions: 0, lineMarkers: 0 });
		// one piece of one line: characters (with the line end) × (0 delimiters + 1 line)
		expect(usage("plain words")).toEqual({ characters: 11, items: 0, work: 12, definitions: 0, lineMarkers: 0 });
	});
	it("counts each delimiter and each line break as an item", () => {
		for (const c of "*_~`!<\\[]") expect(usage(`a${c}b`).items, c).toBe(1);
		for (const c of "()>#-+:.&'\"/=") expect(usage(`a${c}b`).items, c).toBe(0);
		expect(usage("a\nb\nc").items).toBe(2);
		expect(usage("**a** `b` [c](d)").items).toBe(8);
	});
	it("reads \\r\\n and a lone \\r as one line break each, as marked does", () => {
		expect(usage("a\r\nb\rc")).toEqual(usage("a\nb\nc"));
		expect(usage("a\r\n\r\nb").characters).toBe(4);
	});
	it("counts where the text rule stops for a link, and the characters it reads one at a time before an @", () => {
		expect(usage("see http://a.b and www.a.b").items).toBe(2);
		expect(usage("mailto:x or w w w . a").items).toBe(0);
		// "name" before the @: 4 items, and 4 × 4 of work beside the line's 14
		expect(usage("name@host.com")).toMatchObject({ items: 4, work: 14 + 16 });
		// a run ends at a character an address cannot hold
		expect(usage("a b,cd@e").items).toBe(2);
		expect(usage("@name and 中@x").items).toBe(0);
	});
	it("counts a table by its lines × its columns: marked pads every row to the header", () => {
		const table = "| a | b |\n|---|---|\n| c | d |";
		// 2 line breaks, and 3 lines × (3 pipes + 1)
		expect(usage(table).items).toBe(2 + 3 * 4);
		// rows without a pipe are rows of the same table
		expect(usage(`${table}\ne\nf`).items).toBe(4 + 5 * 4);
		// the widest line of the piece sets the columns
		expect(usage("a|b\nc|d|e|f").items).toBe(1 + 2 * 4);
		// another piece, another table
		expect(usage(`${table}\n\nplain\ntext`).items).toBe(5 + 3 * 4);
	});
	it("multiplies a piece's characters by its delimiters and lines", () => {
		// 8 characters with the line end; 2 delimiters + 1 line
		expect(usage("*a* text").work).toBe(9 * 3);
		// two lines of one piece: 12 characters, 2 delimiters + 2 lines
		expect(usage("*a* b\nc d e").work).toBe(12 * 4);
		// two pieces: each on its own
		expect(scan("*a* b\n\nc d e")).toBe(6 * 3 + 6 * 1);
	});
	it("ends a piece only at an empty line followed by a line that begins with a non-whitespace character", () => {
		const one = scan;
		// an indented line after the empty line stays in the piece: the same as without the empty line
		expect(one("*a*\n\n  *b*")).toBe(one("*a*\n  *b*"));
		expect(one("*a*\n\n  *b*")).toBe(10 * (4 + 2 * 2));
		// an unindented one starts a piece: 4 × (2 + 1) for each
		expect(one("*a*\n\n*b*")).toBe(2 * 4 * 3);
		expect(one("*a*\n\n*b*")).toBeLessThan(one("*a*\n\n *b*"));
		expect(one("*a*\n\n*b*")).toBeLessThan(one("*a*\n\n\t*b*"));
		// a line of spaces is not an empty line
		expect(one("*a*\n \n*b*")).toBeGreaterThan(one("*a*\n\n*b*"));
		// several empty lines are one boundary
		expect(one("*a*\n\n\n\n*b*")).toBe(one("*a*\n\n*b*"));
	});
	it("multiplies a piece's lines by its nesting depth: markers at a line start plus half its indentation", () => {
		// 4 characters, 0 delimiters, 1 line at depth 1 (one marker)
		expect(usage("- a").work).toBe(4 * 2);
		// depth 2: one marker and two columns
		expect(scan("  - a")).toBe(6 * 3);
		// a tab is four columns
		expect(usage("\t- a").work).toBe(5 * 4);
		// the deepest line sets the depth of its piece: 2 lines × (1 + 3)
		expect(scan("- a\n    - b")).toBe(12 * 8);
	});
	it("adds the square of each run of two or more whitespace characters, line breaks included", () => {
		// one piece of 5 characters and a line end, 1 line: 6; no run
		expect(usage("a b c").work).toBe(6);
		// a run of 3 spaces
		expect(usage("a   b").work).toBe(6 + 9);
		// runs of 2 (the empty line) and of 4 (a line break, a tab, two spaces); the pieces: 2 × 1, and 7 characters ×
		// 2 lines at depth 3 (six columns of indentation)
		expect(usage("a\n\nb\n\t  c").work).toBe(2 + 7 * (2 * (1 + 3)) + 4 + 16);
		// whitespace of any kind is one run, and a custom block line is read too
		expect(markdownUsage("a\u00a0 \u3000b").work - 6).toBe(9);
		expect(markdownUsage(`<!--ec:block {"a":"b    c"} -->`).work).toBe(16);
		// the run after a link opener is where it costs: 2 delimiters and 1 line, and 100 × 100
		const opener = `[a](${" ".repeat(100)}b`;
		expect(usage(opener).work).toBe((opener.length + 1) * 3 + 100 * 100);
	});
	it("reports the most list or quote markers on one line, by the rule of markdown-density", () => {
		expect(markdownUsage("a\n> > - 1. b\n> c")).toMatchObject({ lineMarkers: 4, markerLine: 2 });
		expect(markdownUsage("- - -\n* * * *").lineMarkers).toBe(0);
		let seed = 7;
		const random = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
		const tokens = [">", "-", "*", "+", "1.", "12)", "1234567890.", " ", "\t", "a", "\n", "- - -", "***", "_", ".", ")", "0"];
		for (let i = 0; i < 20000; i++) {
			let text = "";
			for (let k = 0, n = 1 + random(12); k < n; k++) text += tokens[random(tokens.length)];
			const density = markdownDensity(text);
			expect(markdownUsage(text), JSON.stringify(text)).toMatchObject({ lineMarkers: density.lineMarkers, markerLine: density.markerLine });
		}
	});
	it("reads the markers after an HTML block that ends in the middle of a line, and after a task checkbox", () => {
		expect(markdownUsage("<?a?>> > - b")).toMatchObject({ lineMarkers: 3, markerLine: 1 });
		expect(markdownUsage("a\n- [ ] > > b")).toMatchObject({ lineMarkers: 3, markerLine: 2 });
		// they count towards the depth of the piece: 3 markers and 3 columns of blanks between them make depth 4, for
		// 12 characters and a line end, 1 delimiter and 1 line
		expect(usage("<?a?>> > - b").work).toBe(13 * (1 + 1 * (1 + 4)));
		// a comment takes the rest of its line, and a ">" that ends no such block starts nothing
		expect(markdownUsage("<!-- a -->> > b\na>> - b").lineMarkers).toBe(0);
	});
	it("adds up the markers of the lines of a piece, by the rule of markdown-density", () => {
		expect(markdownUsage("a\n\n- a\n- b\n\n  - c\n \n\t> d\n\ne\n> f")).toMatchObject({ pieceMarkers: 4, pieceLine: 3 });
		expect(markdownUsage("x\r\n\r\n<?a?>- - b\r- [ ] > c\n\n> > d\n- e\n1. f\n")).toMatchObject({ pieceMarkers: 4, pieceLine: 3 });
		expect(markdownUsage("a\n\nb")).toMatchObject({ pieceMarkers: 0, pieceLine: 0 });
		// an unmeasured custom block line begins a piece like any unindented line after an empty one, and holds no markers
		expect(markdownUsage(`- a\n\n${CUSTOM}\n\n  - b\n\n  - c\n\n- d`)).toMatchObject({ pieceMarkers: 2, pieceLine: 3 });
	});
	it("counts a ]: as a reference definition", () => {
		expect(usage("[a]: /b\n[c]: /d").definitions).toBe(2);
		expect(usage("[a](b): c").definitions).toBe(0);
	});
	it("does not measure a custom block line at the start or after an empty line, but counts its characters", () => {
		expect(usage(CUSTOM)).toEqual({ characters: CUSTOM.length, items: 0, work: 0, definitions: 0, lineMarkers: 0 });
		// (the two empty lines: a run of two line breaks each)
		expect(usage(`text\n\n${CUSTOM}\n\ntext`)).toEqual({ characters: CUSTOM.length + 12, items: 4, work: 5 + 5 + 4 + 4, definitions: 0, lineMarkers: 0 });
		// what follows the line on the next line is measured, in the same piece
		expect(usage(`${CUSTOM}\n*a*`).work).toBe(4 * 3);
	});
	it("measures a custom block line while a <?, <!x or <![ may be open: that HTML block runs on to its >, which may be inside the line", () => {
		for (const open of ["<?", "<!a", "<![CDATA[", "text <?x more", "<?x?> <!y", "<?>"]) {
			expect(usage(`${open}\n\n${CUSTOM}`).items, open).toBeGreaterThan(usage(open).items + 8);
		}
		// not once it has ended, not after a comment or a tag, and not for one inside an unmeasured custom block line itself
		for (const before of ["<?x?>", "<!DOCTYPE html>", "<![CDATA[x]]>", "<!-- a -->", "<div>", "a < b ! c ? d", CUSTOM.replace("*a*", "<?a")]) {
			expect(usage(`${before}\n\n${CUSTOM}`).items, before).toBe(usage(before).items + 2);
		}
	});
	it("measures a custom block line that does not follow an empty line, and a line that only resembles one", () => {
		const measured = usage(`x\n${CUSTOM}`);
		expect(measured.items).toBeGreaterThan(8);
		expect(usage(`x\n \n${CUSTOM}`).items).toBeGreaterThan(8);
		for (const line of [` ${CUSTOM}`, CUSTOM.replace(" -->", "-->"), `${CUSTOM} `, "<!--ec:block  -->".replace("  ", " "), CUSTOM.replace("ec:block", "ec:blocks"), `> ${CUSTOM}`]) {
			expect(usage(`\n${line}`).items, line).toBeGreaterThan(0);
		}
	});
});

describe("convertedStrings", () => {
	it("takes every string directly in data, whatever its field", () => {
		expect(convertedStrings({ title: "t", body: "# b", count: 3, flag: true, none: null })).toEqual([["title", "t"], ["body", "# b"]]);
	});
	it("leaves out search_text, which no collection converts and the save hook replaces", () => {
		expect(convertedStrings({ body: "b", search_text: "*".repeat(5000) })).toEqual([["body", "b"]]);
	});
	it("takes no string from inside an array or a record: a Portable Text body or a blocks field is not converted", () => {
		const body = [{ _type: "block", _key: "a", children: [{ _type: "span", text: "*".repeat(5000) }] }, { _type: "callout", body: "*".repeat(5000) }];
		expect(convertedStrings({ body, layout: [{ _type: "hero", title: "*".repeat(5000) }], seo: { title: "*".repeat(5000) } })).toEqual([]);
	});
	it("gives nothing for data that is not a record", () => {
		for (const data of [undefined, null, "body", 3, ["body"]]) expect(convertedStrings(data)).toEqual([]);
	});
});

describe("markdownBudgetProblems", () => {
	const B = MARKDOWN_BUDGET;
	it("has the measured budget: a change has to be measured against the converter again (spec 2026-10-17 §3.7)", () => {
		expect(B).toEqual({ characters: 100000, items: 4000, work: 1500000, definitions: 16, lineMarkers: 8, pieceMarkers: 128, otherSpaceRun: 4 });
		expect(B.otherSpaceRun).toBe(OTHER_SPACE_RUN);
	});
	it("accepts nothing to convert, and Markdown within the budget", () => {
		expect(markdownBudgetProblems([])).toEqual([]);
		expect(markdownBudgetProblems([["content_create data.body", "# Title\n\nSome **bold** text and a [link](https://example.com).\n\n- one\n- two\n"]])).toEqual([]);
	});
	it("refuses more characters than the cap without reading them, and says how to send the field instead", () => {
		expect(markdownBudgetProblems([["content_update data.body", "a".repeat(B.characters)]])).toEqual([]);
		expect(markdownBudgetProblems([["content_update data.body", "a".repeat(B.characters + 1)]])).toEqual([
			`Markdown in content_update data.body: at most ${B.characters} characters of Markdown per request (got ${B.characters + 1}); send the field as a Portable Text array instead, which is not converted`,
		]);
		// a custom block line is not measured, but its characters count
		expect(markdownBudgetProblems([["a", `<!--ec:block ${"x".repeat(B.characters)} -->`]])).toHaveLength(1);
	});
	it("refuses more items than the cap", () => {
		// each paragraph: one delimiter and two line breaks
		const paragraphs = (n) => "*a\n\n".repeat(n);
		const most = Math.floor(B.items / 3);
		expect(markdownBudgetProblems([["f", paragraphs(most)]])).toEqual([]);
		const problems = markdownBudgetProblems([["f", paragraphs(most + 1)]]);
		expect(problems).toEqual([expect.stringMatching(new RegExp(`^Markdown in f: at most ${B.items} delimiters, line breaks and table cells per request \\(got ${3 * (most + 1)}\\); send the field as a Portable Text array`))]);
	});
	it("refuses more scan work than the cap", () => {
		// one line of n characters holding d delimiters: (n + 1) × (d + 1)
		const line = (n, d) => "*".repeat(d) + "a".repeat(n - d);
		const d = 99;
		const n = Math.floor(B.work / (d + 1)) - 1;
		expect(markdownUsage(line(n, d)).work).toBeLessThanOrEqual(B.work);
		expect(markdownBudgetProblems([["f", line(n, d)]])).toEqual([]);
		expect(markdownBudgetProblems([["f", line(n + 1, d)]])).toEqual([expect.stringContaining("Markdown in f: over the scan budget (")]);
		expect(markdownBudgetProblems([["f", line(n + 1, d)]])).toEqual([expect.stringContaining("): a block of text with many delimiters or lines and no empty line before an unindented line; split it, or use fewer; send")]);
		// the same text cut into pieces is within it
		expect(markdownBudgetProblems([["f", line(n + 1, d).replace(/a{2000}/g, "$&\n\n")]])).toEqual([]);
	});
	it("refuses a long run of whitespace by its square, and whitespace that is not a space, a tab or a line break by the rule of markdown-density", () => {
		// a run of n spaces between two letters: 3 + n characters and a line end, and n × n
		const run = (n) => `a${" ".repeat(n)}b`;
		let n = Math.floor(Math.sqrt(B.work));
		while (n + 3 + n * n > B.work) n--;
		expect(markdownUsage(run(n)).work).toBe(n + 3 + n * n);
		expect(markdownBudgetProblems([["f", run(n)]])).toEqual([]);
		expect(markdownBudgetProblems([["f", run(n + 1)]])).toEqual([
			`Markdown in f: over the scan budget (${n + 4 + (n + 1) * (n + 1)}, at most ${B.work}): mostly long stretches of whitespace, which count by the square of their length; shorten them; send the field as a Portable Text array instead, which is not converted`,
		]);
		// the other kind: at most a few in a row anywhere, and none in the whitespace after a link opener
		const nbsp = "\u00a0";
		expect(markdownBudgetProblems([["f", `10${nbsp}km, a${nbsp.repeat(B.otherSpaceRun)}b\n\n\u3000\u3000Indented, [a](b${nbsp}c) and [d]( e${nbsp})`]])).toEqual([]);
		expect(markdownBudgetProblems([["f", `a\nb${nbsp.repeat(B.otherSpaceRun)}\u3000c`]])).toEqual([
			`Markdown in f: at most ${B.otherSpaceRun} whitespace characters in a row that are not spaces, tabs or line breaks, such as no-break spaces (got ${B.otherSpaceRun + 1} on line 2); send the field as a Portable Text array instead, which is not converted`,
		]);
		for (const after of [nbsp, ` ${nbsp}`, `\n\t\u3000`, "\f", "\u2028 "]) {
			expect(markdownBudgetProblems([["f", `a\n\nsee [b](${after}c)`]]), JSON.stringify(after)).toEqual([
				`Markdown in f: only spaces, tabs and line breaks may follow "](" (line 3 has other whitespace there, such as a no-break space); send the field as a Portable Text array instead, which is not converted`,
			]);
		}
	});
	it("refuses more reference definitions and more markers on one line than the caps", () => {
		const definitions = (n) => Array.from({ length: n }, (_, i) => `[r${i}]: /u`).join("\n");
		expect(markdownBudgetProblems([["f", definitions(B.definitions)]])).toEqual([]);
		expect(markdownBudgetProblems([["f", definitions(B.definitions + 1)]])).toEqual([expect.stringContaining(`at most ${B.definitions} "]:" (reference definitions) per request (got ${B.definitions + 1})`)]);
		expect(markdownBudgetProblems([["f", `${"> ".repeat(B.lineMarkers)}a`]])).toEqual([]);
		expect(markdownBudgetProblems([["f", `a\n${"> ".repeat(B.lineMarkers + 1)}a`]])).toEqual([
			`Markdown in f: at most ${B.lineMarkers} list or quote markers at the start of a line (got ${B.lineMarkers + 1} on line 2); send the field as a Portable Text array instead, which is not converted`,
		]);
		expect(markdownBudgetProblems([["f", `<?a?>${">".repeat(B.lineMarkers)} a`]])).toEqual([]);
		expect(markdownBudgetProblems([["f", `<?a?>${">".repeat(B.lineMarkers + 1)} a`]])).toEqual([
			expect.stringContaining(`Markdown in f: at most ${B.lineMarkers} list or quote markers at the start of a line (got ${B.lineMarkers + 1} on line 1)`),
		]);
	});
	it("refuses more markers in one piece than the cap, and names the line the piece begins on", () => {
		const list = (n) => `a\n\n${"- a\n".repeat(n)}`;
		expect(markdownBudgetProblems([["f", `${list(B.pieceMarkers)}\nb\n${"> a\n".repeat(B.pieceMarkers)}`]])).toEqual([]);
		expect(markdownBudgetProblems([["f", `${list(B.pieceMarkers)}\n  - a`]])).toEqual([
			`Markdown in f: at most ${B.pieceMarkers} list or quote markers in one run of lines (got ${B.pieceMarkers + 1} in the run from line 3); a run ends at an empty line before an unindented line; send the field as a Portable Text array instead, which is not converted`,
		]);
	});
	it("adds up the strings of one request", () => {
		const half = "*a\n\n".repeat(Math.floor(B.items / 6));
		expect(markdownBudgetProblems([["a", half], ["b", half]])).toEqual([]);
		expect(markdownBudgetProblems([["a", half], ["b", half], ["c", "*a\n\n".repeat(3)]])).toEqual([expect.stringMatching(/^Markdown in a and 2 more strings: at most \d+ delimiters, line breaks and table cells per request/)]);
		expect(markdownBudgetProblems([["a", "a".repeat(B.characters)], ["b", "a"]])).toEqual([expect.stringMatching(/^Markdown in a and 1 more string: at most \d+ characters/)]);
	});
	it("names the string that uses the most of the total that is over", () => {
		const title = ["data.title", "A title"];
		const body = (text) => ["data.body", text];
		const start = (problems) => problems.map((p) => p.slice(0, p.indexOf(":")));
		expect(start(markdownBudgetProblems([title, body("a".repeat(B.characters))]))).toEqual(["Markdown in data.body and 1 more string"]);
		expect(start(markdownBudgetProblems([title, ["data.note", "*a*"], body("*a\n\n".repeat(B.items))]))).toEqual(["Markdown in data.body and 2 more strings"]);
		// each total names its own: the items are in one string, the scan work in another
		const dense = `${"*".repeat(99)}${"a".repeat(Math.floor(B.work / 100))}`;
		expect(start(markdownBudgetProblems([["data.excerpt", dense], body("a\n\n".repeat(B.items / 2))]))).toEqual(["Markdown in data.body and 1 more string", "Markdown in data.excerpt and 1 more string"]);
	});
});
