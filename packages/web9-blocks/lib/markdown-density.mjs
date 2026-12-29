// Delimiter density of a Markdown field (spec 2026-10-17 §3.6). The length caps (LIMITS.markdown, LIMITS.inlineMarkdown,
// MAX_MARKDOWN in pt-guard) bound size, not marked's render CPU: marked 16 is super-linear in some delimiters, so a field
// within its length cap could still take seconds on every page view. Found with a fuzz of renderMarkdown (every pattern
// of 1-4 delimiter tokens repeated to 25000 characters, the known cases, and 1-3 tokens over the other ASCII
// punctuation) and measured on one worker:
// - "](" opens a link. When the link does not close, the link regex backtracks through the destination (the run after
//   "](" up to whitespace) and at each "(" in it tries a "(...)" title that scans to the end of the text, so the cost is
//   link openers × "(" in their destinations × length: cubic in dense link openers (20 × 252 took 529 ms at 25000).
//   Counting the "(" of each opener's destination bounds the product.
// - "*", "_", "~", "`" and "!" end a text token, and at each token start the GFM email lookahead scans the run of email
//   characters that follows; they are email characters themselves, so k of them in one run cost k × run. Emphasis and
//   code spans also scan for their closer from each opener.
// - Each "<" starts an HTML tag, comment, declaration or autolink that marked scans for and sanitize-html then parses: with
//   ">" and "?" around them ("<<?" repeated) a field took 0.1 s, though "<" alone is linear.
// - Each "\" escape rebuilds the masked copy of the text that marked keeps for emphasis (Lexer.inlineTokens), and
//   "[``\" repeated is exponential in the link-label regex (a 300-character tagline took over 2 s); it needs a "\" per unit.
// - marked's list loop reads each line of an item with split("\n", 1) on the rest of the field, so lazy continuation
//   lines cost line breaks × the length after them (one item and 12000 lines took 1.1 s). Hence a budget of line breaks
//   × field characters rather than a line cap: a short field may hold many lines, a long one fewer.
// - A bare link (GFM: "http://", "https://", "ftp://" or "www." and a domain character) runs to the next whitespace or
//   "<", and marked's url tokenizer then drops what may not end it one piece per pass (_backpedal): a trailing "?", "!",
//   ".", ",", ":", ";", "*", "_", "'", '"', "~" or ")", or an entity "&name;" at the end, each pass rescanning the run (a
//   link and 24000 ")" took 0.3 s, 8000 "&a;" 0.6 s). A table cell ends the run at its "|", emphasis and strikethrough
//   at their closing "*", "_" or "~" (marked lexes their inner text on its own), and an unmatched "(" cuts the first pass
//   short, so the steps before each of those count too. Each link start left after a cut rescans the rest of the run,
//   so link starts per run are capped as well ("www.a(" repeated took 0.2 s).
// - List and quote markers nest one container each, and marked recurses per container: about 1900 markers on one line
//   overflow the stack and the render throws (fewer on a smaller stack), so the markers of one line are capped
//   (LINE_MARKERS). A line has more than one place where markers nest: marked's block HTML rule ends a processing
//   instruction ("<?" to "?>"), a declaration ("<!" and a letter, to ">") and a CDATA section ("<![CDATA[" to "]]>")
//   there and not at the line end, and lexes the rest of the line as a new block, so markers after that ">" nest like
//   markers at the line's start; and marked takes a task checkbox off a list item before it lexes what follows as the
//   item's blocks ("- [ ] > > …"). lineNesting reads the markers in all three places.
//   Containers nest over lines as well: by indentation, and because marked continues a list item or a quote with the
//   lines that follow it more readily than CommonMark does, so that the containers of a line can end up inside those
//   of the lines before it, and marked lexes such lines again per level. It never nests deeper than the markers of
//   the lines of one piece added up, where a piece ends at an empty line that is followed by a line beginning with a
//   non-whitespace character, of any kind (startsPiece; the test holds this against marked's token tree). So that sum is capped
//   too (PIECE_MARKERS).
// - Whitespace in a row. marked's link regex reads the whitespace after "](" more than once when the link does not
//   close, and whitespace that is not a space, a tab or a line break (a no-break space, say) counts as destination
//   too. A run is whitespace of any kind, line breaks included. So: a cap on any whitespace in a row (SPACE_RUN), a
//   small cap on the other kind in a row (OTHER_SPACE_RUN), and none of the other kind in the whitespace that follows
//   "](". The caps are on every run, not only on those after a link opener: counting more only refuses more.
// Each cap is twice the most any stored entry or revision holds. Alone, most classes stay fast well above their caps,
// but a field that combines all of them with lazy lines and escaped text already takes most of the budget at these. The
// two bare-link caps are 16 (stored at most 2), where a field stays within a few ms of its linear cost. The cap on the
// markers of a piece is 128 (stored at most 12): a field at it costs no more than the heaviest the other caps accept.
// Whitespace in a row is capped at 64 (stored at most 26); the other kind at 4 (no stored entry holds any).
// ">", "#", "-", "+", "|", "![" and the rest are linear once these are capped, so they are not counted (")", ".", ":" and
// the other link-tail characters are counted only at the end of a bare link). Fuzz, corpus maxima and timings are in the
// spec.

