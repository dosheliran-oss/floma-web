// Floma - Markdown and LaTeX math in assistant replies (Step 82): a line-for-line port of pc_companion/rich_text.py,
// pinned by the shared "rich_text" cases (persona-tests/check_web_rich.js). The web app draws replies with marked +
// DOMPurify + KaTeX (web_client/vendor); this module gives it the "clean text / OneNote" copy (plain) and the same
// blocks, Unicode math and directions as the PC and Android.
(function () {
  "use strict";

  const LRI = "⁦";
  const PDI = "⁩";
  const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const DIGITS = "0123456789";
  const SPACED = "=<>∈∉∋⊂⊆⊊⊃⊇⊈∪∩∖×÷±∓≤≥≠≈≡∼≃≅∝≪≫→⇒←⇐↔⇔↦⟶⟹∧∨⊕⊗∘⊢⊨∣≜";
  const FONT_COMMANDS = ["mathrm", "mathbf", "mathit", "mathsf", "mathtt", "mathcal", "mathfrak", "mathscr", "boldsymbol",
    "bm", "operatorname", "textbf", "textit", "emph"];
  const TEXT_COMMANDS = ["text", "textrm", "mbox", "textnormal", "textsf", "texttt"];
  const SIZING = ["left", "right", "middle", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "biggl", "biggr",
    "Biggl", "Biggr", "displaystyle", "textstyle", "scriptstyle", "limits", "nolimits", "nonumber", "notag"];
  const MATRIX = { pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"], vmatrix: ["|", "|"],
    Vmatrix: ["‖", "‖"], matrix: ["", ""], smallmatrix: ["", ""], array: ["", ""] };

  const config = () => window.FLOMA_PLATFORM.rich_text;

  function text(key, language) {
    const texts = config().texts;
    return (texts[language] || texts.HEBREW)[key] || texts.HEBREW[key];
  }

  const isLetter = (c) => c !== "" && c !== undefined && LETTERS.includes(c);
  const isDigit = (c) => c !== "" && c !== undefined && DIGITS.includes(c);
  const isWord = (c) => c !== "" && c !== undefined && (LETTERS.includes(c) || DIGITS.includes(c) || (c >= "א" && c <= "ת"));
  const isHebrew = (c) => c >= "֐" && c <= "׿";
  const chars = (s) => Array.from(s); // code points, as Python iterates
  const at = (s, i) => (i < s.length ? s[i] : "");

  // --- LaTeX math -> Unicode -------------------------------------------------------------------------------------

  function group(s, i) {
    let depth = 0;
    let j = i;
    while (j < s.length) {
      const c = s[j];
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === "{") depth += 1;
      else if (c === "}") {
        depth -= 1;
        if (depth === 0) return [s.slice(i + 1, j), j + 1];
      }
      j += 1;
    }
    return [s.slice(i + 1), s.length];
  }

  function argument(s, i) {
    while (i < s.length && s[i] === " ") i += 1;
    if (i >= s.length) return ["", i];
    if (s[i] === "{") return group(s, i);
    if (s[i] === "\\") {
      let j = i + 1;
      if (j < s.length && isLetter(s[j])) {
        while (j < s.length && isLetter(s[j])) j += 1;
      } else {
        j += 1;
      }
      return [s.slice(i, j), j];
    }
    return [s[i], i + 1];
  }

  function simple(x) {
    const list = chars(x);
    return list.length === 1 || (list.length > 0 && list.every((c) => isWord(c) || ".′".includes(c)));
  }

  function script(body, kind) {
    body = body.split(" ").join("");
    const table = config()[kind === "^" ? "superscripts" : "subscripts"];
    const list = chars(body);
    if (body && list.every((c) => Object.prototype.hasOwnProperty.call(table, c))) return list.map((c) => table[c]).join("");
    return kind + (list.length === 1 ? body : `(${body})`);
  }

  function splitTop(s, sep) {
    const parts = [];
    let depth = 0;
    let start = 0;
    let j = 0;
    while (j < s.length) {
      if (s.startsWith("\\begin{", j)) depth += 1;
      else if (s.startsWith("\\end{", j)) depth -= 1;
      if (depth === 0 && s.startsWith(sep, j)) {
        parts.push(s.slice(start, j));
        j += sep.length;
        start = j;
        continue;
      }
      const c = s[j];
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      j += 1;
    }
    parts.push(s.slice(start));
    return parts;
  }

  function environment(s, i) {
    let name;
    [name, i] = argument(s, i);
    if (name === "array") [, i] = argument(s, i);
    const opener = "\\begin{" + name + "}";
    const closer = "\\end{" + name + "}";
    let depth = 1;
    let j = i;
    while (j < s.length) {
      if (s.startsWith(opener, j)) {
        depth += 1;
        j += opener.length;
        continue;
      }
      if (s.startsWith(closer, j)) {
        depth -= 1;
        if (depth === 0) break;
        j += closer.length;
        continue;
      }
      j += 1;
    }
    const body = s.slice(i, j);
    const end = Math.min(s.length, j + closer.length);
    const rows = splitTop(body, "\\\\").filter((r) => r.trim());
    const cells = rows.map((r) => splitTop(r, "&").map((c) => convert(c).trim()));
    if (Object.prototype.hasOwnProperty.call(MATRIX, name)) {
      const [left, right] = MATRIX[name];
      return [left + cells.map((row) => row.join(" ")).join("; ") + right, end];
    }
    if (["cases", "dcases", "rcases"].includes(name)) {
      return ["{ " + cells.map((row) => row.filter((c) => c).join(", ")).join("; ") + " }", end];
    }
    return [cells.map((row) => row.filter((c) => c).join(" ")).join("\n"), end];
  }

  function command(name, s, i) {
    const cfg = config();
    let body;
    if (name === "begin") return environment(s, i);
    if (name === "end") {
      [, i] = argument(s, i);
      return ["", i];
    }
    if (SIZING.includes(name)) {
      while (i < s.length && s[i] === " ") i += 1;
      if (i < s.length && s[i] === ".") i += 1;
      return ["", i];
    }
    if (["frac", "dfrac", "tfrac", "cfrac"].includes(name)) {
      let a;
      let b;
      [a, i] = argument(s, i);
      [b, i] = argument(s, i);
      a = toUnicode(a);
      b = toUnicode(b);
      return [(simple(a) ? a : `(${a})`) + "/" + (simple(b) ? b : `(${b})`), i];
    }
    if (["binom", "dbinom", "tbinom"].includes(name)) {
      let a;
      let b;
      [a, i] = argument(s, i);
      [b, i] = argument(s, i);
      return [`C(${toUnicode(a)}, ${toUnicode(b)})`, i];
    }
    if (name === "sqrt") {
      let index = "";
      if (i < s.length && s[i] === "[") {
        const close = s.indexOf("]", i);
        if (close !== -1) {
          index = s.slice(i + 1, close).trim();
          i = close + 1;
        }
      }
      [body, i] = argument(s, i);
      const x = toUnicode(body);
      let root = { "": "√", 2: "√", 3: "∛", 4: "∜" }[index];
      if (root === undefined) root = script(toUnicode(index), "^") + "√";
      return [root + (simple(x) ? x : `(${x})`), i];
    }
    if (name === "mathbb") {
      [body, i] = argument(s, i);
      return [chars(convert(body)).map((c) => (Object.prototype.hasOwnProperty.call(cfg.blackboard, c) ? cfg.blackboard[c] : c)).join(""), i];
    }
    if (TEXT_COMMANDS.includes(name)) {
      [body, i] = argument(s, i);
      return [body, i];
    }
    if (FONT_COMMANDS.includes(name)) {
      [body, i] = argument(s, i);
      return [convert(body), i];
    }
    if (Object.prototype.hasOwnProperty.call(cfg.accents, name)) {
      [body, i] = argument(s, i);
      const mark = cfg.accents[name];
      return [chars(toUnicode(body)).map((c) => (c !== " " ? c + mark : c)).join(""), i];
    }
    if (name === "pmod") {
      [body, i] = argument(s, i);
      return [` (mod ${toUnicode(body)})`, i];
    }
    if (Object.prototype.hasOwnProperty.call(cfg.symbols, name)) {
      const out = cfg.symbols[name];
      return [out !== "" && SPACED.includes(out) && out.length === 1 ? ` ${out} ` : out, i];
    }
    if (cfg.functions.includes(name)) {
      if (name === "mod" || name === "bmod") return [` ${name} `, i];
      const follows = at(s, i);
      return [name + (follows !== "" && !"(^_{[|.,;:)]}".includes(follows) ? " " : ""), i];
    }
    return [name, i];
  }

  function convert(s) {
    const out = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === "\\") {
        let j = i + 1;
        let name;
        if (j < s.length && isLetter(s[j])) {
          while (j < s.length && isLetter(s[j])) j += 1;
          name = s.slice(i + 1, j);
          const spaced = j < s.length && s[j] === " ";
          while (j < s.length && s[j] === " ") j += 1;
          if (spaced && j < s.length && "+-*/±·".includes(s[j])) j -= 1;
        } else {
          name = j < s.length ? s[j] : "";
          j += 1;
        }
        let piece;
        [piece, i] = command(name, s, j);
        out.push(piece);
      } else if (c === "^" || c === "_") {
        let body;
        [body, i] = argument(s, i + 1);
        out.push(script(toUnicode(body), c));
      } else if (c === "{") {
        let body;
        [body, i] = group(s, i);
        out.push(convert(body));
      } else if (c === "}") {
        i += 1;
      } else if ("~&\n\t".includes(c)) {
        out.push(" ");
        i += 1;
      } else if (SPACED.includes(c)) {
        out.push(` ${c} `);
        i += 1;
      } else {
        out.push(c);
        i += 1;
      }
    }
    return out.join("");
  }

  function toUnicode(tex) {
    return convert(tex || "").split("\n").map((line) => line.replace(/ {2,}/g, " ").trim()).filter((line) => line).join("\n");
  }

  // --- Markdown --------------------------------------------------------------------------------------------------

  const span = (kind, value, bold = false, italic = false) => ({ t: kind, v: value, b: bold, i: italic });

  function closingDollar(s, start) {
    let j = start;
    while (j < s.length) {
      if (s[j] === "\\") {
        j += 2;
        continue;
      }
      if (s[j] === "$") return j;
      j += 1;
    }
    return -1;
  }

  function inline(s) {
    const spans = [];
    let buf = [];
    let bold = false;
    let italic = false;
    const n = s.length;
    let i = 0;
    const flush = () => {
      if (buf.length) {
        spans.push(span("text", buf.join(""), bold, italic));
        buf = [];
      }
    };
    while (i < n) {
      const c = s[i];
      const nxt = at(s, i + 1);
      if (c === "\\" && (nxt === "(" || nxt === "[")) {
        const closer = nxt === "(" ? "\\)" : "\\]";
        const end = s.indexOf(closer, i + 2);
        if (end !== -1 && s.slice(i + 2, end).trim()) {
          flush();
          const tex = s.slice(i + 2, end).trim();
          spans.push({ t: "math", v: toUnicode(tex), tex, b: false, i: false });
          i = end + 2;
          continue;
        }
      }
      if (c === "\\" && nxt !== "" && "*_`$[]()#\\|~>-+.!{}".includes(nxt)) {
        buf.push(nxt);
        i += 2;
        continue;
      }
      if (c === "`") {
        let run = 1;
        while (i + run < n && s[i + run] === "`") run += 1;
        const end = s.indexOf("`".repeat(run), i + run);
        if (end !== -1) {
          flush();
          const body = s.slice(i + run, end);
          spans.push({ t: "code", v: run > 1 ? body.trim() : body, b: false, i: false });
          i = end + run;
          continue;
        }
        buf.push("`".repeat(run));
        i += run;
        continue;
      }
      if (c === "$") {
        const double = nxt === "$";
        const width = double ? 2 : 1;
        const end = double ? s.indexOf("$$", i + 2) : closingDollar(s, i + 1);
        if (end !== -1) {
          const body = s.slice(i + width, end);
          const after = at(s, end + width);
          if (body.trim() !== "" && (double || (body[0] !== " " && body[body.length - 1] !== " " && !isDigit(after)))) {
            flush();
            const tex = body.trim();
            spans.push({ t: "math", v: toUnicode(tex), tex, b: false, i: false });
            i = end + width;
            continue;
          }
        }
        buf.push(c);
        i += 1;
        continue;
      }
      if (c === "*" || c === "_") {
        let run = 1;
        while (i + run < n && s[i + run] === c && run < 3) run += 1;
        const prev = i > 0 ? s[i - 1] : "";
        const after = at(s, i + run);
        const canOpen = !["", " ", "\n"].includes(after) && !(c === "_" && isWord(prev))
          && !(c === "*" && isDigit(prev) && isDigit(after));
        const canClose = !["", " ", "\n"].includes(prev) && !(c === "_" && isWord(after));
        let handled = false;
        if (run >= 2) {
          if (bold && canClose) {
            flush();
            bold = false;
            handled = true;
          } else if (!bold && canOpen && s.indexOf(c + c, i + run) !== -1) {
            flush();
            bold = true;
            handled = true;
          }
        }
        if (run === 1 || (run === 3 && handled)) {
          if (italic && canClose) {
            flush();
            italic = false;
            handled = true;
          } else if (!italic && canOpen && s.indexOf(c, i + run) !== -1) {
            flush();
            italic = true;
            handled = true;
          }
        }
        if (!handled) buf.push(c.repeat(run));
        i += run;
        continue;
      }
      if (c === "[") {
        const link = /\[([^\]\n]+)\]\(([^)\s]+)\)/y;
        link.lastIndex = i;
        const m = link.exec(s);
        if (m) {
          flush();
          spans.push({ t: "link", v: m[1], url: m[2], b: bold, i: italic });
          i = link.lastIndex;
          continue;
        }
      }
      buf.push(c);
      i += 1;
    }
    flush();
    const merged = [];
    for (const sp of spans) {
      const last = merged.length ? merged[merged.length - 1] : null;
      if (last && sp.t === "text" && last.t === "text" && last.b === sp.b && last.i === sp.i) {
        merged[merged.length - 1] = span("text", last.v + sp.v, sp.b, sp.i);
      } else {
        merged.push(sp);
      }
    }
    return merged;
  }

  const FENCE = /^\s*(```+|~~~+)\s*([A-Za-z0-9_+#.-]*)\s*$/;
  const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  const RULE = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
  const ITEM = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
  const SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

  function cells(line) {
    let body = line.trim();
    if (body.startsWith("|")) body = body.slice(1);
    if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
    const out = [];
    let cur = [];
    let j = 0;
    while (j < body.length) {
      if (body[j] === "\\" && j + 1 < body.length && body[j + 1] === "|") {
        cur.push("|");
        j += 2;
        continue;
      }
      if (body[j] === "|") {
        out.push(cur.join("").trim());
        cur = [];
      } else {
        cur.push(body[j]);
      }
      j += 1;
    }
    out.push(cur.join("").trim());
    return out;
  }

  function parse(textIn) {
    const lines = (textIn || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const blocks = [];
    const para = [];
    const flush = () => {
      if (para.length) {
        blocks.push({ type: "paragraph", spans: inline(para.join("\n")) });
        para.length = 0;
      }
    };
    let i = 0;
    const n = lines.length;
    while (i < n) {
      const line = lines[i];
      const stripped = line.trim();
      const fence = FENCE.exec(line);
      if (fence) {
        flush();
        const mark = fence[1].slice(0, 3);
        const lang = fence[2];
        const body = [];
        i += 1;
        while (i < n && !lines[i].trim().startsWith(mark)) {
          body.push(lines[i]);
          i += 1;
        }
        blocks.push({ type: "code", lang, text: body.join("\n") });
        i += 1;
        continue;
      }
      if (stripped.startsWith("$$") || stripped.startsWith("\\[")) {
        flush();
        const closer = stripped.startsWith("$$") ? "$$" : "\\]";
        const rest = stripped.slice(2);
        let trailing = "";
        let tex;
        if (rest.includes(closer)) {
          const cut = rest.indexOf(closer);
          tex = rest.slice(0, cut);
          trailing = rest.slice(cut + 2).trim();
          i += 1;
        } else {
          const body = [rest];
          i += 1;
          while (i < n && !lines[i].includes(closer)) {
            body.push(lines[i]);
            i += 1;
          }
          if (i < n) {
            const cut = lines[i].indexOf(closer);
            body.push(lines[i].slice(0, cut));
            trailing = lines[i].slice(cut + 2).trim();
            i += 1;
          }
          tex = body.join("\n");
        }
        blocks.push({ type: "math", tex: tex.trim(), text: toUnicode(tex) });
        if (trailing) para.push(trailing);
        continue;
      }
      if (stripped === "") {
        flush();
        i += 1;
        continue;
      }
      const heading = HEADING.exec(line);
      if (heading) {
        flush();
        blocks.push({ type: "heading", level: heading[1].length, spans: inline(heading[2]) });
        i += 1;
        continue;
      }
      if (RULE.test(line)) {
        flush();
        blocks.push({ type: "rule" });
        i += 1;
        continue;
      }
      if (stripped.startsWith("|") && stripped.split("|").length - 1 >= 2) {
        flush();
        let rows = [];
        while (i < n && lines[i].trim().startsWith("|")) {
          rows.push(lines[i]);
          i += 1;
        }
        let header = null;
        if (rows.length >= 2 && SEPARATOR.test(rows[1])) {
          header = cells(rows[0]).map(inline);
          rows = rows.slice(2);
        }
        const body = rows.filter((r) => !SEPARATOR.test(r)).map((r) => cells(r).map(inline));
        blocks.push({ type: "table", header, rows: body });
        continue;
      }
      if (stripped.startsWith(">")) {
        flush();
        const quoted = [];
        while (i < n && lines[i].trim().startsWith(">")) {
          quoted.push(lines[i].replace(/^\s*>\s?/, ""));
          i += 1;
        }
        blocks.push({ type: "quote", spans: inline(quoted.join("\n")) });
        continue;
      }
      const item = ITEM.exec(line);
      if (item) {
        flush();
        const ordered = isDigit(item[2][0]);
        const start = ordered ? parseInt(item[2].slice(0, -1), 10) : 1;
        const items = [];
        while (i < n) {
          const m = ITEM.exec(lines[i]);
          if (m) {
            items.push({ depth: Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2)), text: m[3] });
            i += 1;
          } else if (items.length && lines[i].startsWith("  ") && lines[i].trim() && !FENCE.test(lines[i])) {
            items[items.length - 1].text += " " + lines[i].trim();
            i += 1;
          } else {
            break;
          }
        }
        blocks.push({ type: "list", ordered, start, items: items.map((it) => ({ depth: it.depth, spans: inline(it.text) })) });
        continue;
      }
      para.push(line);
      i += 1;
    }
    flush();
    return blocks;
  }

  // --- Drawing and copying ---------------------------------------------------------------------------------------

  const spanText = (sp, isolate = false) => ((sp.t === "math" || sp.t === "code") && isolate ? `${LRI}${sp.v}${PDI}` : sp.v);
  const display = (spans) => spans.map((sp) => spanText(sp, true)).join("");

  function direction(spansOrText) {
    const value = typeof spansOrText === "string" ? spansOrText
      : spansOrText.filter((sp) => sp.t === "text" || sp.t === "link").map((sp) => sp.v).join("");
    for (const c of value) {
      if (isHebrew(c)) return "rtl";
      if (isLetter(c)) return "ltr";
    }
    return "ltr";
  }

  function rich(textIn) {
    const blocks = parse(textIn);
    if (blocks.some((b) => b.type !== "paragraph")) return true;
    return blocks.some((b) => b.spans.some((sp) => sp.t !== "text" || sp.b || sp.i));
  }

  function listMarks(block) {
    const marks = [];
    let number = block.start;
    for (const item of block.items) {
      if (item.depth > 0) marks.push("◦");
      else if (block.ordered) {
        marks.push(`${number}.`);
        number += 1;
      } else marks.push("•");
    }
    return marks;
  }

  const plainSpans = (spans) => spans.map((sp) => (sp.t === "link" && sp.url !== sp.v ? `${sp.v} (${sp.url})` : sp.v)).join("");

  function plain(textIn) {
    const parts = [];
    for (const b of parse(textIn)) {
      if (b.type === "heading" || b.type === "paragraph" || b.type === "quote") parts.push(plainSpans(b.spans));
      else if (b.type === "list") {
        const marks = listMarks(b);
        parts.push(b.items.map((item, k) => "  ".repeat(item.depth) + marks[k] + " " + plainSpans(item.spans)).join("\n"));
      } else if (b.type === "table") {
        const rows = (b.header ? [b.header] : []).concat(b.rows);
        parts.push(rows.map((row) => row.map(plainSpans).join(" | ")).join("\n"));
      } else if (b.type === "code" || b.type === "math") parts.push(b.text);
    }
    return parts.filter((p) => p.trim()).join("\n\n");
  }

  window.FlomaRichText = { parse, inline, toUnicode, plain, display, spanText, direction, rich, listMarks, text, LRI, PDI };
})();
