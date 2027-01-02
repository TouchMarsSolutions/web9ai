// Markdown write budget, run by the write gate (write-gate.mjs) on the MCP endpoint. core's content_create and
// content_update take a Markdown string for a portableText field of `data` and convert it to Portable Text before any
// hook runs (emdash mcp/server.ts convertWriteData, client/portable-text.ts markdownToPortableText: marked's lexer), so
// the save check only ever sees the result. Like the renderer of a Markdown field (web9-blocks/lib/markdown-density.mjs),
// the lexer takes longer than the text grows for some input, and core bounds the string only by the request body. So
// the gate measures what one request asks core to convert, in one pass, before the route runs, and answers a request
// over the budget itself. Nothing is lost by a refusal: the same field sent as a Portable Text array is not converted,
// and the save check bounds that.
//
// The budget is two totals over every string a request hands to the converter, and three caps.
// - Items: what makes marked start a token or a table cell. Each delimiter ("*", "_", "~", "`", "!", "<", "\", "[",
//   "]", and "://" and "www.", where the text rule stops too), each line break, each character of the run before an
//   "@" (the rule reads such a run one character at a time), and each cell of a table: its lines × its columns, since
//   marked pads every row to the width of the header.
// - Scan work: what the lexer may scan again and again. Per piece of text, its characters × (its delimiters + its
//   lines × (1 + its nesting depth)): each delimiter starts a search that can run to the end of its text (an emphasis
//   or code span closer, a tag, a link; and after each, the text rule looks ahead over the run that follows), marked's
//   list loop does work per line that grows with the item, and a nested list or quote lexes its lines once per level.
//   Plus, for each "@", the square of the run before it; and for each run of whitespace, the square of its length
//   (the link regex reads the whitespace after a link opener more than once).
// - Characters, reference definitions ("]:": marked lists them all before each paragraph) and the list or quote
//   markers that nest on one line and in one piece (each nests a container, and marked recurses per container): the
//   rule and the caps of a Markdown field, lineNesting in web9-blocks/lib/markdown-density.mjs. So are the two rules
//   on whitespace that is not a space, a tab or a line break (spaceRuns there): few in a row, and none in the
//   whitespace after "](". The whitespace rules read the whole string, custom block lines included.
//
// A piece ends at an empty line that is followed by a line beginning with a non-whitespace character of any kind
// (startsPiece in markdown-density.mjs). Only there is it certain that marked lexes what precedes and what follows apart: an empty
// line alone is not enough, because inside a list item an indented code block joins the paragraph before it, blank
// lines included, and the next indented line then joins that. The nesting depth of a piece, for the scan work, is the
// most, over its lines, of the line's markers plus half its columns of indentation (a list level takes at least two).
//
// Not measured: a custom block line as core writes it in Markdown (`<!--ec:block {…} -->` from the start of a line),
// when it is the first line or follows an empty line, and no "<?", "<!x" or "<![" in a measured line above it is
// still open. There marked reads the line as one HTML block, which it never lexes inline, whatever the line holds or
// what follows it; core then parses its JSON, and the save check bounds the block. The same line straight after a
// text line is measured: a setext underline further down can make it heading text. So is one while such an HTML
// block may be open: that block runs on over empty lines to its ">", which may be inside the line, and marked lexes
// what follows it there. Its characters always count towards the characters cap.
// markdown-budget.marked.test.mjs checks the piece rule, this one and the nesting depth on marked's own token tree.
//
// Which strings: every string directly in `data`, whatever the collection, since the gate has no schema and core
// converts each one that sits in a portableText field. search_text is left out: the seed pins it as a text field in
// every collection and content:beforeSave replaces what a caller sends, while a client that sends an entry back whole
// includes it. Strings inside the blocks of a `blocks` field are not measured: core converts those only for a block
// type field of type portableText, and no block type has one (seed.test.mjs; `migrate verify` reports a live one).
// The REST content routes convert nothing (markdown-budget.marked.test.mjs pins the converter's call sites).

import {
	LINE_MARKERS,
	OTHER_SPACE_RUN,
	PIECE_MARKERS,
	htmlBlocks,
	htmlOpen,
	lineNesting,
	openerSpaceProblem,
	otherSpaceProblem,
	pieceMarkersProblem,
	spaceRuns,
	startsPiece,
} from "../../web9-blocks/lib/markdown-density.mjs";

/** A field no collection converts (see above): generated on save, and long. `migrate verify` reports a live one that is. */
export const NOT_CONVERTED = new Set(["search_text"]);

/**
 * The budget of one request: the most characters of Markdown, items, scan work, reference definitions, list or quote
 * markers on one line and in one piece, and whitespace in a row that is not a space, a tab or a line break. As
 * Markdown, no stored entry or revision uses more than 617 items or 394030 of scan work, holds more than 34 markers in
 * a piece or any such whitespace, or is longer than 24967 characters.
 */