/** The most of each class one Markdown field may hold: "](" counts link openers. */
export const FIELD_CAPS = { "*": 40, _: 30, "~": 20, "`": 80, "!": 10, "<": 46, "\\": 10, "](": 20 };
/** The most of each class all the Markdown fields of one value may hold together. */
export const VALUE_CAPS = { "*": 224, _: 110, "~": 40, "`": 236, "!": 90, "<": 54, "\\": 10, "](": 34 };
/** The most line breaks × field characters: [per field, summed over the fields of a value]. */
export const LINE_BUDGET = [3370624, 6271258];
/** The most "(" in link destinations: [per field, per value]. */
export const DEST_PARENS = [40, 200];
/** The most list or quote markers that nest a container on one line (lineNesting). */
export const LINE_MARKERS = 8;
/** The most such markers on the lines of one piece (startsPiece), added up. */
export const PIECE_MARKERS = 128;
/** The most whitespace characters in a row, of any kind, line breaks included. */
export const SPACE_RUN = 64;
/** The most whitespace characters in a row that are not a space, a tab or a line break (a no-break space, say). */
export const OTHER_SPACE_RUN = 4;
/** The most _backpedal steps (trailing punctuation or entities) at the end of one bare link. */
export const LINK_TAIL = 16;
/** The most bare link starts in one run without whitespace or "<". */
export const LINK_STARTS = 16;

// The destination run of marked's link regex ([^ \t\n\x00-\x1f]*) ends at a space or a control character
const endsRun = (code) => code <= 0x20;
const SPACE = /\s/;
const THEMATIC_BREAK = /^[ \t]*([-*])(?:[ \t]*\1){2,}[ \t]*$/;
// marked's GFM url rule: the protocol in any case, "www." in lower case, then a domain character
const LINK_START = /(?:[hH][tT][tT][pP][sS]?|[fF][tT][pP]):\/\/(?=[a-zA-Z0-9-])|www\.(?=[a-zA-Z0-9-])/g;
// The run the url rule takes ([^\s<]*) and what _backpedal drops one per pass from its end
const LINK_RUN = /[^\s<]+/g;
const LINK_TAIL_CHARS = new Set("?!.,:;*_'\"~)");
const ALNUM = /[a-zA-Z0-9]/;

// Whitespace is what \s matches, in these and in marked's own regexes: the same engine decides for both
const SPACE_RUNS = /\s{2,}/g;
const OTHER_SPACE_RUNS = /[^\S \t\n]+/g;
const OPENER_OTHER_SPACE = /\]\(\s*[^\S \t\n]/g;

// The 1-based line that holds offset `at`
const lineAt = (text, at) => {
	let line = 1;
	for (let i = text.indexOf("\n"); i !== -1 && i < at; i = text.indexOf("\n", i + 1)) line++;
	return line;
};

/**
 * The whitespace of `text` (line breaks as "\n"), in linear time: the longest run of two or more whitespace characters
 * of any kind (`spaceRun`, 0 for none) with the line it begins on; the squares of the lengths of all such runs added
 * up (`spaceSquares`: what the runs can cost after link openers); the longest run of whitespace that is not a space, a
 * tab or a line break (`otherSpaceRun`) with its line; and the line of the first "](" whose whitespace holds such a
 * character (`openerSpaceLine`, 0 for none).
 */
export function spaceRuns(text) {
	let spaceRun = 0;
	let spaceAt = 0;
	let spaceSquares = 0;
	for (const run of text.matchAll(SPACE_RUNS)) {
		const n = run[0].length;
		spaceSquares += n * n;
		if (n > spaceRun) [spaceRun, spaceAt] = [n, run.index];
	}
	let otherSpaceRun = 0;
	let otherAt = 0;
	for (const run of text.matchAll(OTHER_SPACE_RUNS)) if (run[0].length > otherSpaceRun) [otherSpaceRun, otherAt] = [run[0].length, run.index];
	OPENER_OTHER_SPACE.lastIndex = 0;
	const opener = otherSpaceRun > 0 ? OPENER_OTHER_SPACE.exec(text) : null;
	return {
		spaceRun,
		spaceLine: spaceRun > 0 ? lineAt(text, spaceAt) : 0,
		spaceSquares,
		otherSpaceRun,
		otherSpaceLine: otherSpaceRun > 0 ? lineAt(text, otherAt) : 0,
		openerSpaceLine: opener ? lineAt(text, opener.index) : 0,
	};
}

/** What to say of `run` whitespace characters in a row, over SPACE_RUN, from line `line`. */
export const spaceRunProblem = (run, line) => `at most ${SPACE_RUN} whitespace characters in a row, line breaks included (got ${run} from line ${line})`;
/** What to say of `run` whitespace characters of the other kind in a row, over OTHER_SPACE_RUN, on line `line`. */
export const otherSpaceProblem = (run, line) =>
	`at most ${OTHER_SPACE_RUN} whitespace characters in a row that are not spaces, tabs or line breaks, such as no-break spaces (got ${run} on line ${line})`;
/** What to say of a "](" on line `line` that is followed by whitespace of the other kind. */
export const openerSpaceProblem = (line) => `only spaces, tabs and line breaks may follow "](" (line ${line} has other whitespace there, such as a no-break space)`;

/**
 * Counts of each capped class, the line breaks, the "(" in link destinations (after each "](", skip whitespace, then the
 * run that marked's link regex takes as the destination), the most markers that nest on one line and in one piece, and
 * the whitespace runs (spaceRuns), in linear time: destination runs are walked once from the end, and each line's
 * markers are read once.
 */
export function markdownDensity(src) {
	// marked reads "\r\n" and a lone "\r" as line breaks (Lexer.lex)
	const text = src.replace(/\r\n?/g, "\n");
	const counts = Object.fromEntries(Object.keys(FIELD_CAPS).map((c) => [c, 0]));
	let lineBreaks = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (c === "]") {
			if (text[i + 1] === "(") counts["]("]++;
		} else if (c === "\n") lineBreaks++;
		else if (Object.hasOwn(counts, c)) counts[c]++;
	}
	// parensFrom[i]: the "(" from i to the end of the run that holds i (0 at a run end)
	const parensFrom = new Uint32Array(text.length + 1);
	for (let i = text.length - 1; i >= 0; i--) parensFrom[i] = endsRun(text.charCodeAt(i)) ? 0 : parensFrom[i + 1] + (text[i] === "(" ? 1 : 0);
	let destParens = 0;
	for (let i = text.indexOf("]("); i !== -1; i = text.indexOf("](", i + 1)) {
		let j = i + 2;
		while (j < text.length && SPACE.test(text[j])) j++;
		destParens += parensFrom[j];
	}
	return { counts, lineBreaks, destParens, ...lineMarkers(text), ...links(text), ...spaceRuns(text) };
}

/**
 * The most _backpedal steps at the end of a bare link, and the most link starts in one run, in linear time. A link's
 * steps are those before the run end, before each "|" in the run (a table cell ends there), before each "*", "_" and "~"
 * (emphasis and strikethrough lex their inner text on its own, so a link inside ends at the closer) and before each "("
 * (an unmatched one cuts the first pass there: one more step); a "(" that does close, or a "|", "*", "_" or "~" that
 * closes nothing, only makes the count higher than marked's.
 */