export const MARKDOWN_BUDGET = Object.freeze({
	characters: 100000,
	items: 4000,
	work: 1500000,
	definitions: 16,
	lineMarkers: LINE_MARKERS,
	pieceMarkers: PIECE_MARKERS,
	otherSpaceRun: OTHER_SPACE_RUN,
});

const DELIMITER = 1;
const EMAIL = 2;
// KIND[code]: the roles of an ASCII character (a delimiter; a character the text rule's email lookahead runs over)
const KIND = new Uint8Array(128);
for (const c of "*_~`!<\\[]") KIND[c.charCodeAt(0)] |= DELIMITER;
for (const c of "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.!#$%&'*+/=?_`{|}~-") KIND[c.charCodeAt(0)] |= EMAIL;

/** core's opaque fence (emdash client/portable-text.ts OPAQUE_FENCE_PATTERN), tested on one line. */
const CUSTOM_BLOCK_LINE = /^<!--ec:block .+ -->$/;
const CUSTOM_BLOCK_START = "<!--ec:block ";

/**
 * The lines of `text` (line breaks as "\n") as the budget reads them: calls `each(start, end, newPiece, nesting)` for
 * every line that is not empty, with whether it starts a piece and its lineNesting ([markers, columns]), or
 * null for a custom block line that is not measured. Returns the number of line breaks. Exported so that the test can
 * hold these decisions against marked.
 */
export function markdownLines(text, each) {
	let lineBreaks = 0;
	// The line before this one is empty, or this is the first line
	let afterEmpty = true;
	const html = htmlBlocks();
	for (let start = 0; start <= text.length; ) {
		let end = text.indexOf("\n", start);
		if (end === -1) end = text.length;
		else lineBreaks++;
		if (end > start) {
			const customBlock = afterEmpty && !htmlOpen(html) && text.startsWith(CUSTOM_BLOCK_START, start) && CUSTOM_BLOCK_LINE.test(text.slice(start, end));
			each(start, end, startsPiece(text, start, afterEmpty), customBlock ? null : lineNesting(text, start, end, html));
			afterEmpty = false;
		} else afterEmpty = true;
		start = end + 1;
	}
	return lineBreaks;
}

/**
 * What one Markdown string uses of the budget, in linear time: `characters`, `items`, `work`, `definitions`, the most
 * markers that nest on one line with that line (1-based, the first such), the most on the lines of one piece added
 * up with the line that piece begins on, and the whitespace that is not a space, a tab or a line break (the longest
 * run with its line, and the line of the first "](" that such whitespace follows; spaceRuns in markdown-density.mjs).
 * `spaceWork` is the part of `work` that the runs of whitespace add. marked reads "\r\n" and a lone "\r" as line breaks (Lexer.lex), so each
 * counts as one.
 */
export function markdownUsage(markdown) {
	const text = markdown.includes("\r") ? markdown.replace(/\r\n?/g, "\n") : markdown;
	let items = 0;
	let work = 0;
	let definitions = 0;
	let lineMarkers = 0;
	let markerAt = 0;
	let pieceMarkers = 0;
	let pieceAt = 0;
	// The piece being read: where it begins, its markers, delimiters, measured lines and characters, nesting depth, and
	// the most "|" on one line
	let from = 0;
	let markerSum = 0;
	let delimiters = 0;
	let lines = 0;
	let characters = 0;
	let depth = 0;
	let columns = 0;
	const closePiece = () => {
		work += characters * (delimiters + lines * (1 + depth));
		// A table's cells: marked pads each row to the header's width, so every line of the piece may be a full row
		if (columns > 0) items += lines * (columns + 1);
		markerSum = delimiters = lines = characters = depth = columns = 0;
	};
	// (not `items += markdownLines(…)`: that reads items before the callback has added to it)
	const lineBreaks = markdownLines(text, (start, end, newPiece, nesting) => {
		if (newPiece) {
			closePiece();
			from = start;
		}
		if (!nesting) return;
		lines++;
		characters += end - start + 1;
		let pipes = 0;
		// The characters of the email run that ends just before i
		let run = 0;
		for (let i = start; i < end; i++) {
			const code = text.charCodeAt(i);
			const kind = code < 128 ? KIND[code] : 0;
			if (kind & DELIMITER) {
				delimiters++;
				items++;
				if (code === 0x5d && text.charCodeAt(i + 1) === 0x3a) definitions++;
			} else if (code === 0x7c) pipes++;
			else if (code === 0x40) {
				items += run;
				work += run * run;
			} else if ((code === 0x3a && text.charCodeAt(i + 1) === 0x2f && text.charCodeAt(i + 2) === 0x2f) || (code === 0x77 && text.startsWith("ww.", i + 1))) {
				// "://" or "www.": the text rule stops there like at a delimiter, and reads on from it
				delimiters++;
				items++;
			}
			run = kind & EMAIL ? run + 1 : 0;
		}
		if (pipes > columns) columns = pipes;
		const [markers, indent] = nesting;
		if (markers > lineMarkers) [lineMarkers, markerAt] = [markers, start];
		markerSum += markers;
		if (markerSum > pieceMarkers) [pieceMarkers, pieceAt] = [markerSum, from];
		depth = Math.max(depth, markers + (indent >> 1));
	});
	items += lineBreaks;
	closePiece();
	const { spaceSquares, otherSpaceRun, otherSpaceLine, openerSpaceLine } = spaceRuns(text);
	work += spaceSquares;
	// The 1-based line that holds offset `at`
	const lineOf = (at) => {
		let line = 1;
		for (let i = text.indexOf("\n"); i !== -1 && i < at; i = text.indexOf("\n", i + 1)) line++;
		return line;
	};
	return {
		characters: text.length,
		items,
		work,
		spaceWork: spaceSquares,
		definitions,
		lineMarkers,
		markerLine: lineMarkers > 0 ? lineOf(markerAt) : 0,
		pieceMarkers,
		pieceLine: pieceMarkers > 0 ? lineOf(pieceAt) : 0,
		otherSpaceRun,
		otherSpaceLine,
		openerSpaceLine,
	};
}