function links(text) {
	// steps[e]: the trailing punctuation characters and "&name;" entities that end at e, one step each
	const steps = new Uint32Array(text.length + 1);
	for (let e = 1; e <= text.length; e++) {
		const c = text[e - 1];
		let n = LINK_TAIL_CHARS.has(c) ? steps[e - 1] + 1 : 0;
		if (c === ";") {
			let a = e - 2;
			while (a >= 0 && ALNUM.test(text[a])) a--;
			if (a >= 0 && a < e - 2 && text[a] === "&") n = Math.max(n, steps[a] + 1);
		}
		steps[e] = n;
	}
	let linkTail = 0;
	let linkStarts = 0;
	LINK_RUN.lastIndex = 0;
	for (let run; (run = LINK_RUN.exec(text)); ) {
		const starts = [];
		LINK_START.lastIndex = 0;
		for (let m; (m = LINK_START.exec(run[0])); ) starts.push(run.index + m.index);
		if (!starts.length) continue;
		linkStarts = Math.max(linkStarts, starts.length);
		// walk the run from its end: `most` is the largest count over the ends at or after i
		let most = steps[run.index + run[0].length];
		for (let i = run.index + run[0].length - 1, j = starts.length - 1; j >= 0; i--) {
			if (text[i] === "|" || text[i] === "*" || text[i] === "_" || text[i] === "~") most = Math.max(most, steps[i]);
			else if (text[i] === "(") most = Math.max(most, steps[i] + 1);
			if (i === starts[j]) {
				linkTail = Math.max(linkTail, most);
				j--;
			}
		}
	}
	return { linkTail, linkStarts };
}

const BLANK = (code) => code === 0x20 || code === 0x09;
// " ", "x" and "X": what a task checkbox holds
const CHECKBOX = new Set([0x20, 0x78, 0x58]);

const LETTER = (code) => (code | 0x20) >= 0x61 && (code | 0x20) <= 0x7a;

/**
 * Which of the HTML blocks that marked ends in the middle of a line may be open (see the top of this file):
 * `instruction` is the offset of the earliest "<?" that no "?>" has followed yet, or -1; `declaration` is set from a
 * "<!" and a letter to the next ">"; `cdata` from a "<![" to the next "]]>". lineNesting keeps it, line after line of
 * one text. Any of the three may be text and no block at all: this only says where a block could end.
 */
export const htmlBlocks = () => ({ instruction: -1, declaration: false, cdata: false });
/** Whether one of those blocks may be open. */
export const htmlOpen = (html) => html.instruction !== -1 || html.declaration || html.cdata;

/**
 * The list or quote markers that nest a container on the line [start, end) of `text`, and the columns of whitespace
 * before and between them (a tab counts four): [markers, columns]. A marker is ">", or "-", "*", "+" or 1-9 digits and
 * "." or ")" before a space, tab or line end. They are read at the start of the line, after optional indentation, a
 * task checkbox after a list marker read over, and again after each ">" that ends an HTML block of `html`, where the
 * rest of the line starts a new block. "- - -" or "* * * *" alone on a line is a thematic break, which nests
 * nothing. Updates `html` with what the line opens and ends.
 */