const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The strings core's converter may be handed from the `data` of a content_create or content_update: [key, string] pairs. */
export function convertedStrings(data) {
	if (!isRecord(data)) return [];
	return Object.entries(data).filter(([key, value]) => typeof value === "string" && !NOT_CONVERTED.has(key));
}

const AS_PORTABLE_TEXT = "send the field as a Portable Text array instead, which is not converted";

/**
 * Problems of the Markdown that one request hands to core's converter. `fields` are its strings as [name, string]
 * pairs (the name is only printed). Empty when the request is within MARKDOWN_BUDGET. A request over the characters
 * cap is answered without being read. A total over its cap names the string that uses the most of it.
 */
export function markdownBudgetProblems(fields) {
	if (!fields.length) return [];
	// "Markdown in <the string with the most>" and how many more strings the total is over
	const where = (most) => {
		const [name] = fields.reduce((a, b) => (most(b) > most(a) ? b : a));
		const others = fields.length - 1;
		return `Markdown in ${name}${others ? ` and ${others} more string${others > 1 ? "s" : ""}` : ""}`;
	};
	const characters = fields.reduce((sum, [, text]) => sum + text.length, 0);
	if (characters > MARKDOWN_BUDGET.characters) {
		return [`${where(([, text]) => text.length)}: at most ${MARKDOWN_BUDGET.characters} characters of Markdown per request (got ${characters}); ${AS_PORTABLE_TEXT}`];
	}
	const total = { items: 0, work: 0, spaceWork: 0, definitions: 0 };
	const usageOf = new Map();
	const problems = [];
	for (const field of fields) {
		const [name, text] = field;
		const usage = markdownUsage(text);
		usageOf.set(field, usage);
		for (const key of Object.keys(total)) total[key] += usage[key];
		if (usage.lineMarkers > MARKDOWN_BUDGET.lineMarkers) {
			problems.push(`Markdown in ${name}: at most ${MARKDOWN_BUDGET.lineMarkers} list or quote markers at the start of a line (got ${usage.lineMarkers} on line ${usage.markerLine})`);
		}
		if (usage.pieceMarkers > MARKDOWN_BUDGET.pieceMarkers) problems.push(`Markdown in ${name}: ${pieceMarkersProblem(usage.pieceMarkers, usage.pieceLine)}`);
		if (usage.otherSpaceRun > MARKDOWN_BUDGET.otherSpaceRun) problems.push(`Markdown in ${name}: ${otherSpaceProblem(usage.otherSpaceRun, usage.otherSpaceLine)}`);
		if (usage.openerSpaceLine) problems.push(`Markdown in ${name}: ${openerSpaceProblem(usage.openerSpaceLine)}`);
	}
	const most = (key) => where((field) => usageOf.get(field)[key]);
	if (total.items > MARKDOWN_BUDGET.items) {
		problems.push(`${most("items")}: at most ${MARKDOWN_BUDGET.items} delimiters, line breaks and table cells per request (got ${total.items})`);
	}
	if (total.work > MARKDOWN_BUDGET.work) {
		// what to change depends on what the work is made of
		const mostly =
			total.spaceWork * 2 > total.work
				? "mostly long stretches of whitespace, which count by the square of their length; shorten them"
				: "a block of text with many delimiters or lines and no empty line before an unindented line; split it, or use fewer";
		problems.push(`${most("work")}: over the scan budget (${total.work}, at most ${MARKDOWN_BUDGET.work}): ${mostly}`);
	}
	if (total.definitions > MARKDOWN_BUDGET.definitions) {
		problems.push(`${most("definitions")}: at most ${MARKDOWN_BUDGET.definitions} "]:" (reference definitions) per request (got ${total.definitions})`);
	}
	return problems.length ? [...problems.slice(0, -1), `${problems.at(-1)}; ${AS_PORTABLE_TEXT}`] : [];
}