export function lineNesting(text, start, end, html = htmlBlocks()) {
	let markers = 0;
	let columns = 0;
	let i = start;
	// At a block start: indentation, a marker, and again
	const readMarkers = () => {
		for (let afterListMarker = false; ; ) {
			for (; i < end && BLANK(text.charCodeAt(i)); i++) columns += text.charCodeAt(i) === 0x09 ? 4 : 1;
			if (i >= end) return;
			const c = text.charCodeAt(i);
			// A task checkbox: marked takes "[ ] " or "[x] " off a list item before it lexes the item's blocks
			if (afterListMarker && c === 0x5b && text.charCodeAt(i + 2) === 0x5d && i + 3 < end && BLANK(text.charCodeAt(i + 3)) && CHECKBOX.has(text.charCodeAt(i + 1))) {
				i += 3;
				afterListMarker = false;
				continue;
			}
			let next = -1;
			if (c === 0x3e) {
				next = i + 1;
				// This ">" is also the one that ends an open declaration
				html.declaration = false;
			} else if ((c === 0x2d || c === 0x2a || c === 0x2b) && (i + 1 >= end || BLANK(text.charCodeAt(i + 1)))) next = i + 1;
			else {
				let d = i;
				while (d < end && d - i < 9 && text.charCodeAt(d) >= 0x30 && text.charCodeAt(d) <= 0x39) d++;
				const after = text.charCodeAt(d);
				if (d > i && d < end && (after === 0x2e || after === 0x29) && (d + 1 >= end || BLANK(text.charCodeAt(d + 1)))) next = d + 1;
			}
			if (next === -1) return;
			markers++;
			afterListMarker = c !== 0x3e;
			i = next;
		}
	};
	readMarkers();
	// The rest of the line: what opens an HTML block that can end in the middle of a line, and each ">" that ends one
	while (i < end) {
		const c = text.charCodeAt(i++);
		if (c === 0x3c) {
			const next = text.charCodeAt(i);
			if (next === 0x3f) {
				if (html.instruction === -1) html.instruction = i - 1;
			} else if (next === 0x21) {
				if (text.charCodeAt(i + 1) === 0x5b) html.cdata = true;
				else if (LETTER(text.charCodeAt(i + 1))) html.declaration = true;
			}
		} else if (c === 0x3e) {
			const at = i - 1;
			let ends = html.declaration;
			html.declaration = false;
			// "?>", its "?" not the one of the "<?" that opened: "<?>" ends an earlier instruction and opens its own
			if (html.instruction !== -1 && html.instruction + 2 < at && text.charCodeAt(at - 1) === 0x3f) {
				ends = true;
				html.instruction = text.charCodeAt(at - 2) === 0x3c ? at - 2 : -1;
			}
			if (html.cdata && text.charCodeAt(at - 1) === 0x5d && text.charCodeAt(at - 2) === 0x5d) [ends, html.cdata] = [true, false];
			if (ends) readMarkers();
		}
	}
	if (markers > 2 && THEMATIC_BREAK.test(text.slice(start, end))) markers = 0;
	return [markers, columns];
}

/**
 * Whether the line at `start`, which is not empty, begins a piece: it follows an empty line (or is the first line) and
 * begins with a non-whitespace character. Only there is it certain that marked lexes what precedes and what follows
 * apart: after an empty line an indented line can still belong to the list item above. Whitespace is what
 * String.prototype.trim removes, a no-break space or a form feed as much as a space: marked's list loop takes a line
 * of only such characters for a blank line and goes on with the item after it.
 */
export const startsPiece = (text, start, afterEmpty) => afterEmpty && !SPACE.test(text[start]);

/** What to say of a piece that holds `markers` list or quote markers, over PIECE_MARKERS, and begins on line `line`. */
export const pieceMarkersProblem = (markers, line) =>
	`at most ${PIECE_MARKERS} list or quote markers in one run of lines (got ${markers} in the run from line ${line}); a run ends at an empty line before an unindented line`;

/**
 * The most markers that nest a container on one line (lineNesting) with that line (1-based, the first such), and the
 * most on the lines of one piece added up, with the line that piece begins on.
 */
function lineMarkers(text) {
	let max = 0;
	let markerLine = 0;
	let pieceMarkers = 0;
	let pieceLine = 0;
	// The piece being read: its markers so far and its first line
	let sum = 0;
	let from = 1;
	let afterEmpty = true;
	const html = htmlBlocks();
	for (let start = 0, line = 1; start <= text.length; line++) {
		let end = text.indexOf("\n", start);
		if (end === -1) end = text.length;
		if (end > start) {
			if (startsPiece(text, start, afterEmpty)) [sum, from] = [0, line];
			const [n] = lineNesting(text, start, end, html);
			if (n > max) [max, markerLine] = [n, line];
			sum += n;
			if (sum > pieceMarkers) [pieceMarkers, pieceLine] = [sum, from];
			afterEmpty = false;
		} else afterEmpty = true;
		start = end + 1;
	}
	return { lineMarkers: max, markerLine, pieceMarkers, pieceLine };
}
