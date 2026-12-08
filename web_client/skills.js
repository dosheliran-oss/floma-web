// Floma - Skills and the Knowledge Vault on the web (Step 60): a line-for-line port of pc_companion/skills.py and
// knowledge_vault.py over the shared files persona/skills_registry.js (window.FLOMA_SKILLS) and
// persona/knowledge_vault.js (window.FLOMA_VAULT). The shared "skills" cases in persona_cases.json pin every
// result (persona-tests/check_web_skills.js). Plain string work: no model, no network, 0 tokens.
(function () {
  "use strict";

  const registry = () => window.FLOMA_SKILLS;
  const vaultData = () => window.FLOMA_VAULT || { version: 1, categories: {}, content_types: {}, items: [] };

  // --- Reading a question ---------------------------------------------------------------------------

  const MARKS = /[֑-ׇ]/g;
  const QUOTES = /['"`׳״‘’“”]/g;
  const OTHER = /[^0-9a-zא-ת]+/g;

  function norm(text) {
    const t = String(text || "").toLowerCase().replace(MARKS, "").replace(QUOTES, "").replace(OTHER, " ");
    return t.split(" ").filter(Boolean).join(" ");
  }

  function variants(word, prefixes) {
    const out = [word];
    if (word.length >= 4 && prefixes.includes(word[0])) {
      out.push(word.slice(1));
      if (word.length >= 5 && prefixes.includes(word[1])) out.push(word.slice(2));
    }
    return out;
  }

  function levenshtein(a, b) {
    let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const current = [i];
      for (let j = 1; j <= b.length; j++) {
        current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0));
      }
      previous = current;
    }
    return previous[b.length];
  }

  function vocabulary(table) {
    const phrases = [];
    const words = new Map();
    for (const [key, entry] of Object.entries(table)) {
      for (const synonym of entry.synonyms) {
        const word = norm(synonym);
        if (word.includes(" ")) phrases.push([word, key]);
        else if (word && !words.has(word)) words.set(word, key);
      }
    }
    return [phrases, words];
  }

  const isLatinOrDigit = (c) => (c >= "a" && c <= "z") || (c >= "0" && c <= "9");

  function analyze(query, config, vault) {
    const prefixes = config.hebrew_prefixes;
    const stop = new Set(config.stopwords);
    let padded = ` ${norm(query)} `;
    const found = { category: null, content_type: null };
    const vocab = { category: vocabulary(vault.categories), content_type: vocabulary(vault.content_types) };
    for (const kind of ["category", "content_type"]) {
      for (const [phrase, key] of vocab[kind][0]) {
        if (padded.includes(` ${phrase} `)) {
          padded = padded.replace(` ${phrase} `, " ");
          if (found[kind] === null) found[kind] = key;
        }
      }
    }
    const terms = [];
    for (let word of padded.split(" ").filter(Boolean)) {
      if (word.length > 2 && prefixes.includes(word[0]) && isLatinOrDigit(word[1])) word = word.slice(1);
      if (word.length < 2) continue;
      const forms = variants(word, prefixes);
      let claimed = false;
      for (const kind of ["category", "content_type"]) {
        const form = forms.find((f) => vocab[kind][1].has(f));
        if (form !== undefined) {
          if (found[kind] === null) found[kind] = vocab[kind][1].get(form);
          claimed = true;
          break;
        }
      }
      if (claimed || forms.some((f) => stop.has(f))) continue;
      terms.push(word);
    }
    return { category: found.category, content_type: found.content_type, terms };
  }

  // --- Searching ------------------------------------------------------------------------------------

  const address = (url) => norm(String(url).toLowerCase().replace(/^[a-z]+:\/\//, ""));
  const words = (text) => text.split(" ").filter(Boolean);

  function termScore(term, item, prefixes) {
    const title = norm(item.title);
    const tags = item.tags.map(norm);
    const note = norm(item.note);
    const where = address(item.url);
    const titleWords = words(title);
    const tagWords = tags.flatMap(words);
    let best = 0;
    for (const form of variants(term, prefixes)) {
      let inTitle, inTag, inRest;
      if (form.length >= 3) {
        inTitle = title.includes(form);
        inTag = tags.some((t) => t.includes(form));
        inRest = note.includes(form) || where.includes(form);
      } else {
        inTitle = titleWords.includes(form);
        inTag = tagWords.includes(form);
        inRest = words(note).includes(form) || words(where).includes(form);
      }
      let score = 0;
      if (inTitle) score = 3;
      else if (inTag) score = 2;
      else if (inRest) score = 1;
      else if (form.length >= 4 && titleWords.concat(tagWords).some((w) => Math.abs(w.length - form.length) <= 1 && levenshtein(form, w) <= 1)) score = 1;
      best = Math.max(best, score);
    }
    return best;
  }

  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  function listingOrder(vault) {
    const order = new Map(Object.keys(vault.categories).map((k, i) => [k, i]));
    const rank = (item) => (order.has(item.category) ? order.get(item.category) : order.size);
    return (a, b) => rank(a) - rank(b) || (b.important ? 1 : 0) - (a.important ? 1 : 0)
      || cmp(norm(a.title), norm(b.title)) || cmp(a.id, b.id);
  }

  // Step 64: a pasted address (with its query) finds exactly its item - knowledge_vault.url_key / exact_matches.
  function urlKey(url) {
    const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(String(url));
    if (!m) return String(url);
    let host = m[1].replace(/^.*@/, "").replace(/:\d*$/, "").toLowerCase();
    if (host.startsWith("www.")) host = host.slice(4);
    return host + m[2].replace(/\/+$/, "") + (m[3] ? `?${m[3]}` : "") + (m[4] ? `#${m[4]}` : "");
  }

  function exactMatches(query, vault) {
    const found = String(query || "").match(/https?:\/\/[^\s<>"']+/gi) || [];
    const keys = new Set(found.map((u) => urlKey(u.replace(/[.,;)]+$/, ""))));
    return keys.size ? vault.items.filter((i) => keys.has(urlKey(i.url))) : [];
  }

  function search(query, config, vault) {
    const asked = analyze(query, config, vault);
    const { terms } = asked;
    const prefixes = config.hebrew_prefixes;
    const exact = exactMatches(query, vault);
    if (exact.length) return { mode: "search", ...asked, items: exact.slice(0, config.max_results), total: exact.length };
    const filtered = (category, type) => vault.items.filter((i) => (category === null || i.category === category)
      && (type === null || i.content_type === type));
    if (!terms.length) {
      const chosen = filtered(asked.category, asked.content_type).slice().sort(listingOrder(vault));
      return { mode: "list", ...asked, items: chosen.slice(0, config.max_list), total: chosen.length };
    }
    const scored = (pool) => {
      const rows = [];
      for (const item of pool) {
        const scores = terms.map((t) => termScore(t, item, prefixes));
        if (scores.some((s) => s > 0)) {
          let total = scores.reduce((a, b) => a + b, 0) + (terms.length > 1 && norm(item.title).includes(terms.join(" ")) ? 3 : 0);
          total += item.important ? 2 : 0;
          rows.push([scores.filter((s) => s > 0).length, total, item]);
        }
      }
      const strict = rows.filter((r) => r[0] === terms.length);
      const everything = strict.length ? strict : rows;
      everything.sort((a, b) => b[1] - a[1] || (b[2].important ? 1 : 0) - (a[2].important ? 1 : 0)
        || cmp(norm(a[2].title), norm(b[2].title)) || cmp(a[2].id, b[2].id));
      return everything.map((r) => r[2]);
    };
    let found = scored(filtered(asked.category, asked.content_type));
    if (!found.length && (asked.category || asked.content_type)) found = scored(vault.items);
    return { mode: "search", ...asked, items: found.slice(0, config.max_results), total: found.length };
  }

  // --- The reply ------------------------------------------------------------------------------------

  function fill(template, values) {
    let out = template;
    for (const [key, value] of Object.entries(values)) out = out.split(`{${key}}`).join(String(value));
    return out;
  }

  const label = (table, key, lang) => (key && table[key] ? table[key][lang] : "");

  function reply(result, skill, vault, language) {
    const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
    const text = skill.search.text;
    const base = { icon: skill.icon, name: lang === "ENGLISH" ? skill.name_en : skill.name_he };
    const what = [label(vault.categories, result.category, lang), label(vault.content_types, result.content_type, lang)]
      .filter(Boolean).join(" · ");
    const query = result.terms.join(" ");
    if (!vault.items.length) return { text: fill(text.empty[lang], base), sources: [] };
    if (!result.items.length) {
      if (result.mode === "search") return { text: fill(text.not_found[lang], { ...base, query, total: vault.items.length }), sources: [] };
      return { text: fill(text.none_in[lang], { ...base, what }), sources: [] };
    }
    let head;
    if (result.mode === "search") head = fill(text[result.total === 1 ? "found_one" : "found"][lang], { ...base, count: result.total, query });
    else if (what) head = fill(text.listed[lang], { ...base, what, count: result.total });
    else head = fill(text.listed_all[lang], { ...base, count: result.total });
    const lines = [head];
    const grouped = result.mode === "list" && new Set(result.items.map((i) => i.category)).size > 1;
    let current = null;
    for (const item of result.items) {
      if (grouped && item.category !== current) {
        current = item.category;
        const count = result.items.filter((i) => i.category === current).length;
        lines.push("", `${label(vault.categories, current, lang)} (${count})`);
      }
      const star = item.important ? "⭐ " : "";
      const kind = label(vault.content_types, item.content_type, lang);
      const extra = result.mode === "search" ? ` · ${label(vault.categories, item.category, lang)}` : "";
      lines.push(`• ${star}${item.title} (${kind}${extra})`);
    }
    if (result.total > result.items.length) lines.push("", fill(text.more[lang], { count: result.total - result.items.length }));
    const sources = result.items.map((i) => ({ title: (i.important ? "⭐ " : "") + i.title, uri: i.url }));
    return { text: lines.join("\n"), sources };
  }

  // --- Skills ---------------------------------------------------------------------------------------

  // The skills this build has code for; a newer registry's other skills stay hidden until the app updates.
  const IMPLEMENTED = ["vault", "phone", "translate", "calc", "lesson_summarizer", "code_vault", "sys", "wifi"];
  const skills = (reg) => (reg || registry()).skills.filter((s) => IMPLEMENTED.includes(s.id));
  const byId = (id, reg) => skills(reg).find((s) => s.id === id) || null;
  const name = (skill, language) => (language === "ENGLISH" ? skill.name_en : skill.name_he);
  const description = (skill, language) => (language === "ENGLISH" ? skill.description_en : skill.description_he);
  const text = (key, language, reg) => (reg || registry()).text[key][language === "ENGLISH" ? "ENGLISH" : "HEBREW"];
  const handles = (skill) => [skill.handle, ...(skill.aliases || [])].map((h) => h.toLowerCase());

  function mentionMatches(token, reg) {
    if (!token.startsWith("@")) return [];
    const typed = token.toLowerCase();
    const typedWords = norm(token.slice(1));
    return skills(reg).filter((s) => handles(s).some((h) => h.startsWith(typed))
      || (typedWords && s.names.some((n) => norm(n).startsWith(typedWords))));
  }

  function mentionToken(value, caret = null) {
    const before = value.slice(0, caret === null ? value.length : caret);
    const parts = before.split(/\s+/).filter(Boolean);
    const word = before.trim() && !/\s/.test(before.slice(-1)) ? parts[parts.length - 1] : "";
    return word.startsWith("@") ? word : null;
  }

  function mentioned(token, reg) {
    const typed = token.toLowerCase().replace(/[.,!?:;]+$/, "");
    if (typed.length < 2) return null;
    const exact = skills(reg).filter((s) => handles(s).includes(typed));
    if (exact.length) return exact[0];
    const starts = skills(reg).filter((s) => handles(s).some((h) => h.startsWith(typed)));
    return starts.length === 1 ? starts[0] : null;
  }

  function startsWith(normText, phrase) {
    const p = norm(phrase);
    if (normText === p) return "";
    if (normText.startsWith(p + " ")) return normText.slice(p.length + 1);
    return null;
  }

  function named(rest, reg) {
    const names = [];
    for (const s of skills(reg)) for (const n of [...s.names, s.handle.slice(1)]) names.push([norm(n), s]);
    names.sort((a, b) => b[0].length - a[0].length); // stable: equal lengths keep their order, as in Python
    for (const [skillName, skill] of names) {
      const after = startsWith(rest, skillName);
      if (after !== null) return [skill, after];
    }
    return null;
  }

  const decision = (skill = null, query = "", activate = false, deactivate = false, auto = false) =>
    ({ skill, query, activate, deactivate, auto });

  function resolve(message, active, autoSwitch, vault, reg) {
    reg = reg || registry();
    const stripped = String(message).split(/\s+/).filter(Boolean).join(" ");
    const normalized = norm(stripped);
    if (reg.exit_phrases.some((p) => startsWith(normalized, p) !== null)) return decision(null, "", false, true);
    const parts = stripped ? stripped.split(" ") : [];
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].startsWith("@")) {
        const skill = mentioned(parts[i], reg);
        if (skill && skill.id === "translate") return decision("translate", String(message).trim().replace(parts[i], "").trim(), true);
        if (skill) return decision(skill.id, parts.slice(0, i).concat(parts.slice(i + 1)).join(" "), true);
      }
    }
    for (const phrase of reg.activate_phrases) {
      const rest = startsWith(normalized, phrase);
      if (rest !== null) {
        const found = named(rest, reg);
        if (found) return decision(found[0].id, found[1], true);
      }
    }
    if (active && byId(active, reg)) return decision(active, active === "translate" ? String(message).trim() : stripped);
    if (autoSwitch) {
      // A phone number is the strongest signal, so @phone is checked first (Step 61).
      const phone = byId("phone", reg);
      if (phone && phoneAuto(stripped, normalized, phone)) return decision("phone", stripped, false, false, true);
      // The device's own state or its music ("מה מצב הסוללה?", "שיר הבא") - @sys, on the device (Step 86).
      if (byId("sys", reg) && sysWanted(stripped, reg)) return decision("sys", stripped, false, false, true);
      // The device's own network: its password, the saved vault, nearby networks, who's connected - @wifi (Step 91).
      if (byId("wifi", reg) && wifiWanted(stripped, reg)) return decision("wifi", stripped, false, false, true);
      // A message that starts with a translate command and has text to translate (Step 63).
      if (byId("translate", reg)) {
        const request = translateRequest(message, reg);
        if (request.command && request.text) return decision("translate", String(message).trim(), false, false, true);
      }
      // A calculation request ("חשב לי...", "פתור משוואה...") or a message that is only math ("2+3*4") (Step 64).
      if (byId("calc", reg) && Calc.auto(stripped, calcConfig(reg))) return decision("calc", stripped, false, false, true);
      for (const skill of skills(reg)) {
        if (skill.id === "vault" && skill.auto_triggers.some((t) => normalized.includes(norm(t)))) {
          const v = vault || vaultData();
          if (search(stripped, skill.search, v).items.length) return decision("vault", stripped, false, false, true);
        }
      }
      // An academic math question ("מצא את הערכים העצמיים...", "prove by induction...") - @calc's tutor (Step 78).
      if (byId("calc", reg) && tutorModules(stripped, reg).length) return decision("calc", stripped, false, false, true);
    }
    return decision();
  }

  function answer(skillId, query, language, vault, reg) {
    const skill = byId(skillId, reg);
    const v = vault || vaultData();
    if (skillId === "phone") return phoneAnswer(query, language, v, reg);
    if (skillId === "calc") return calcAnswer(query, language, reg);
    if (skillId === "lesson_summarizer") return { text: activatedText(skillId, language, reg), sources: [] }; // (the chat model's work)
    if (skillId === "code_vault") return codeAnswer(query, language, reg);
    if (skillId === "sys") return sysAnswer(query, language, { device: "desktop" }, null, reg); // (the app passes its own)
    if (skillId === "wifi") return wifiAnswer(query, language, { device: "web" }, reg); // the browser can't read the radio
    return reply(search(query, skill.search, v), skill, v, language);
  }

  // --- @phone (Step 61): a port of skills.py's phone functions - no Gemini, no request -------------------

  const NOT_DIGIT = /[^0-9]/g;
  const phoneConfig = (reg) => byId("phone", reg).phone;

  function findNumber(message, reg) {
    const found = new RegExp(phoneConfig(reg).pattern).exec(message || "");
    return found ? found[0] : null;
  }

  function phoneInfo(raw, reg) {
    const cfg = phoneConfig(reg);
    let digits = raw.replace(NOT_DIGIT, "");
    let number;
    let kind;
    let prefix;
    if (raw.trim().startsWith("*")) {
      [number, kind, prefix] = [`*${digits}`, "star", "*"];
    } else {
      if (digits.startsWith("00972")) digits = digits.slice(2);
      number = digits.startsWith("972") ? `0${digits.slice(3)}` : digits;
      if (number.startsWith("1800")) [kind, prefix] = ["tollfree", "1-800"];
      else if (number.startsWith("1700")) [kind, prefix] = ["shared", "1-700"];
      else if (number.length === 10 && number.startsWith("05")) [kind, prefix] = ["mobile", number.slice(0, 3)];
      else if (number.length === 10 && number.startsWith("07")) [kind, prefix] = ["voip", number.slice(0, 3)];
      else if (number.length === 9 && "23489".includes(number[1])) [kind, prefix] = ["landline", number.slice(0, 2)];
      else [kind, prefix] = ["unknown", ""];
    }
    const lined = ["mobile", "voip", "landline"].includes(kind);
    let formats;
    if (lined) formats = window.FlomaLauncher.phoneFormats(number);
    else if ((kind === "tollfree" || kind === "shared") && number.length === 10) {
      const rest = number.slice(4);
      formats = [`${number[0]}-${number.slice(1, 4)}-${rest.slice(0, 3)}-${rest.slice(3)}`, number];
    } else formats = [number];
    const display = lined ? formats[formats.length - 1] : formats[0];
    const detail = cfg.prefixes[kind === "voip" ? "07" : prefix] || null;
    return { number, kind, prefix, detail, formats, display };
  }

  function phoneMatches(info, vault) {
    const core = info.number.replace(/^\*/, "").replace(/^0+/, "");
    if (core.length < 8) return [];
    return vault.items.filter((i) => [i.title, i.note, i.tags.join(" "), i.url].join(" ").replace(NOT_DIGIT, "").includes(core));
  }

  function phoneLinks(info, language, reg) {
    const cfg = phoneConfig(reg);
    const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
    const L = window.FlomaLauncher;
    const google = L.googleLink(info.formats.map((f) => `"${f}"`).join(" OR "), cfg.text.google[lang]);
    const sites = window.FLOMA_SITES.sites;
    return [google].concat(cfg.sites.map((id) => sites.find((x) => x.id === id)).filter(Boolean)
      .map((site) => L.linkFor(site, { phone: info.display })));
  }

  function phoneAuto(stripped, normalized, skill) {
    const cfg = skill.phone;
    if (!new RegExp(cfg.pattern).test(stripped)) return false;
    if (cfg.lookup_phrases.some((p) => normalized.includes(norm(p)))) return true;
    const filler = new Set(cfg.filler.map(norm));
    return normalized.split(" ").filter((w) => w && !/^[0-9]+$/.test(w)).every((w) => filler.has(w));
  }

  function phoneAnswer(query, language, vault, reg) {
    const skill = byId("phone", reg);
    const cfg = skill.phone;
    const t = cfg.text;
    const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
    const raw = findNumber(query, reg);
    if (raw === null) return { text: fill(t.no_number[lang], { icon: skill.icon }), sources: [] };
    const info = phoneInfo(raw, reg);
    const lines = [fill(t.head[lang], { icon: skill.icon, name: name(skill, lang), number: info.display }),
      fill(t.kind[lang], { kind: cfg.kinds[info.kind][lang] })];
    if (["mobile", "voip", "landline"].includes(info.kind)) {
      const detail = info.detail ? info.detail[lang] : t.unknown_carrier[lang];
      lines.push(fill(t.prefix[lang], { prefix: info.prefix, detail }));
      if (info.kind === "mobile" && info.detail) lines.push(t.ported[lang]);
    }
    lines.push("", t.formats[lang], ...info.formats.map((f) => `• ${f}`), "");
    const matches = phoneMatches(info, vault);
    if (matches.length) lines.push(t.vault_found[lang], ...matches.map((i) => `• ${i.title}`));
    else lines.push(t.vault_none[lang]);
    lines.push("", t.links[lang]);
    const sources = phoneLinks(info, lang, reg).map((l) => ({ title: l.title, uri: l.uri }))
      .concat(matches.map((i) => ({ title: i.title, uri: i.url })));
    return { text: lines.join("\n"), sources };
  }

  function activatedText(skillId, language, reg) {
    const skill = byId(skillId, reg);
    return fill(text("activated", language, reg), { icon: skill.icon, name: name(skill, language), description: description(skill, language) });
  }


  // --- @translate (Step 63): a port of skills.py's translate_request - the model call is the app's ---------

  const EDGE = " \t\r\n:-–"; // trimmed around the text to translate
  const HEBREW_LETTER = /[\u05d0-\u05ea]/g;
  const LATIN_LETTER = /[A-Za-z]/g;
  const WORD_CHAR = /[\p{L}\p{N}]/u;
  const translateConfig = (reg) => byId("translate", reg).translate;

  function stripChars(text, chars) {
    let start = 0;
    let end = text.length;
    while (start < end && chars.includes(text[start])) start++;
    while (end > start && chars.includes(text[end - 1])) end--;
    return text.slice(start, end);
  }

  function lead(message, phrases) {
    const low = message.toLowerCase();
    for (const phrase of phrases.slice().sort((a, b) => b.length - a.length)) {
      const p = phrase.toLowerCase();
      if (low.startsWith(p) && (message.length === p.length || !WORD_CHAR.test(message[p.length]))) return [phrase, message.slice(p.length)];
    }
    return null;
  }

  function textLanguage(text) {
    const hebrew = (text.match(HEBREW_LETTER) || []).length;
    const latin = (text.match(LATIN_LETTER) || []).length;
    if (hebrew > latin) return "HEBREW";
    if (latin > hebrew) return "ENGLISH";
    return null;
  }

  function translateRequest(message, reg) {
    const cfg = translateConfig(reg);
    const stripped = String(message).trim(); // the text keeps its own lines and spacing
    const led = lead(stripped, cfg.commands);
    let body = stripChars(led ? led[1] : stripped, EDGE);
    let target = null;
    const colon = body.indexOf(":");
    if (colon >= 0) {
      const padded = ` ${norm(body.slice(0, colon))} `;
      for (const [key, entry] of Object.entries(cfg.targets)) {
        if (entry.phrases.some((p) => padded.includes(` ${norm(p)} `))) {
          target = key;
          break;
        }
      }
      if (led !== null || target !== null) body = body.slice(colon + 1).trim();
    }
    if (target === null) {
      for (const [key, entry] of Object.entries(cfg.targets)) {
        const found = lead(body, entry.phrases);
        if (found !== null) {
          target = key;
          body = stripChars(found[1], EDGE);
          break;
        }
      }
    }
    const source = textLanguage(body);
    const explicit = target !== null;
    if (target === null) target = source === "HEBREW" ? "ENGLISH" : "HEBREW";
    const names = {};
    for (const [key, entry] of Object.entries(cfg.targets)) names[key] = entry.name.ENGLISH;
    const system = cfg.system_prompt.split("{source}").join(source && names[source] ? names[source] : "the original language")
      .split("{target}").join(names[target]);
    return { command: led !== null, text: body, source, target, explicit, system };
  }

  function translateCaption(request, language, local = false, reg) {
    const cfg = translateConfig(reg);
    const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
    const name = (key) => (key && cfg.targets[key] ? cfg.targets[key].name[lang] : "?");
    const line = cfg.text.direction[lang].split("{source}").join(name(request.source)).split("{target}").join(name(request.target));
    return line + (local ? ` · ${cfg.text.local[lang]}` : "");
  }

  function translateText(key, language, reg, values = {}) {
    const skill = byId("translate", reg);
    return fill(translateConfig(reg).text[key][language === "ENGLISH" ? "ENGLISH" : "HEBREW"], { icon: skill.icon, ...values });
  }

  // --- @calc (Step 64): a line-for-line port of pc_companion/calc.py - no Gemini, no network, never eval ------------

  const Calc = (function () {
    const SNAP = 1e-12;
    const P10 = [1];
    for (let k = 0; k < 22; k++) P10.push(P10[P10.length - 1] * 10);

    class CalcError extends Error {
      constructor(key, values = {}) {
        super(key);
        this.key = key;
        this.values = values;
      }
    }

    function check(x) {
      if (!Number.isFinite(x)) throw new CalcError("too_big");
      return Math.abs(x) < SNAP ? 0 : x;
    }

    function fixed(a, d) {
      const n = Math.floor(a * P10[d] + 0.5);
      let digits = String(n);
      if (d === 0) return digits;
      digits = digits.padStart(d + 1, "0");
      const whole = digits.slice(0, digits.length - d);
      const frac = digits.slice(digits.length - d).replace(/0+$/, "");
      return whole + (frac ? `.${frac}` : "");
    }

    function fmt(x) {
      if (!Number.isFinite(x)) throw new CalcError("too_big");
      if (Math.abs(x) < SNAP) return "0";
      const sign = x < 0 ? "-" : "";
      const a = Math.abs(x);
      if (a >= 1e15) {
        let e = 0;
        let m = a;
        while (m >= 10) {
          m /= 10;
          e += 1;
        }
        let mant = fixed(m, 11);
        if (mant === "10") {
          mant = "1";
          e += 1;
        }
        return `${sign}${mant}e${e}`;
      }
      let d;
      if (a >= 1) {
        let e = 0;
        while (e < 15 && a >= P10[e + 1]) e += 1;
        d = Math.max(0, 11 - e);
      } else d = 12;
      const s = fixed(a, d);
      return s === "0" ? "0" : sign + s;
    }

    const show = (x) => {
      const s = fmt(x);
      return s.startsWith("-") ? `(${s})` : s;
    };

    const SPACES = " \t\r\n ‎‏";
    const DIGITS = "0123456789";
    const OPS = "+-*/^()%!=";
    const SYMBOLS = [["×", "*"], ["·", "*"], ["⋅", "*"], ["÷", "/"], ["−", "-"], ["–", "-"], ["—", "-"], ["**", "^"],
      ["²", "^2"], ["³", "^3"], ["√", " sqrt "], ["π", " pi "], ["°", " "], ["[", "("], ["]", ")"], ["{", "("],
      ["}", ")"], ["?", " "], ["׳", "'"], ["״", '"']];
    const FUNCTIONS = ["sqrt", "log", "ln", "sin", "cos", "tan", "abs"];
    const SYM = { "+": "+", "-": "-", "*": "×", "/": "÷", "^": "^" };
    const THOUSANDS = /(?<=[0-9]),(?=[0-9]{3}(?![0-9]))/g;
    const PERCENT_OF = /%[ ]*(?:of|מתוך|מ)(?![a-zא-ת])[ ]*-?/g;
    const TIMES_X = /(?<=[0-9.)])[ ]*x[ ]*(?=[0-9.(])/g;
    const COLON_DIV = /(?<=[0-9)])[ ]*:[ ]*(?=[0-9.(])/g; // 6:2 is division (as taught in Israeli schools)
    const DATE = /^[0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4}$/;
    const byLength = (list) => list.slice().sort((a, b) => b.length - a.length);
    const isLetter = (c) => (c >= "a" && c <= "z") || (c >= "א" && c <= "ת");

    function replaceWord(text, phrase, by) {
      const out = [];
      const p = phrase.toLowerCase();
      let i = 0;
      for (;;) {
        const j = text.indexOf(p, i);
        if (j < 0) {
          out.push(text.slice(i));
          return out.join("");
        }
        const end = j + p.length;
        if ((j === 0 || !isLetter(text[j - 1])) && (end === text.length || !isLetter(text[end]))) out.push(text.slice(i, j), by);
        else out.push(text.slice(i, end));
        i = end;
      }
    }

    const hasWord = (text, phrase) => replaceWord(text, phrase, "\u0000") !== text;

    function symbols(text) {
      let t = text.toLowerCase();
      for (const [a, b] of SYMBOLS) t = t.split(a).join(b);
      for (const c of SPACES) t = t.split(c).join(" ");
      return t.replace(THOUSANDS, "");
    }

    function prepare(body, cfg) {
      let text = symbols(body);
      for (const phrase of byLength(Object.keys(cfg.words))) text = replaceWord(text, phrase, ` ${cfg.words[phrase]} `);
      text = text.replace(PERCENT_OF, "%*");
      const radians = cfg.radian_words.some((w) => hasWord(text, w));
      for (const w of byLength([...cfg.radian_words, ...cfg.degree_words, ...cfg.filler])) text = replaceWord(text, w, " ");
      text = text.replace(COLON_DIV, "/").split(":").join(" ");
      if (!text.includes("=")) text = text.replace(TIMES_X, "*");
      text = text.trim();
      if (text.endsWith("=")) text = text.slice(0, -1).trim();
      return [text, radians];
    }

    function tokenize(text, cfg) {
      const out = [];
      const n = text.length;
      let i = 0;
      while (i < n) {
        const c = text[i];
        if (c === " ") i += 1;
        else if (DIGITS.includes(c) || (c === "." && i + 1 < n && DIGITS.includes(text[i + 1]))) {
          let j = i;
          while (j < n && DIGITS.includes(text[j])) j += 1;
          if (j < n && text[j] === ".") {
            j += 1;
            while (j < n && DIGITS.includes(text[j])) j += 1;
          }
          if (j + 1 < n && text[j] === "e" && (DIGITS.includes(text[j + 1])
            || ("+-".includes(text[j + 1]) && j + 2 < n && DIGITS.includes(text[j + 2])))) {
            j += 2;
            while (j < n && DIGITS.includes(text[j])) j += 1;
          }
          out.push(["num", text.slice(i, j)]);
          i = j;
        } else if (isLetter(c)) {
          let j = i;
          while (j < n && isLetter(text[j])) j += 1;
          let word = text.slice(i, j);
          if (Object.prototype.hasOwnProperty.call(cfg.functions, word)) word = cfg.functions[word];
          if (!FUNCTIONS.includes(word) && !["pi", "e", "x"].includes(word)) throw new CalcError("no_expression");
          out.push(["id", word]);
          i = j;
        } else if (OPS.includes(c)) {
          out.push(["op", c]);
          i += 1;
        } else throw new CalcError("no_expression");
      }
      return out;
    }

    function parse(tokens) {
      if (!tokens.length) throw new CalcError("no_expression");
      let i = 0;
      const peek = () => (i < tokens.length ? tokens[i] : null);
      const isOp = (chars) => {
        const tok = peek();
        return tok !== null && tok[0] === "op" && chars.includes(tok[1]);
      };
      const take = () => tokens[i++];
      const startsPrimary = () => {
        const tok = peek();
        return tok !== null && (tok[0] === "num" || tok[0] === "id" || (tok[0] === "op" && tok[1] === "("));
      };
      function expr() {
        let node = term();
        while (isOp("+-")) {
          const op = take()[1];
          node = ["bin", op, node, term()];
        }
        return node;
      }
      function term() {
        let node = unary();
        for (;;) {
          if (isOp("*/")) {
            const op = take()[1];
            node = ["bin", op, node, unary()];
          } else if (startsPrimary()) node = ["bin", "*", node, power()];
          else return node;
        }
      }
      function unary() {
        if (isOp("-")) {
          take();
          return ["neg", unary()];
        }
        if (isOp("+")) {
          take();
          return unary();
        }
        return power();
      }
      function power() {
        const base = postfix();
        if (isOp("^")) {
          take();
          return ["bin", "^", base, unary()];
        }
        return base;
      }
      function postfix() {
        let node = primary();
        while (isOp("%!")) node = ["post", take()[1], node];
        return node;
      }
      function primary() {
        const tok = peek();
        if (tok === null) throw new CalcError("no_expression");
        if (tok[0] === "num") {
          take();
          return ["num", check(Number(tok[1]))];
        }
        if (tok[0] === "id") {
          take();
          if (FUNCTIONS.includes(tok[1])) {
            const arg = isOp("(") ? group() : power();
            return ["fn", tok[1], arg];
          }
          return tok[1] === "x" ? ["var"] : ["const", tok[1]];
        }
        if (tok[0] === "op" && tok[1] === "(") return group();
        throw new CalcError("no_expression");
      }
      function group() {
        take();
        const node = expr();
        if (isOp(")")) take();
        else if (peek() !== null) throw new CalcError("no_expression");
        return node;
      }
      const node = expr();
      if (peek() !== null) throw new CalcError("no_expression");
      return node;
    }

    const hasVar = (node) => node[0] === "var" || node.slice(1).some((c) => Array.isArray(c) && hasVar(c));

    function applyBin(op, a, b) {
      if (op === "+") return check(a + b);
      if (op === "-") return check(a - b);
      if (op === "*") return check(a * b);
      if (op === "/") {
        if (b === 0) throw new CalcError("div_zero");
        return check(a / b);
      }
      if (a === 0 && b < 0) throw new CalcError("div_zero");
      if (a < 0 && b !== Math.floor(b)) throw new CalcError("pow_negative");
      return check(Math.pow(a, b));
    }

    function applyPost(op, v) {
      if (op === "%") return check(v / 100);
      if (v < 0 || v !== Math.floor(v) || v > 170) throw new CalcError("factorial");
      let r = 1;
      for (let k = 2; k <= v; k += 1) r *= k;
      return check(r);
    }

    function applyFn(name, v, radians) {
      if (name === "sqrt") {
        if (v < 0) throw new CalcError("sqrt_negative");
        return check(Math.sqrt(v));
      }
      if (name === "log" || name === "ln") {
        if (v <= 0) throw new CalcError("log_domain");
        return check(name === "log" ? Math.log10(v) : Math.log(v));
      }
      if (name === "abs") return check(Math.abs(v));
      const angle = radians ? v : v * Math.PI / 180;
      if (name === "sin") return check(Math.sin(angle));
      if (name === "cos") return check(Math.cos(angle));
      if (Math.abs(Math.cos(angle)) < SNAP) throw new CalcError("tan_undefined");
      return check(Math.tan(angle));
    }

    function fnLabel(name, v, radians) {
      if (name === "sqrt") return `√${show(v)}`;
      if (name === "abs") return `|${fmt(v)}|`;
      if (["sin", "cos", "tan"].includes(name) && !radians) return `${name}(${fmt(v)}°)`;
      return `${name}(${fmt(v)})`;
    }

    const constant = (name) => (name === "pi" ? Math.PI : Math.E);

    function evaluate(node, steps, radians) {
      const kind = node[0];
      if (kind === "num") return node[1];
      if (kind === "const") return constant(node[1]);
      if (kind === "var") throw new CalcError("no_expression");
      if (kind === "neg") return check(-evaluate(node[1], steps, radians));
      if (kind === "post") {
        const v = evaluate(node[2], steps, radians);
        const r = applyPost(node[1], v);
        steps.push(`${fmt(v)}${node[1]} = ${fmt(r)}`);
        return r;
      }
      if (kind === "fn") {
        const v = evaluate(node[2], steps, radians);
        const r = applyFn(node[1], v, radians);
        steps.push(`${fnLabel(node[1], v, radians)} = ${fmt(r)}`);
        return r;
      }
      const a = evaluate(node[2], steps, radians);
      const b = evaluate(node[3], steps, radians);
      const r = applyBin(node[1], a, b);
      steps.push(`${show(a)} ${SYM[node[1]]} ${show(b)} = ${fmt(r)}`);
      return r;
    }

    const degree = (p) => (p[2] !== 0 ? 2 : p[1] !== 0 ? 1 : 0);

    function times(p, q) {
      const out = [0, 0, 0];
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          if (p[i] !== 0 && q[j] !== 0) {
            if (i + j > 2) throw new CalcError("degree");
            out[i + j] = out[i + j] + p[i] * q[j];
          }
        }
      }
      return out.map(check);
    }

    function poly(node, radians) {
      const kind = node[0];
      if (kind === "num") return [node[1], 0, 0];
      if (kind === "const") return [constant(node[1]), 0, 0];
      if (kind === "var") return [0, 1, 0];
      if (kind === "neg") return poly(node[1], radians).map((c) => check(-c));
      if (kind === "post" || kind === "fn") {
        const p = poly(node[2], radians);
        if (degree(p) > 0) throw new CalcError("not_polynomial");
        return [kind === "post" ? applyPost(node[1], p[0]) : applyFn(node[1], p[0], radians), 0, 0];
      }
      const op = node[1];
      const a = poly(node[2], radians);
      const b = poly(node[3], radians);
      if (op === "+") return [0, 1, 2].map((k) => check(a[k] + b[k]));
      if (op === "-") return [0, 1, 2].map((k) => check(a[k] - b[k]));
      if (op === "*") return times(a, b);
      if (degree(b) > 0) throw new CalcError("not_polynomial");
      if (op === "/") {
        if (b[0] === 0) throw new CalcError("div_zero");
        return a.map((c) => check(c / b[0]));
      }
      if (degree(a) === 0) return [applyBin("^", a[0], b[0]), 0, 0];
      if (b[0] !== Math.floor(b[0]) || b[0] < 0 || b[0] * degree(a) > 2) throw new CalcError("degree");
      let out = [1, 0, 0];
      for (let k = 0; k < b[0]; k += 1) out = times(out, a);
      return out;
    }

    function polyText(p) {
      let out = "";
      for (const power of [2, 1, 0]) {
        const c = p[power];
        if (c === 0) continue;
        const mag = fmt(Math.abs(c));
        const body = power === 0 ? mag : (mag === "1" ? "" : mag) + (power === 2 ? "x²" : "x");
        if (!out) out = (c < 0 ? "-" : "") + body;
        else out += (c < 0 ? " - " : " + ") + body;
      }
      return out || "0";
    }

    const UNIT_TEXT = /-?[0-9]+(?:\.[0-9]+)?|[a-zא-ת]+/g;
    const CURRENCY = [["$", " usd "], ["€", " eur "], ["₪", " ils "], ["£", " gbp "]];
    const CALC_QUOTES = "'\"`‘’“”";

    function unitWords(body) {
      let text = body.toLowerCase();
      for (const [a, b] of CURRENCY) text = text.split(a).join(b);
      for (const [a, b] of SYMBOLS) if ("׳״".includes(a)) text = text.split(a).join(b);
      for (const q of CALC_QUOTES) text = text.split(q).join("");
      text = text.replace(/(?<=[א-ת])-/g, " ").replace(THOUSANDS, "");
      return text.match(UNIT_TEXT) || [];
    }

    function unitOf(word, names) {
      if (Object.prototype.hasOwnProperty.call(names, word)) return names[word];
      if (word.length > 2 && "לבהמו".includes(word[0]) && Object.prototype.hasOwnProperty.call(names, word.slice(1))) return names[word.slice(1)];
      return null;
    }

    const isNumber = (word) => DIGITS.includes(word[0]) || word[0] === "-";

    function convert(body, cfg, language) {
      const units = cfg.units;
      const names = {};
      for (const [key, u] of Object.entries(units)) for (const n of u.names) names[n.toLowerCase()] = key;
      const words = unitWords(body);
      const rateWords = new Set(cfg.rate_words);
      let amount = null;
      let amountAt = -1;
      let rate = null;
      const found = [];
      words.forEach((w, i) => {
        if (isNumber(w)) {
          if (i > 0 && rateWords.has(words[i - 1])) rate = rate !== null ? rate : Number(w);
          else if (amount === null) {
            amount = Number(w);
            amountAt = i;
          }
        } else {
          const key = unitOf(w, names);
          if (key !== null) found.push([i, key]);
        }
      });
      if (found.length < 2) return null;
      let source;
      let target;
      if (amount === null) { // "כמה מטרים בקילומטר" / "how many meters in a km": 1 of the second unit, in the first
        target = found[0][1];
        const other = found.find(([, k]) => k !== target);
        source = other ? other[1] : target;
      } else {
        const after = found.filter(([i]) => i > amountAt).map(([, k]) => k);
        source = after.length ? after[0] : found[0][1];
        const other = found.find(([, k]) => k !== source);
        target = other ? other[1] : source;
      }
      const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
      const t = cfg.text;
      const a = units[source];
      const b = units[target];
      if (a.kind !== b.kind) throw new CalcError("unit_mismatch", { source: a.label[lang], target: b.label[lang] });
      const n = amount === null ? 1 : amount;
      const label = b.label[lang];
      const steps = [];
      let r;
      if (a.kind === "temperature") {
        let c = n;
        if (source === "f") {
          c = check((n - 32) * 5 / 9);
          steps.push(fill(t.f_to_c[lang], { n: fmt(n), r: fmt(c) }));
        } else if (source === "k") {
          c = check(n - 273.15);
          steps.push(fill(t.k_to_c[lang], { n: fmt(n), r: fmt(c) }));
        }
        r = c;
        if (target === "f") {
          r = check(c * 9 / 5 + 32);
          steps.push(fill(t.c_to_f[lang], { n: fmt(c), r: fmt(r) }));
        } else if (target === "k") {
          r = check(c + 273.15);
          steps.push(fill(t.c_to_k[lang], { n: fmt(c), r: fmt(r) }));
        }
      } else if (a.kind === "currency") {
        if (source === target) r = n;
        else if (rate === null || rate <= 0) throw new CalcError("needs_rate");
        else if (source === "ils") {
          r = check(n / rate);
          steps.push(fill(t.rate_divide[lang], { n: fmt(n), rate: fmt(rate), r: fmt(r), to: label }));
        } else {
          r = check(n * rate);
          steps.push(fill(t.rate_multiply[lang], { n: fmt(n), rate: fmt(rate), r: fmt(r), to: label }));
        }
      } else {
        const factor = check(Number(a.factor) / Number(b.factor));
        r = check(n * factor);
        steps.push(fill(t.factor[lang], { source: a.label[lang], factor: fmt(factor), to: label }));
        steps.push(fill(t.multiply[lang], { n: fmt(n), factor: fmt(factor), r: fmt(r), to: label }));
      }
      return { result: `${fmt(r)} ${label}`, steps };
    }

    function solve(body, cfg, language) {
      const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
      const t = cfg.text;
      const [text, radians] = prepare(body, cfg);
      const sides = text.split("=");
      if (sides.length > 2) throw new CalcError("no_expression");
      const trees = sides.map((side) => parse(tokenize(side, cfg)));
      const steps = [];
      if (trees.length === 1 && !hasVar(trees[0])) {
        const value = evaluate(trees[0], steps, radians);
        return { kind: "expression", result: fmt(value), steps };
      }
      if (trees.length === 2 && !hasVar(trees[0]) && !hasVar(trees[1])) {
        const left = evaluate(trees[0], steps, radians);
        const right = evaluate(trees[1], steps, radians);
        const same = fmt(left) === fmt(right);
        return { kind: "check", result: fill(t[same ? "true" : "false"][lang], { left: fmt(left), right: fmt(right) }), steps };
      }
      const left = poly(trees[0], radians);
      const right = trees.length === 2 ? poly(trees[1], radians) : [0, 0, 0];
      const p = [0, 1, 2].map((k) => check(left[k] - right[k]));
      const [c, b, a] = p;
      steps.push(fill(t.arrange[lang], { equation: `${polyText(p)} = 0` }));
      if (a === 0 && b === 0) {
        return { kind: "equation", result: fill(t[c === 0 ? "identity" : "contradiction"][lang], { c: fmt(c) }), steps };
      }
      if (a === 0) {
        const rightSide = check(-c);
        if (c !== 0) steps.push(fill(t.isolate[lang], { left: polyText([0, b, 0]), right: fmt(rightSide) }));
        const x = check(rightSide / b);
        if (b !== 1) steps.push(fill(t.divide[lang], { b: show(b), right: fmt(rightSide), x: fmt(x) }));
        return { kind: "equation", result: `x = ${fmt(x)}`, steps };
      }
      const d = check(b * b - 4 * a * c);
      const a2 = check(2 * a);
      const nb = check(-b);
      steps.push(fill(t.coefficients[lang], { a: fmt(a), b: fmt(b), c: fmt(c) }));
      steps.push(fill(t.discriminant[lang], { a: show(a), b: show(b), c: show(c), d: fmt(d) }));
      if (d > 0) {
        const s = check(Math.sqrt(d));
        const x1 = check((nb + s) / a2);
        const x2 = check((nb - s) / a2);
        steps.push(fill(t.sqrt_d[lang], { s: fmt(s) }));
        steps.push(fill(t.root1[lang], { nb: fmt(nb), s: fmt(s), a2: show(a2), x: fmt(x1) }));
        steps.push(fill(t.root2[lang], { nb: fmt(nb), s: fmt(s), a2: show(a2), x: fmt(x2) }));
        return { kind: "equation", result: `x₁ = ${fmt(x1)}, x₂ = ${fmt(x2)}`, steps };
      }
      if (d === 0) {
        const x = check(nb / a2);
        steps.push(fill(t.double_root[lang], { nb: fmt(nb), a2: show(a2), x: fmt(x) }));
        return { kind: "equation", result: `x = ${fmt(x)}`, steps };
      }
      const re = check(nb / a2);
      const im = check(Math.sqrt(-d) / Math.abs(a2));
      steps.push(fill(t.complex[lang], { re: fmt(re), im: fmt(im) }));
      return { kind: "equation", result: fill(t.complex_result[lang], { re: fmt(re), im: fmt(im) }), steps };
    }

    function run(query, cfg, language) {
      const stripped = String(query || "").split(/\s+/).filter(Boolean).join(" ");
      const led = lead(stripped, cfg.commands);
      const body = stripChars(led ? led[1] : stripped, " :,");
      const out = { command: led !== null, input: body, kind: null, result: null, steps: [], error: null, values: {},
        normalized: null, table: [] };
      try {
        if (!body) throw new CalcError("no_expression");
        const A = window.FlomaCalcAcademic;  // Step 67
        const text = A.normalize(body, cfg); // dictation → formal syntax
        if (text !== A.basic(body, cfg)) out.normalized = text;
        const academic = A.solve(text, cfg, language);
        if (academic !== null) Object.assign(out, academic);
        else {
          const converted = convert(text, cfg, language);
          if (converted !== null) Object.assign(out, { kind: "convert" }, converted);
          else Object.assign(out, solve(text, cfg, language));
        }
      } catch (e) {
        if (!(e && typeof e.key === "string")) throw e; // this file's CalcError or calc_academic.js's
        Object.assign(out, { kind: null, result: null, steps: [], error: e.key, values: e.values || {}, table: [] });
      }
      return out;
    }

    function mathOnly(message) {
      let text = symbols(message).trim();
      if (!text || DATE.test(text) || ![...text].some((c) => DIGITS.includes(c))) return false;
      if (!text.includes("=")) text = text.replace(TIMES_X, "*");
      const operation = [...text].some((c) => "+-*/^%!=".includes(c)) || FUNCTIONS.some((f) => text.includes(f));
      for (const word of byLength([...FUNCTIONS, "pi", "x"])) text = text.split(word).join(" ");
      return operation && [...text].every((c) => DIGITS.includes(c) || OPS.includes(c) || " .,".includes(c));
    }

    const ACADEMIC_KINDS = ["logic", "truth_table", "sets", "linalg", "calculus", "combinatorics"];
    const hasKeyword = (message, cfg) => cfg.academic.keywords.some((k) => message.toLowerCase().includes(k));

    function auto(message, cfg) {
      const done = run(message, cfg, "HEBREW");
      if (done.error !== null) return false;
      if (done.command) return true;
      const A = window.FlomaCalcAcademic;
      if (ACADEMIC_KINDS.includes(done.kind)) {
        // A typed formula, a math keyword, or dictation that became a formula entirely ("לא אמת" stays chat).
        if (A.formalOnly(A.basic(message, cfg)) || hasKeyword(message, cfg)) return true;
        if (done.normalized && A.formalOnly(done.normalized)) {
          return !["logic", "truth_table"].includes(done.kind) || A.hasConnective(done.normalized);
        }
        return false;
      }
      if (hasKeyword(message, cfg)) return true;
      if (done.normalized && mathOnly(done.normalized)) return true;
      return mathOnly(message) && (done.steps.length > 0 || done.kind === "equation" || done.kind === "check");
    }

    function answer(query, language, cfg, icon, name) {
      const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
      const t = cfg.text;
      const done = run(query, cfg, lang);
      if (done.error !== null) return { text: fill(t[done.error][lang], { icon, ...done.values }), sources: [], copy: null };
      const lines = [fill(t.head[lang], { icon, name, kind: t.kinds[done.kind][lang] }), fill(t.input[lang], { input: done.input })];
      if (done.normalized) lines.push(fill(t.normalized[lang], { expr: done.normalized }));
      lines.push(fill(t.result[lang], { result: done.result }), "");
      const shown = done.steps.slice(0, cfg.max_steps);
      if (shown.length) {
        lines.push(t.steps[lang], ...shown.map((s, i) => `${i + 1}. ${s}`));
        if (done.steps.length > shown.length) lines.push(fill(t.more_steps[lang], { count: done.steps.length - shown.length }));
      } else lines.push(t.no_steps[lang]);
      if (done.table.length) lines.push("", t.table[lang], ...done.table);
      lines.push("", t.footer[lang]);
      return { text: lines.join("\n"), sources: [], copy: done.result };
    }

    return { fmt, check, run, auto, answer, mathOnly };
  })();

  const calcConfig = (reg) => byId("calc", reg).calc;

  function calcAnswer(query, language, reg) {
    const skill = byId("calc", reg);
    return Calc.answer(query, language, skill.calc, skill.icon, name(skill, language));
  }

  const calcText = (key, language, reg) => calcConfig(reg).text[key][language === "ENGLISH" ? "ENGLISH" : "HEBREW"];

  // --- @calc's math tutor (Step 78): a port of skills.py's tutor_* - Linear Algebra, Calculus, Logic & Set Theory ----

  const tutorConfig = (reg) => calcConfig(reg).tutor;

  /** [phrase]'s words in a row in [words]; each may carry one or two Hebrew prefix letters ("הערכים העצמיים"). */
  function hasPhrase(words, phrase, prefixes) {
    const n = phrase.length;
    for (let i = 0; i + n <= words.length; i++) {
      let all = true;
      for (let k = 0; k < n && all; k++) all = variants(words[i + k], prefixes).includes(phrase[k]);
      if (all) return true;
    }
    return false;
  }

  function tutorModules(message, reg) {
    const cfg = tutorConfig(reg);
    const words = norm(message).split(" ").filter(Boolean);
    const found = [];
    for (const module of cfg.modules) {
      if (module.symbols.some((symbol) => message.includes(symbol))) {
        found.push(module.id);
        continue;
      }
      for (const term of module.triggers) {
        const phrase = norm(term).split(" ").filter(Boolean);
        if (phrase.length && hasPhrase(words, phrase, cfg.prefixes)) {
          found.push(module.id);
          break;
        }
      }
    }
    return found;
  }

  /** True when the local solver can't answer [query] itself and there is something to ask the tutor. */
  function tutorWanted(query, reg) {
    if (!norm(query)) return false;
    return tutorConfig(reg).fallback_errors.includes(Calc.run(query, calcConfig(reg), "HEBREW").error);
  }

  function tutorNotation(message, reg) {
    const cfg = tutorConfig(reg);
    const words = norm(message).split(" ").filter(Boolean);
    for (const [style, cues] of Object.entries(cfg.notation_cues)) {
      if (cues.some((c) => norm(c) && hasPhrase(words, norm(c).split(" ").filter(Boolean), cfg.prefixes))) return style;
    }
    return "unicode";
  }

  /** Step 79: the student wants to practise or to have a solution checked. */
  function tutorSocratic(message, reg) {
    const cfg = tutorConfig(reg);
    const words = norm(message).split(" ").filter(Boolean);
    return cfg.socratic_cues.some((c) => norm(c) && hasPhrase(words, norm(c).split(" ").filter(Boolean), cfg.prefixes));
  }

  function tutorCut(text, limit) {
    const chars = Array.from(text); // code points, like Python's len()
    return chars.length <= limit ? text : chars.slice(0, limit).join("").trimEnd() + "…";
  }

  /** {modules, general, notation, language, system, text}: the tutor's call for [query] ([history]: [{q, a}], oldest first). */
  function tutorRequest(query, language, reg, history, assistant = "Floma") {
    const cfg = tutorConfig(reg);
    query = query.trim();
    const turns = cfg.history_turns > 0 ? (history || []).slice(-cfg.history_turns) : [];
    let ids = tutorModules(query, reg);
    if (!ids.length) ids = tutorModules(turns.map((turn) => turn.q).join(" "), reg); // a follow-up keeps its modules
    const general = !ids.length;
    const chosen = cfg.modules.filter((m) => general || ids.includes(m.id));
    const lines = chosen.map((m) => cfg.module_line.split("{name_en}").join(m.name.ENGLISH).split("{name_he}").join(m.name.HEBREW)
      .split("{topics}").join(m.topics.ENGLISH.join("; ")).split("{method}").join(m.method));
    const answerIn = textLanguage(query) || (language === "ENGLISH" ? "ENGLISH" : "HEBREW");
    const notation = tutorNotation(query, reg);
    let system = cfg.system_prompt.split("{name}").join(assistant).split("{language}").join(cfg.language_names[answerIn])
      .split("{notation}").join(cfg.notation[notation]).split("{modules}").join(lines.join("\n"));
    const socratic = tutorSocratic(query, reg);
    if (socratic) system += "\n\n" + cfg.socratic.split("{pitfalls}").join(cfg.pitfalls.map((x) => `- ${x}`).join("\n")); // Step 79
    let text = query;
    if (turns.length) {
      const past = [cfg.history_head];
      for (const turn of turns) {
        past.push(cfg.history_q.split("{text}").join(tutorCut(turn.q, cfg.history_chars)));
        past.push(cfg.history_a.split("{text}").join(tutorCut(turn.a, cfg.history_chars)));
      }
      text = past.join("\n") + "\n\n" + cfg.question_head + "\n" + query;
    }
    return { modules: chosen.map((m) => m.id), general, notation, language: answerIn, socratic, system, text };
  }

  function tutorCaption(request, language, local = false, reg) {
    const cfg = tutorConfig(reg);
    const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
    const names = Object.fromEntries(cfg.modules.map((m) => [m.id, m.name[lang]]));
    const modules = request.general ? cfg.text.general[lang] : request.modules.map((id) => names[id]).join(", ");
    const line = cfg.text.caption[lang].split("{modules}").join(modules);
    return line + (local ? ` · ${cfg.text.local_model[lang]}` : "");
  }

  // --- Step 79: a port of skills.py's reasoning_plan - the two tiers, the enrolled courses, the lesson summarizer ---

  const reasoningConfig = (reg) => (reg || registry()).reasoning;
  const codePoints = (text) => Array.from(text).length; // like Python's len()

  function cueHit(words, cues, prefixes) {
    return cues.some((c) => norm(c) && hasPhrase(words, norm(c).split(" ").filter(Boolean), prefixes));
  }

  function courseIds(message, reg) {
    const cfg = reasoningConfig(reg);
    const modules = tutorModules(message, reg);
    const words = norm(message).split(" ").filter(Boolean);
    return cfg.courses.filter((c) => (c.module ? modules.includes(c.module) : cueHit(words, c.triggers, cfg.prefixes))).map((c) => c.id);
  }

  /** {tier, reason, lesson, thinking, courses, addendum} for [message] on its way to the chat model. */
  function reasoningPlan(message, load = null, attachment = false, skill = null, recent = null, reg) {
    const cfg = reasoningConfig(reg);
    const stripped = message.trim();
    const words = norm(stripped).split(" ").filter(Boolean);
    const prefixes = cfg.prefixes;
    const lesson = skill === "lesson_summarizer" ||
      (cueHit(words, cfg.cues.lesson, prefixes) && (attachment || codePoints(stripped) >= cfg.lesson_min_chars));
    let tier;
    let reason;
    if (load !== null && load !== undefined && load >= cfg.fast_load) [tier, reason] = ["fast", "load"];
    else if (lesson) [tier, reason] = ["deep", "lesson"];
    else {
      [tier, reason] = ["fast", codePoints(stripped) < cfg.short_chars ? "short" : "everyday"];
      const kind = ["proof", "multi_step", "code_design"].find((k) => cueHit(words, cfg.cues[k], prefixes));
      if (kind) [tier, reason] = ["deep", kind];
      else if (courseIds(stripped, reg).length) [tier, reason] = ["deep", "academic"];
      else if (codePoints(stripped) >= cfg.long_chars) [tier, reason] = ["deep", "long"];
    }
    const courses = tier === "deep" ? courseIds(stripped, reg) : [];
    const parts = [];
    if (tier === "deep") parts.push(cfg.deep_head + "\n" + cfg.rules.map((rule, i) => `${i + 1}. ${rule}`).join("\n"));
    if (lesson) {
      const onenote = tutorConfig(reg).notation.onenote;
      parts.push(byId("lesson_summarizer", reg).lesson.system_prompt.split("{onenote}").join(onenote));
    }
    if (tier === "deep") {
      const shown = courses.length ? courses : (["lesson", "academic"].includes(reason) ? cfg.courses.map((c) => c.id) : []);
      if (shown.length) {
        const lines = [cfg.courses_head];
        for (const course of cfg.courses) {
          if (shown.includes(course.id)) {
            lines.push(cfg.course_line.split("{name_en}").join(course.name.ENGLISH).split("{name_he}").join(course.name.HEBREW)
              .split("{prerequisites}").join(course.prerequisites).split("{pitfalls}").join(course.pitfalls));
          }
        }
        parts.push(lines.join("\n"));
      }
      const topics = (recent || []).filter((t) => t && t.trim())
        .map((t) => tutorCut(t.split(/\s+/).filter(Boolean).join(" "), cfg.recent_chars)).slice(0, cfg.max_recent);
      parts.push(cfg.cross_memory + (topics.length ? "\n" + cfg.recent_head + "\n" + topics.map((t) => `- ${t}`).join("\n") : ""));
    }
    return { tier, reason, lesson, thinking: cfg.thinking[tier], courses, addendum: parts.join("\n\n") };
  }

  function reasoningCaption(plan, language, reg) {
    const cfg = reasoningConfig(reg);
    const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
    if (plan.lesson) return cfg.caption.lesson[lang];
    return plan.tier === "deep" ? cfg.caption.deep[lang] : "";
  }

  const lessonChip = (language, reg) => byId("lesson_summarizer", reg).lesson.chip[language === "ENGLISH" ? "ENGLISH" : "HEBREW"];

  // --- Step 83: a port of skills.py's local-first autonomy - plan_tasks, extract_facts, storage_meter --------------

  const autonomyConfig = (reg) => (reg || registry()).autonomy;

  function autonomyText(key, language, reg, values) {
    const texts = autonomyConfig(reg).texts;
    let line = (texts[language] || texts.HEBREW)[key] || texts.HEBREW[key];
    for (const [k, v] of Object.entries(values || {})) line = line.split(`{${k}}`).join(String(v));
    return line;
  }

  const squash =(text) => text.split(/\s+/).filter(Boolean).join(" ");

  function afterCue(text, cues) {
    const low = text.toLowerCase();
    for (const cue of [...cues].sort((x, y) => y.length - x.length)) {
      if (low.startsWith(cue.toLowerCase())) return stripChars(text.slice(cue.length), " :,-");
    }
    return null;
  }

  function splitOn(segments, connector) {
    const out = [];
    const needle = connector.toLowerCase();
    for (const segment of segments) {
      const low = segment.toLowerCase();
      let start = 0;
      for (;;) {
        const hit = low.indexOf(needle, start);
        if (hit === -1) break;
        out.push(segment.slice(start, hit));
        start = hit + needle.length;
      }
      out.push(segment.slice(start));
    }
    return out;
  }

  const LINE_MARK = /^\s*(?:\d{1,2}[.)]|[-*•])\s+/;

  function taskKind(segment, reg) {
    const cfg = autonomyConfig(reg);
    let rest = afterCue(segment, cfg.reminder_cues);
    if (rest) return ["reminder", rest];
    rest = afterCue(segment, cfg.memory_cues);
    if (rest) return ["memory", rest];
    if (Calc.auto(segment, calcConfig(reg))) return ["calc", segment];
    if (cueHit(norm(segment).split(" ").filter(Boolean), cfg.lesson_cues, cfg.prefixes)) return ["lesson", segment];
    return ["chat", segment];
  }

  function planTasks(message, reg) {
    const cfg = autonomyConfig(reg);
    const lines = (message || "").replace(/\r/g, "").split("\n").filter((ln) => ln.trim());
    let segments = lines.length >= 2 ? lines.map((ln) => ln.replace(LINE_MARK, "")) : [squash(message || "")];
    for (const connector of cfg.connectors) segments = splitOn(segments, connector);
    segments = segments.map((seg) => stripChars(seg, " \t,.;")).filter((seg) => seg.length >= cfg.min_task_chars);
    if (segments.length < 2) return null;
    const tasks = segments.map((seg) => {
      const [kind, text] = taskKind(seg, reg);
      return { kind, text };
    });
    if (!tasks.some((t) => ["calc", "memory", "reminder"].includes(t.kind))) return null;
    return tasks;
  }

  const SENTENCES = /[!?;\n]+|\.(?:\s|$)/;

  function clauseFacts(clause, reg, add) {
    const cfg = autonomyConfig(reg);
    const rest = afterCue(clause, cfg.reminder_cues);
    if (rest) {
      add("reminder", rest);
      return;
    }
    const note = afterCue(clause, cfg.memory_cues);
    const body = note ? note : clause;
    const words = norm(body).split(" ").filter(Boolean);
    let found = false;
    if (cueHit(words, cfg.exam_words, cfg.prefixes) && new RegExp(cfg.date_pattern).test(body)) {
      add("exam", body);
      found = true;
    }
    const low = body.toLowerCase();
    for (const cue of [...cfg.weak_cues].sort((x, y) => y.length - x.length)) {
      const at = low.indexOf(cue.toLowerCase());
      if (at !== -1) {
        add("weak", body.slice(at + cue.length).split(/\s+/).filter(Boolean).slice(0, cfg.max_topic_words).join(" "));
        found = true;
        break;
      }
    }
    if (note && !found) add("note", note);
  }

  function factAdder(language, reg) {
    const cfg = autonomyConfig(reg);
    const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
    const found = [];
    const add = (kind, raw) => {
      const text = stripChars(squash(raw), " ,.");
      if (!text) return;
      const line = cfg.fact_templates[kind][lang].split("{text}").join(text);
      if (found.every((f) => f.text !== line)) found.push({ kind, category: cfg.categories[kind], text: line });
    };
    return [found, add];
  }

  function extractFacts(message, language, reg) {
    const cfg = autonomyConfig(reg);
    const [found, add] = factAdder(language, reg);
    for (const sentence of (message || "").split(SENTENCES)) {
      let clauses = [sentence];
      for (const connector of cfg.connectors) clauses = splitOn(clauses, connector);
      for (const raw of clauses) {
        const clause = raw.trim();
        if (clause) clauseFacts(clause, reg, add);
      }
    }
    return found;
  }

  function factsForTask(task, language, reg) {
    const [found, add] = factAdder(language, reg);
    if (task.kind === "reminder") {
      add("reminder", task.text);
      return found;
    }
    clauseFacts(autonomyConfig(reg).memory_cues[0] + task.text, reg, add);
    return found;
  }

  function formatBytes(n) {
    if (n < 1024) return `${n} B`;
    for (const [unit, size] of [["KB", 1024], ["MB", 1024 ** 2], ["GB", 1024 ** 3]]) {
      if (n < size * 1024 || unit === "GB") {
        const tenths = Math.floor((n * 10 + Math.floor(size / 2)) / size);
        return `${Math.floor(tenths / 10)}.${tenths % 10} ${unit}`;
      }
    }
    return `${n} B`;
  }

  function storageMeter(parts, quotaBytes, reg) {
    const cfg = autonomyConfig(reg);
    const quota = quotaBytes !== undefined && quotaBytes !== null ? quotaBytes : cfg.quota_mb * 1024 * 1024;
    const used = parts.reduce((sum, [, b]) => sum + Math.trunc(b), 0);
    const bp = quota > 0 ? Math.floor((used * 10000) / quota) : 0;
    let level = "full";
    for (const [limit, name] of cfg.levels) {
      if (bp < limit * 100) {
        level = name;
        break;
      }
    }
    return {
      used, quota, basis_points: bp, percent: `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, "0")}`, level,
      parts: parts.map(([key, b]) => ({ key, bytes: Math.trunc(b), basis_points: quota > 0 ? Math.floor((Math.trunc(b) * 10000) / quota) : 0 })),
    };
  }

  function storageLines(meter, language, reg) {
    const sizes = Object.fromEntries(meter.parts.map((p) => [p.key, formatBytes(p.bytes)]));
    const part = (key, label) => `${autonomyText(label, language, reg)} ${sizes[key] || formatBytes(0)}`;
    const lines = [
      autonomyText("meter_line", language, reg, { used: formatBytes(meter.used), quota: formatBytes(meter.quota), pct: meter.percent }),
      autonomyText("meter_parts", language, reg, { ledger: part("ledger", "meter_ledger"), chats: part("chats", "meter_chats"), persona: part("persona", "meter_persona") }),
    ];
    if (meter.level !== "ok") lines.push(autonomyText(meter.level === "warn" ? "meter_warn" : "meter_full", language, reg));
    return lines;
  }

  function tutorText(key, language, reg, values) {
    let template = tutorConfig(reg).text[key][language === "ENGLISH" ? "ENGLISH" : "HEBREW"];
    for (const [k, v] of Object.entries(values || {})) template = template.split(`{${k}}`).join(String(v));
    return template;
  }

  // --- @code (Step 72): a port of code_vault.py's answer - the personal Code Vault, two steps with chips -------------

  const codeConfig = (reg) => byId("code_vault", reg).code_vault;
  const codeText = (key, language, reg) => codeConfig(reg).text[key][language === "ENGLISH" ? "ENGLISH" : "HEBREW"];
  const codeVaultData = () => window.FLOMA_CODE_VAULT || { languages: {} }; // persona/code_vault.js (the JSON's mirror)
  const answersOnActivate = (skillId, reg) => Boolean((byId(skillId, reg) || {}).answer_on_activate);

  function codeAnswer(query, language, reg, data) {
    const skill = byId("code_vault", reg);
    const cfg = skill.code_vault;
    const lang = language === "ENGLISH" ? "ENGLISH" : "HEBREW";
    const byLanguage = (data || codeVaultData()).languages;
    const languages = Object.keys(byLanguage);
    const t = (key, values = {}) => {
      let out = cfg.text[key][lang];
      for (const [k, v] of Object.entries(values)) out = out.split(`{${k}}`).join(String(v));
      return out;
    };
    const back = { label: t("back"), send: t("back") };
    const result = (text, chips, copy = null) => ({ text, sources: [], copy, chips });
    const menu = (notFound = null) => {
      if (!languages.length) return result(t("empty_vault", { icon: skill.icon }), []);
      const lines = notFound ? [t("not_found", { query: notFound })] : [];
      lines.push(t("choose_language", { icon: skill.icon, name: name(skill, lang) }));
      for (const l of languages) lines.push(t("language_line", { language: l, count: byLanguage[l].length }));
      return result(lines.join("\n"), languages.map((l) => ({ label: l, send: l })));
    };
    const titles = (chosen, notFound = null) => {
      const snippets = byLanguage[chosen];
      if (!snippets.length) return result(t("empty_language", { icon: skill.icon, language: chosen }), [back]);
      const lines = notFound ? [t("not_found", { query: notFound })] : [];
      lines.push(t("choose_title", { icon: skill.icon, language: chosen }));
      for (const s of snippets) lines.push(t("title_line", { title: s.title }));
      return result(lines.join("\n"), [...snippets.map((s) => ({ label: s.title, send: `${chosen}: ${s.title}` })), back]);
    };
    const show = (chosen, snippet) => {
      const fence = (cfg.fences || {})[chosen] || "";
      const code = snippet.code.replace(/\s+$/, "");
      const lines = [t("snippet_head", { icon: skill.icon, language: chosen, title: snippet.title })];
      if ((snippet.description || "").trim()) lines.push(snippet.description.trim());
      lines.push("```" + fence + "\n" + code + "\n```");
      return result(lines.join("\n"), [{ label: "⬅ " + chosen, send: chosen }, back], code);
    };
    const asked = String(query || "").split(/\s+/).filter(Boolean).join(" ");
    const normalized = norm(asked);
    if (!languages.length) return menu();
    if (!normalized || (cfg.all_phrases || []).map(norm).includes(normalized)) return menu();
    const byIdMatch = [];
    for (const l of languages) for (const s of byLanguage[l]) if (norm(s.id) === normalized) byIdMatch.push([l, s]);
    if (byIdMatch.length) return show(...byIdMatch[0]); // a snippet id, before its "py" is read as a language
    const keys = [];
    for (const l of languages) {
      for (const key of [l, ...((cfg.aliases || {})[l] || [])]) {
        const k = norm(key);
        if (k && !keys.some(([a, b]) => a === k && b === l)) keys.push([k, l]);
      }
    }
    keys.sort((a, b) => b[0].length - a[0].length); // stable: longest first, then the vault's order
    let chosen = null;
    let rest = normalized;
    for (const [key, keyLanguage] of keys) {
      if (normalized === key) return titles(keyLanguage);
      if (normalized.startsWith(key + " ")) {
        chosen = keyLanguage;
        rest = normalized.slice(key.length + 1);
        break;
      }
    }
    const pool = [];
    for (const l of chosen ? [chosen] : languages) for (const s of byLanguage[l]) pool.push([l, s]);
    const exact = pool.filter(([, s]) => rest === norm(s.title) || rest === norm(s.id));
    if (exact.length) return show(...exact[0]);
    const partial = pool.filter(([, s]) => rest.length >= 2 && norm(s.title).includes(rest));
    if (partial.length === 1) return show(...partial[0]);
    if (chosen) return titles(chosen, partial.length ? null : asked);
    return menu(asked);
  }

  // --- @sys (Step 86): a port of skills.py's telemetry text - integers only, so every platform prints the same ----------

  const MEDIA_ACTIONS = ["media_pause", "media_play", "media_next", "media_previous", "open_spotify"];
  const FULL_UNITS = 1000000;
  const sysConfig = (reg) => byId("sys", reg).sys;
  const isSet = (v) => v !== null && v !== undefined;

  function sysText(key, language, reg, values) {
    let line = sysConfig(reg).texts[language === "ENGLISH" ? "ENGLISH" : "HEBREW"][key];
    for (const [k, v] of Object.entries(values || {})) line = line.split(`{${k}}`).join(String(v));
    return line;
  }

  function sysIntent(message, reg) {
    const cfg = sysConfig(reg);
    const padded = ` ${norm(message)} `;
    const hit = (key) => cfg.intents[key].some((p) => padded.includes(` ${norm(p)} `));
    for (const action of MEDIA_ACTIONS) if (hit(action)) return { action, metrics: [] };
    if (hit("status")) return { action: null, metrics: [...cfg.metrics] };
    const wanted = new Set(cfg.metrics.filter((m) => hit(m)));
    for (const [group, members] of Object.entries(cfg.groups)) if (hit(group)) members.forEach((m) => wanted.add(m)); // Step 88
    return { action: null, metrics: cfg.metrics.filter((m) => wanted.has(m)) };
  }

  function sysWanted(message, reg) {
    const intent = sysIntent(message, reg);
    return Boolean(intent.action || intent.metrics.length);
  }

  function batteryReading(battery) {
    if (!battery) return null;
    const { remaining, full, level, scale } = battery;
    if (isSet(remaining) && full) {
      const units = Math.floor((remaining * FULL_UNITS + Math.floor(full / 2)) / full);
      return { units: Math.max(0, Math.min(FULL_UNITS, units)), precise: true };
    }
    if (isSet(level) && scale) {
      const pct = Math.floor((level * 100 + Math.floor(scale / 2)) / scale);
      return { units: Math.max(0, Math.min(100, pct)) * 10000, precise: false };
    }
    return null;
  }

  function batteryParts(reading) {
    const units = reading.units;
    if (!reading.precise) return { whole: String(Math.floor((units + 5000) / 10000)), frac: "" };
    return { whole: String(Math.floor(units / 10000)), frac: "." + String(units % 10000).padStart(4, "0") };
  }

  function batteryText(reading) {
    const parts = batteryParts(reading);
    return `${parts.whole}${parts.frac}%`;
  }

  function signedUnits(delta, precise) {
    const sign = delta < 0 ? "-" : "+";
    const n = Math.abs(delta);
    if (!precise) return `${sign}${Math.floor((n + 5000) / 10000)}%`;
    return `${sign}${Math.floor(n / 10000)}.${String(n % 10000).padStart(4, "0")}%`;
  }

  function tenths(n, signed = false) {
    const sign = n < 0 ? "-" : signed ? "+" : "";
    const a = Math.abs(n);
    return `${sign}${Math.floor(a / 10)}.${a % 10}`;
  }

  function litSegments(units, reg) {
    const total = sysConfig(reg).segments;
    return Math.max(0, Math.min(total, Math.floor((units * total + FULL_UNITS / 2) / FULL_UNITS)));
  }

  function batteryLevel(units, charging, reg) {
    const cfg = sysConfig(reg);
    if (charging) return "charging";
    if (units < cfg.critical_pct * 10000) return "critical";
    if (units < cfg.low_pct * 10000) return "low";
    return "normal";
  }

  function batteryDelta(samples, now, reg, minutes) {
    const window_ = (isSet(minutes) ? minutes : sysConfig(reg).delta_minutes) * 60;
    const inside = samples.filter((x) => x[0] >= now - window_);
    if (inside.length < 2) return null;
    const first = inside[0];
    const last = inside[inside.length - 1];
    const temp = isSet(first[2]) && isSet(last[2]) ? last[2] - first[2] : null;
    return { units: last[1] - first[1], minutes: Math.max(1, Math.floor((Math.trunc(last[0] - first[0]) + 30) / 60)),
      temp_tenths: temp };
  }

  function keepSamples(samples, sample, reg) {
    const horizon = sample[0] - sysConfig(reg).history_minutes * 60;
    return samples.filter((x) => x[0] >= horizon).concat([sample]);
  }

  function formatUptime(seconds, language, reg) {
    const s = Math.max(0, Math.trunc(seconds));
    const days = Math.floor(s / 86400);
    const hours = Math.floor((s % 86400) / 3600);
    const minutes = Math.floor((s % 3600) / 60);
    const parts = [];
    if (days) parts.push(sysText("days", language, reg, { n: days }));
    if (days || hours) parts.push(sysText("hours", language, reg, { n: hours }));
    parts.push(sysText("minutes", language, reg, { n: minutes }));
    return parts.join(" ");
  }

  function trackText(media) {
    if (!media || !(media.title || "").trim()) return null;
    const artist = (media.artist || "").trim();
    return media.title.trim() + (artist ? ` · ${artist}` : "");
  }

  // --- Step 88: every metric a device exposes (a key present but null: "לא זמין בחומרה"; an absent key: no line) ----

  function groupDigits(n) {
    let digits = String(Math.abs(Math.trunc(n)));
    let out = "";
    while (digits.length > 3) {
      out = "," + digits.slice(-3) + out;
      digits = digits.slice(0, -3);
    }
    return (n < 0 ? "-" : "") + digits + out;
  }

  const joinParts = (parts) => parts.filter((p) => p).join(" · ");
  const nonEmpty = (list) => Array.isArray(list) && list.length > 0;
  const onOff = (value, language, reg) => (isSet(value) ? sysText(value ? "on" : "off", language, reg) : sysText("na_hw", language, reg));

  function nameList(names, language, reg) {
    const limit = sysConfig(reg).list_limit;
    let shown = names.slice(0, limit).map(String).join(", ");
    if (names.length > limit) shown += " " + sysText("more", language, reg, { n: names.length - limit });
    return shown;
  }

  const capacity = (value, unit) => (unit === "uAh" ? `${groupDigits(Math.floor(value / 1000))} mAh` : `${groupDigits(value)} ${unit}`);

  function batteryPower(battery, reading, language, reg) {
    const lines = [];
    const unit = battery.unit;
    if (unit && reading.precise) {
      const parts = [sysText("capacity", language, reg, { remaining: capacity(battery.remaining, unit), full: capacity(battery.full, unit) })];
      if (battery.design) {
        parts.push(sysText("design", language, reg, { value: capacity(battery.design, unit) }));
        parts.push(sysText("health_pct", language, reg, { value: tenths(Math.floor(battery.full * 1000 / battery.design)) }));
      }
      lines.push(joinParts(parts));
    }
    const rate = battery.rate_mw;
    const current = battery.current_ma;
    const parts = [
      rate ? sysText(rate > 0 ? "rate_charge" : "rate_discharge", language, reg, { value: groupDigits(Math.abs(rate)) }) : null,
      isSet(current) ? sysText("current", language, reg, { value: (current > 0 ? "+" : "") + groupDigits(current) }) : null,
      battery.source ? sysText(`source_${battery.source}`, language, reg) : null,
      battery.health ? sysText(`health_${battery.health}`, language, reg) : null,
      battery.technology ? sysText("technology", language, reg, { value: battery.technology }) : null,
      isSet(battery.cycles) ? sysText("cycles", language, reg, { value: groupDigits(battery.cycles) }) : null,
    ];
    if (parts.some((p) => p)) lines.push(joinParts(parts));
    return lines;
  }

  function cpuLines(snapshot, language, reg) {
    const lines = [];
    const physical = snapshot.cores_physical;
    const logical = snapshot.cores_logical;
    const cores = physical && logical ? sysText("cores_both", language, reg, { physical, logical })
      : logical || physical ? sysText("cores_one", language, reg, { n: logical || physical }) : null;
    const mhz = snapshot.cpu_mhz;
    const top = snapshot.cpu_max_mhz;
    const info = [snapshot.cpu_name, cores,
      mhz ? sysText("clock", language, reg, { value: groupDigits(mhz) }) : null,
      top ? sysText("clock_max", language, reg, { value: groupDigits(top) }) : null,
      snapshot.cpu_abi ? sysText("abi", language, reg, { value: snapshot.cpu_abi }) : null];
    if (info.some((p) => p)) lines.push(joinParts(info));
    if (nonEmpty(snapshot.per_core_tenths)) {
      lines.push(sysText("per_core", language, reg, { values: snapshot.per_core_tenths.map((t) => `${Math.floor((t + 5) / 10)}%`).join(" ") }));
    }
    if (nonEmpty(snapshot.cpu_freqs)) {
      lines.push(sysText("per_core_mhz", language, reg, {
        values: snapshot.cpu_freqs.map((f) => `${isSet(f[0]) ? f[0] : "?"}/${isSet(f[1]) ? f[1] : "?"}`).join(" ") }));
    }
    return lines;
  }

  function thermalLines(snapshot, language, reg) {
    const lines = [];
    if ("cpu_temp_tenths" in snapshot) {
      const t = snapshot.cpu_temp_tenths;
      lines.push(sysText("cpu_temp", language, reg, { value: isSet(t) ? `${tenths(t)}°C` : sysText("na_hw", language, reg) }));
    }
    if (nonEmpty(snapshot.thermal)) {
      const limit = sysConfig(reg).sensor_limit;
      lines.push(sysText("sensors", language, reg, { values: snapshot.thermal.slice(0, limit).map((z) => `${z[0]} ${tenths(z[1])}°C`).join(" · ") }));
    }
    if (snapshot.thermal_status) {
      lines.push(sysText("thermal_status", language, reg, { value: sysText(`thermal_${snapshot.thermal_status}`, language, reg) }));
    }
    return lines;
  }

  function gpuLines(snapshot, language, reg) {
    if (!("gpus" in snapshot)) return [];
    const gpus = snapshot.gpus || [];
    if (!gpus.length) return [sysText("gpu_none", language, reg)];
    return gpus.map((g) => joinParts([sysText("gpu", language, reg, { name: g.name || sysText("na", language, reg) }),
      g.vram ? sysText("vram", language, reg, { value: formatBytes(g.vram) }) : null,
      isSet(g.load_tenths) ? sysText("gpu_load", language, reg, { value: tenths(g.load_tenths) }) : null]));
  }

  function swapLines(snapshot, language, reg) {
    const total = snapshot.swap_total;
    if (!isSet(total)) return [];
    if (total <= 0) return [sysText("swap_none", language, reg)];
    const used = snapshot.swap_used || 0;
    return [sysText("swap", language, reg, { used: formatBytes(used), total: formatBytes(total), pct: Math.floor(used * 100 / total) })];
  }

  function diskLines(snapshot, language, reg) {
    const drives = snapshot.drives;
    if (!nonEmpty(drives)) {
      if (isSet(snapshot.disk_free) && snapshot.disk_total) {
        return [sysText("disk", language, reg, { free: formatBytes(snapshot.disk_free), total: formatBytes(snapshot.disk_total) })];
      }
      return [];
    }
    const lines = [];
    for (const d of drives) {
      if (!d.total) continue;
      const free = d.free || 0;
      const used = isSet(d.used) ? d.used : d.total - free;
      const name = d.name || "?";
      const label = name === "internal" || name === "external" ? sysText(`drive_${name}`, language, reg) : name;
      lines.push(sysText("drive", language, reg, { name: label, free: formatBytes(free), total: formatBytes(d.total),
        pct: Math.floor(used * 100 / d.total) }));
    }
    return lines;
  }

  function sysWifiLines(snapshot, language, reg) {  // the @sys "wifi" metric (Step 88); @wifi's wifiLines is separate
    if (!("wifi" in snapshot)) return [];
    const w = snapshot.wifi;
    if (!isSet(w)) return [sysText("wifi", language, reg, { state: sysText("na_hw", language, reg) })];
    let state;
    if (w.connected) state = w.ssid ? sysText("wifi_connected", language, reg, { ssid: w.ssid }) : sysText("wifi_hidden", language, reg);
    else if (isSet(w.enabled)) state = sysText(w.enabled ? "wifi_on" : "off", language, reg);
    else state = sysText("na_hw", language, reg);
    const lines = [sysText("wifi", language, reg, { state })];
    if (w.connected) {
      const signal = [isSet(w.signal_pct) ? sysText("signal", language, reg, { pct: w.signal_pct }) : null,
        isSet(w.rssi) ? sysText("rssi", language, reg, { value: w.rssi }) : null].filter((p) => p).join(" ");
      const parts = [signal,
        isSet(w.level) ? sysText("bars", language, reg, { level: w.level }) : null,
        w.link_mbps ? sysText("link", language, reg, { value: w.link_mbps }) : null,
        w.band ? sysText("band", language, reg, { value: w.band }) : null,
        w.channel ? sysText("channel", language, reg, { value: w.channel }) : null];
      if (parts.some((p) => p)) lines.push(joinParts(parts));
    }
    return lines;
  }

  function bluetoothLines(snapshot, language, reg) {
    if (!("bluetooth" in snapshot)) return [];
    const b = snapshot.bluetooth;
    if (!isSet(b)) return [sysText("bluetooth", language, reg, { state: sysText("na_hw", language, reg) })];
    let line = sysText("bluetooth", language, reg, { state: onOff(b.enabled, language, reg) });
    if (b.enabled) {
      const connected = b.connected;
      if (!isSet(connected)) {
        if (b.permission === false) line += " · " + sysText("bt_permission", language, reg);
      } else if (connected.length) {
        line += " · " + sysText("bt_connected", language, reg, { n: connected.length, names: nameList(connected, language, reg) });
      } else {
        line += " · " + sysText("bt_none", language, reg);
      }
    }
    const lines = [line];
    if (b.enabled && nonEmpty(b.paired)) lines.push(sysText("bt_paired", language, reg, { names: nameList(b.paired, language, reg) }));
    return lines;
  }

  function cellularLines(snapshot, language, reg) {
    if (!("cellular" in snapshot)) return [];
    const c = snapshot.cellular;
    if (!isSet(c)) return [sysText("cellular", language, reg, { state: sysText("na_hw", language, reg) })];
    if (c.service === false) return [sysText("cellular", language, reg, { state: sysText("cell_no_service", language, reg) })];
    const kind = c.type || sysText(c.permission === false ? "cell_unknown" : "na_hw", language, reg);
    return [sysText("cellular", language, reg, { state: joinParts([kind,
      isSet(c.level) ? sysText("cell_level", language, reg, { level: c.level }) : null, c.operator]) })];
  }

  function radiosLines(snapshot, language, reg) {
    const r = snapshot.radios || {};
    const parts = ["airplane", "nfc", "location"].filter((k) => k in r).map((k) => sysText(k, language, reg, { state: onOff(r[k], language, reg) }));
    return parts.length ? [joinParts(parts)] : [];
  }

  function displayLines(snapshot, language, reg) {
    if (!("display" in snapshot)) return [];
    const d = snapshot.display || {};
    const parts = [d.width && d.height ? sysText("resolution", language, reg, { w: d.width, h: d.height }) : null,
      d.refresh_hz ? sysText("refresh", language, reg, { value: d.refresh_hz }) : null];
    if ("brightness_pct" in d) {
      const b = d.brightness_pct;
      parts.push(!isSet(b) ? sysText("brightness_na", language, reg) : sysText("brightness", language, reg, { value: b })
        + (d.auto ? " " + sysText("auto_brightness", language, reg) : ""));
    }
    return [sysText("display", language, reg, { value: joinParts(parts) || sysText("na_hw", language, reg) })];
  }

  function audioLines(snapshot, language, reg) {
    if (!("audio" in snapshot)) return [];
    const a = snapshot.audio || {};
    const parts = [isSet(a.volume_pct) ? sysText("volume", language, reg, { value: a.volume_pct }) : null,
      a.muted ? sysText("muted", language, reg) : null,
      isSet(a.media_pct) ? sysText("media_vol", language, reg, { value: a.media_pct }) : null,
      isSet(a.ring_pct) ? sysText("ring_vol", language, reg, { value: a.ring_pct }) : null,
      a.ringer ? sysText(`ringer_${a.ringer}`, language, reg) : null,
      "dnd" in a ? sysText("dnd", language, reg, { state: onOff(a.dnd, language, reg) }) : null];
    return [sysText("audio", language, reg, { value: joinParts(parts) || sysText("na_hw", language, reg) })];
  }

  function deviceLines(snapshot, language, reg) {
    const hw = snapshot.hw || {};
    const lines = [];
    if (hw.name) lines.push(sysText("hw_model", language, reg, { value: hw.name }));
    if (hw.os) lines.push(joinParts([sysText("hw_os", language, reg, { value: hw.os }), hw.patch ? sysText("hw_patch", language, reg, { value: hw.patch }) : null]));
    if (hw.board || hw.bios) {
      lines.push(joinParts([hw.board ? sysText("hw_board", language, reg, { value: hw.board }) : null,
        hw.bios ? sysText("hw_bios", language, reg, { value: hw.bios }) : null]));
    }
    return lines;
  }

  const METRIC_LINES = { thermal: thermalLines, gpu: gpuLines, swap: swapLines, wifi: sysWifiLines, bluetooth: bluetoothLines,
    cellular: cellularLines, radios: radiosLines, display: displayLines, audio: audioLines, device: deviceLines };

  /** A HUD card's body: the lines of [metrics] alone, without the head, the web note and the privacy line. */
  function sysCardLines(snapshot, metrics, language, reg) {
    const lines = sysLines(snapshot, metrics, language, reg).slice(1, -1);
    return snapshot.device === "web" ? lines.slice(0, -1) : lines;
  }

  function batteryLines(snapshot, language, reg) {
    const battery = snapshot.battery;
    const reading = batteryReading(battery);
    if (reading === null) return [sysText("battery_none", language, reg)];
    const state = battery.charging ? (battery.fast ? "fast_charging" : "charging")
      : battery.plugged ? "plugged" : battery.plugged === false ? "discharging" : null;
    const lines = [sysText("battery", language, reg, { percent: batteryText(reading) })
      + (state ? ` · ${sysText(state, language, reg)}` : "")];
    const samples = snapshot.samples || [];
    const delta = batteryDelta(samples, snapshot.now || 0, reg);
    const long = batteryDelta(samples, snapshot.now || 0, reg, sysConfig(reg).delta_long_minutes);
    const details = [];
    if (isSet(battery.temp_tenths)) {
      let temp = sysText("temp", language, reg, { value: tenths(battery.temp_tenths) });
      if (delta && isSet(delta.temp_tenths)) temp += " " + sysText("temp_delta", language, reg, { delta: tenths(delta.temp_tenths, true) });
      if (long && isSet(long.temp_tenths) && (!delta || long.minutes > delta.minutes)) {
        temp += " " + sysText("temp_delta_long", language, reg, { minutes: long.minutes, delta: tenths(long.temp_tenths, true) });
      }
      details.push(temp);
    } else {
      details.push(sysText("temp_none", language, reg));
    }
    if (isSet(battery.voltage_mv)) details.push(sysText("voltage", language, reg, { value: battery.voltage_mv }));
    lines.push(details.join(" · "));
    lines.push(...batteryPower(battery, reading, language, reg));
    lines.push(delta ? sysText("delta", language, reg, { minutes: delta.minutes, delta: signedUnits(delta.units, reading.precise) })
      : sysText("delta_none", language, reg));
    lines.push(sysText(reading.precise ? "precise_note" : "integer_note", language, reg));
    return lines;
  }

  function sysLines(snapshot, metrics, language, reg) {
    const na = sysText("na", language, reg);
    const device = snapshot.device || "desktop";
    const lines = [sysText("head", language, reg, { device: sysText(`device_${device}`, language, reg) })];
    for (const metric of metrics) {
      if (metric === "battery") {
        lines.push(...batteryLines(snapshot, language, reg));
      } else if (metric === "cpu") {
        const cpu = snapshot.cpu_tenths;
        lines.push(sysText("cpu", language, reg, { value: isSet(cpu) ? tenths(cpu) : na }).split(`${na}%`).join(na));
        lines.push(...cpuLines(snapshot, language, reg));
      } else if (metric === "ram") {
        const used = snapshot.ram_used;
        const total = snapshot.ram_total;
        if (isSet(used) && total) {
          let line = sysText("ram", language, reg, { used: formatBytes(used), total: formatBytes(total), pct: Math.floor(used * 100 / total) });
          if (isSet(snapshot.ram_free)) line += " · " + sysText("ram_free", language, reg, { free: formatBytes(snapshot.ram_free) });
          if (snapshot.ram_low) line += " · " + sysText("ram_low", language, reg);
          lines.push(line);
        }
      } else if (metric === "disk") {
        lines.push(...diskLines(snapshot, language, reg));
      } else if (metric === "network") {
        if (isSet(snapshot.network)) {
          const online = snapshot.online;
          lines.push(joinParts([sysText("network", language, reg, { type: sysText(`net_${snapshot.network}`, language, reg) }),
            snapshot.adapter, isSet(online) ? sysText(online ? "online_yes" : "online_no", language, reg) : null]));
        }
      } else if (metric === "ip") {
        if ("ip" in snapshot) {
          if (snapshot.ip) {
            const shown = snapshot.ip + (isSet(snapshot.prefix) ? `/${snapshot.prefix}` : "");
            lines.push(joinParts([sysText("ip", language, reg, { ip: shown }),
              snapshot.gateway ? sysText("gateway", language, reg, { value: snapshot.gateway }) : null]));
          } else {
            lines.push(sysText("ip_none", language, reg));
          }
          if (snapshot.ipv6) lines.push(sysText("ipv6", language, reg, { ip: snapshot.ipv6 }));
        }
      } else if (metric === "uptime") {
        if (isSet(snapshot.uptime_s)) lines.push(sysText("uptime", language, reg, { value: formatUptime(snapshot.uptime_s, language, reg) }));
      } else if (METRIC_LINES[metric]) {
        lines.push(...METRIC_LINES[metric](snapshot, language, reg));
      }
    }
    if (device === "web") lines.push(sysText("web_note", language, reg));
    lines.push(sysText("privacy", language, reg));
    return lines;
  }

  function sysAnswer(query, language, snapshot, mediaResult, reg) {
    const intent = sysIntent(query, reg);
    const action = intent.action;
    if (action !== null) {
      let lines;
      if (snapshot.device === "web" && action !== "open_spotify") {
        lines = [sysText("media_web", language, reg)];
      } else if (isSet(mediaResult) && !mediaResult.ok) {
        lines = [sysText("media_failed", language, reg, { reason: mediaResult.reason || "?" })];
      } else {
        lines = [sysText(action, language, reg)];
        const track = trackText(snapshot.media);
        if (track) lines.push(sysText("now_playing", language, reg, { track }));
      }
      return { text: lines.join("\n"), sources: [], action };
    }
    const metrics = intent.metrics.length ? intent.metrics : [...sysConfig(reg).metrics];
    return { text: sysLines(snapshot, metrics, language, reg).join("\n"), sources: [], action: null };
  }

  // --- @wifi (Step 91): passive Wi-Fi & network - a port of skills.py's wifi_* (the shared "wifi" cases pin it) --------

  const wifiConfig = (reg) => byId("wifi", reg).wifi;

  function wifiText(key, language, reg, values) {
    let line = wifiConfig(reg).texts[language === "ENGLISH" ? "ENGLISH" : "HEBREW"][key];
    for (const [k, v] of Object.entries(values || {})) line = line.split(`{${k}}`).join(String(v));
    return line;
  }

  function wifiIntent(message, reg) {
    const cfg = wifiConfig(reg);
    const padded = ` ${norm(message)} `;
    const hit = (key) => cfg.intents[key].some((p) => padded.includes(` ${norm(p)} `));
    if (hit("status")) return { metrics: [...cfg.metrics] };
    return { metrics: cfg.metrics.filter((m) => hit(m)) };
  }

  function wifiWanted(message, reg) {
    return wifiIntent(message, reg).metrics.length > 0;
  }

  function signalBars(dbm, reg) {
    if (!isSet(dbm)) return 0;
    for (const [threshold, bars] of wifiConfig(reg).signal_bars) if (Math.trunc(dbm) >= threshold) return bars;
    return 0;
  }

  function signalLevel(dbm, reg) {
    if (!isSet(dbm)) return "weak";
    for (const [threshold, level] of wifiConfig(reg).signal_levels) if (Math.trunc(dbm) >= threshold) return level;
    return "weak";
  }

  function signalPctFromDbm(dbm) {
    if (!isSet(dbm)) return null;
    return Math.max(0, Math.min(100, 2 * (Math.trunc(dbm) + 100)));
  }

  function macClean(mac) {
    return String(mac || "").toUpperCase().split("").filter((c) => "0123456789ABCDEF".includes(c)).join("");
  }

  function ouiVendor(mac, reg) {
    const hex = macClean(mac);
    if (hex.length < 6) return null;
    return wifiConfig(reg).oui[hex.slice(0, 6)] || null;
  }

  function maskSecret(secret, reg) {
    const cfg = wifiConfig(reg);
    return secret ? cfg.mask_char.repeat(cfg.mask_len) : "";
  }

  const rssiWeight = (dbm) => (isSet(dbm) ? Math.max(0, Math.trunc(dbm) + 100) : 10);

  function channelScores(networks, band, reg) {
    const cfg = wifiConfig(reg);
    let candidates = band === "2.4" ? cfg.channels_24 : cfg[`channels_${band.replace(".", "")}`];
    if (!candidates) {
      candidates = [...new Set(networks.filter((n) => n.band === band && n.channel).map((n) => Math.trunc(n.channel)))].sort((a, b) => a - b);
    }
    const here = networks.filter((n) => n.band === band && n.channel);
    const scores = {};
    for (const c of candidates) {
      scores[c] = here.filter((n) => (band === "2.4" ? Math.abs(Math.trunc(n.channel) - c) <= 4 : Math.trunc(n.channel) === c))
        .reduce((s, n) => s + rssiWeight(n.rssi_dbm), 0);
    }
    return scores;
  }

  function bestChannel(networks, band, reg) {
    const scores = channelScores(networks, band, reg);
    const channels = Object.keys(scores).map(Number);
    if (!channels.length) return null;
    channels.sort((a, b) => (scores[a] - scores[b]) || (a - b));
    return channels[0];
  }

  function evilTwins(networks) {
    const bySsid = {};
    for (const n of networks) {
      const ssid = (n.ssid || "").trim();
      if (ssid) (bySsid[ssid] = bySsid[ssid] || []).push(n);
    }
    const twins = [];
    for (const [ssid, group] of Object.entries(bySsid)) {
      const bssids = new Set(group.filter((n) => n.bssid).map((n) => macClean(n.bssid)));
      const opens = group.map((n) => Boolean(n.open));
      if ((opens.some(Boolean) && bssids.size >= 2) || (opens.some(Boolean) && !opens.every(Boolean))) twins.push(ssid);
    }
    return twins.sort();
  }

  function savedBySsid(saved) {
    const index = {};
    for (const p of saved || []) {
      const ssid = (p.ssid || "").trim();
      if (ssid) index[ssid] = p;
    }
    return index;
  }

  function crossMatch(scan, saved) {
    const index = savedBySsid(saved);
    return scan.map((n) => {
      const profile = index[(n.ssid || "").trim()];
      return { ...n, known: Boolean(profile), password: profile ? (profile.password ?? null) : null };
    });
  }

  function wifiObservation(net, nowUtc, lat = null, lon = null, geoSource = null) {
    const band = net.band;
    let channel = net.channel;
    let freq = isSet(net.frequency_mhz) ? net.frequency_mhz : null;
    if (freq === null && band && channel) {
      channel = Math.trunc(channel);
      if (band === "2.4") freq = channel < 14 ? 2407 + channel * 5 : 2484;
      else if (band === "5") freq = 5000 + channel * 5;
      else if (band === "6") freq = 5950 + channel * 5;
    }
    return { bssid: macClean(net.bssid) || null, ssid: (net.ssid || "").trim() || null,
      rssi_dbm: isSet(net.rssi_dbm) ? net.rssi_dbm : null, frequency_mhz: freq, band: band || null,
      security: net.security || (net.open ? "open" : null), first_seen_utc: nowUtc, last_seen_utc: nowUtc,
      lat, lon, geo_source: geoSource };
  }

  function mergeObservations(existing, networks, nowUtc, lat = null, lon = null, geoSource = null) {
    const index = {};
    for (const rec of existing) if (rec.bssid) index[rec.bssid] = rec;
    for (const net of networks) {
      const bssid = macClean(net.bssid) || null;
      if (bssid === null) continue;
      const fresh = wifiObservation(net, nowUtc, lat, lon, geoSource);
      const old = index[bssid];
      if (!old) {
        existing.push(fresh);
        index[bssid] = fresh;
      } else {
        old.last_seen_utc = nowUtc;
        old.rssi_dbm = fresh.rssi_dbm;
        old.security = fresh.security || old.security;
        if (lat !== null) { old.lat = lat; old.lon = lon; old.geo_source = geoSource; }
      }
    }
    return existing;
  }

  function activeLines(snapshot, language, reg) {
    const a = snapshot.active;
    if (!a) return [wifiText("disconnected", language, reg)];
    let pct = isSet(a.signal_pct) ? a.signal_pct : signalPctFromDbm(a.rssi_dbm);
    const lines = [wifiText("connected", language, reg, { ssid: a.ssid || wifiText("hidden_ssid", language, reg),
      band: a.band || "?", channel: isSet(a.channel) ? a.channel : "?", signal: isSet(pct) ? pct : "?",
      rssi: isSet(a.rssi_dbm) ? a.rssi_dbm : "?" })];
    if (a.auth || a.cipher) lines.push(wifiText("security", language, reg, { auth: a.auth || "?", cipher: a.cipher || "?" }));
    if ("password" in a) lines.push(a.password ? wifiText("password", language, reg, { password: a.password }) : wifiText("password_none", language, reg));
    if (a.phy) lines.push(wifiText("phy", language, reg, { value: a.phy }));
    if (isSet(a.rx_mbps) && isSet(a.tx_mbps)) lines.push(wifiText("rates", language, reg, { rx: a.rx_mbps, tx: a.tx_mbps }));
    if (a.ip) lines.push(wifiText("ipline", language, reg, { ip: a.ip }));
    const tail = [];
    if (a.gateway) tail.push(wifiText("gateway", language, reg, { gateway: a.gateway }));
    if (a.dns) {
      const dns = Array.isArray(a.dns) ? a.dns.join(", ") : a.dns;
      if (dns) tail.push(wifiText("dns", language, reg, { value: dns }));
    }
    if (tail.length) lines.push(tail.join(" · "));
    return lines;
  }

  function savedLines(snapshot, language, reg) {
    const saved = snapshot.saved;
    if (!saved || !saved.length) return [wifiText("saved_empty", language, reg)];
    const limit = wifiConfig(reg).list_limit;
    const lines = [wifiText("saved_head", language, reg, { n: saved.length })];
    for (const p of saved.slice(0, limit)) {
      const password = p.password || wifiText("saved_none_pw", language, reg);
      lines.push(wifiText("saved_row", language, reg, { ssid: p.ssid || "?", password, auth: p.auth || "?" }));
    }
    if (saved.length > limit) lines.push(wifiText("more", language, reg, { n: saved.length - limit }));
    return lines;
  }

  function scanLines(snapshot, language, reg) {
    const scan = crossMatch(snapshot.scan || [], snapshot.saved || []);
    if (!scan.length) return [wifiText("scan_empty", language, reg)];
    const limit = wifiConfig(reg).list_limit;
    const ordered = [...scan].sort((a, b) => (isSet(b.rssi_dbm) ? b.rssi_dbm : -999) - (isSet(a.rssi_dbm) ? a.rssi_dbm : -999));
    const lines = [wifiText("scan_head", language, reg, { n: scan.length })];
    for (const n of ordered.slice(0, limit)) {
      let pct = isSet(n.signal_pct) ? n.signal_pct : signalPctFromDbm(n.rssi_dbm);
      const security = n.open ? wifiText("open_net", language, reg) : (n.security || wifiText("secured_net", language, reg));
      const key = n.known ? "scan_row_known" : "scan_row";
      lines.push(wifiText(key, language, reg, { ssid: n.ssid || wifiText("hidden_ssid", language, reg),
        band: n.band || "?", channel: isSet(n.channel) ? n.channel : "?", signal: isSet(pct) ? pct : "?",
        rssi: isSet(n.rssi_dbm) ? n.rssi_dbm : "?", security }));
    }
    for (const band of ["2.4", "5", "6"]) {
      const channel = bestChannel(scan, band, reg);
      if (channel !== null && scan.some((n) => n.band === band)) lines.push(wifiText("best_channel", language, reg, { band, channel }));
    }
    const twins = evilTwins(scan);
    if (twins.length) lines.push(wifiText("evil_twin", language, reg, { names: twins.join(", ") }));
    return lines;
  }

  function devicesLines(snapshot, language, reg) {
    const devices = snapshot.devices;
    if (!devices || !devices.length) return [wifiText("devices_empty", language, reg)];
    const limit = wifiConfig(reg).device_limit;
    const lines = [wifiText("devices_head", language, reg, { n: devices.length })];
    for (const d of devices.slice(0, limit)) {
      const vendor = d.vendor || ouiVendor(d.mac, reg) || wifiText("device_unknown_vendor", language, reg);
      lines.push(wifiText("device_row", language, reg, { ip: d.ip || "?", vendor, host: d.hostname || "" }).replace(/\s+$/, ""));
    }
    return lines;
  }

  const WIFI_METRIC_LINES = { active: activeLines, saved: savedLines, scan: scanLines, devices: devicesLines };

  function wifiLines(snapshot, metrics, language, reg) {
    const device = snapshot.device || "desktop";
    const lines = [wifiText("head", language, reg, { device: wifiText(`device_${device}`, language, reg) })];
    for (const metric of metrics) if (WIFI_METRIC_LINES[metric]) lines.push(...WIFI_METRIC_LINES[metric](snapshot, language, reg));
    lines.push(wifiText("passive_note", language, reg));
    lines.push(wifiText("privacy", language, reg));
    return lines;
  }

  function wifiCardLines(snapshot, metrics, language, reg) {
    return wifiLines(snapshot, metrics, language, reg).slice(1, -2);
  }

  function wifiAnswer(query, language, snapshot, reg) {
    if (snapshot.device === "web") {
      return { text: wifiText("head", language, reg, { device: wifiText("device_web", language, reg) }) + "\n"
        + wifiText("web_note", language, reg), sources: [], action: null };
    }
    const metrics = wifiIntent(query, reg).metrics.length ? wifiIntent(query, reg).metrics : [...wifiConfig(reg).metrics];
    return { text: wifiLines(snapshot, metrics, language, reg).join("\n"), sources: [], action: null };
  }

  // --- @modes (Step 92): Flash-Light / Flash - a port of skills.py's mode & flash_* (the "modes" cases pin it) --------

  const MODES = ["flash_light", "flash"];
  const modesConfig = (reg) => (reg || registry()).modes;

  function modeText(key, language, reg, values) {
    let line = modesConfig(reg).texts[language === "ENGLISH" ? "ENGLISH" : "HEBREW"][key];
    for (const [k, v] of Object.entries(values || {})) line = line.split(`{${k}}`).join(String(v));
    return line;
  }

  function normalizeMode(mode) {
    return MODES.includes(mode) ? mode : "flash_light";
  }

  function modeLabel(modeId, language, reg) {
    return modeText(`label_${normalizeMode(modeId)}`, language, reg);
  }

  function flashClauses(message, reg) {
    const cfg = modesConfig(reg);
    let segments = [String(message || "").replace(/\r/g, "")];
    for (const connector of autonomyConfig(reg).connectors.concat(cfg.clause_marks)) segments = splitOn(segments, connector);
    return segments.map((s) => s.replace(/^[\s,.;?!،]+|[\s,.;?!،]+$/g, "")).filter((s) => s).slice(0, cfg.max_clauses);
  }

  function isQuestion(clause, reg) {
    if (clause.includes("?") || clause.includes("؟")) return true;
    const words = norm(clause).split(" ").filter(Boolean);
    if (!words.length) return false;
    const starters = new Set();
    for (const lang of ["HEBREW", "ENGLISH"]) for (const w of modesConfig(reg).question_words[lang]) starters.add(norm(w));
    return starters.has(words[0]);
  }

  function flashPlan(message, reg) {
    const clauses = flashClauses(message, reg);
    const tasks = [];
    const seen = new Set();
    const add = (skill, query) => { if (!seen.has(skill)) { seen.add(skill); tasks.push({ skill, query }); } };
    const phone = byId("phone", reg);
    const vaultSkill = byId("vault", reg);
    for (const clause of clauses) {
      const normalized = norm(clause);
      let matched = false;
      if (byId("sys", reg) && sysWanted(clause, reg)) { add("sys", clause); matched = true; }
      if (byId("wifi", reg) && wifiWanted(clause, reg)) { add("wifi", clause); matched = true; }
      if (byId("calc", reg) && (Calc.auto(clause, calcConfig(reg)) || tutorModules(clause, reg).length)) { add("calc", clause); matched = true; }
      if (phone && phoneAuto(clause, normalized, phone)) { add("phone", clause); matched = true; }
      if (byId("translate", reg)) {
        const request = translateRequest(clause, reg);
        if (request.command && request.text) { add("translate", clause); matched = true; }
      }
      if (vaultSkill && vaultSkill.auto_triggers.some((t) => normalized.includes(norm(t)))) { add("vault", clause); matched = true; }
      if (!matched && isQuestion(clause, reg)) add("knowledge", clause);
    }
    return { tasks };
  }

  function flashEngages(plan) {
    const t = plan.tasks;
    return t.length >= 2 || (t.length === 1 && t[0].skill === "knowledge");
  }

  function skillLabel(skillId, language, reg) {
    if (skillId === "knowledge") return modeText("knowledge_label", language, reg);
    if (skillId === "chat") return modeText("chat_label", language, reg);
    const sk = byId(skillId, reg);
    return sk ? `${sk.icon} ${name(sk, language)}` : skillId;
  }

  function flashSynthesize(results, language, reg) {
    const kept = results.filter((r) => (r.text || "").trim());
    if (!kept.length) return modeText("knowledge_none", language, reg);
    const many = kept.length > 1;
    const lines = [modeText(many ? "intro" : "intro_single", language, reg)];
    kept.forEach((r, idx) => {
      const label = skillLabel(r.skill, language, reg);
      const header = many ? `${idx + 1}. ${label}` : label;
      lines.push(`\n${header}\n${r.text.trim()}`);
    });
    lines.push("\n" + (many ? modeText("synth_note", language, reg, { n: kept.length }) : modeText("synth_note_one", language, reg)));
    return lines.join("\n").trim();
  }

  /**
   * Step 99: which device this page runs on. "android" only when a native Floma bridge (window.FlomaAndroid) can
   * really read the radio and the hardware; a plain Android browser is "android_browser" (still the browser's limits,
   * plus a pointer to the Android app); anything else is "web". Pure, so the checks can pass a fake environment.
   */
  function webPlatform(env) {
    const e = env || {};
    const bridge = e.bridge;
    if (bridge && typeof bridge.getWifiInfo === "function" && typeof bridge.getSystemTelemetry === "function") return "android";
    if (/\bAndroid\b/i.test(String(e.userAgent || ""))) return "android_browser";
    return "web";
  }

  /** Step 99: a snapshot from the native bridge (a JSON string), or null when it is missing or unreadable. */
  function bridgeSnapshot(bridge, method) {
    try {
      if (!bridge || typeof bridge[method] !== "function") return null;
      const snap = JSON.parse(bridge[method]());
      return snap && typeof snap === "object" ? Object.assign(snap, { device: "android" }) : null;
    } catch (_) {
      return null;
    }
  }

  window.FlomaSkills = {
    norm, variants, levenshtein, analyze, search, reply, resolve, answer, activatedText, mentionMatches, mentionToken,
    modesConfig, modeText, normalizeMode, modeLabel, flashClauses, flashPlan, flashEngages, flashSynthesize, skillLabel,
    findNumber, phoneInfo, phoneMatches, translateRequest, translateCaption, translateText, textLanguage,
    calcAnswer, calcText, calcConfig, tutorModules, tutorWanted, tutorNotation, tutorRequest, tutorCaption, tutorText, tutorConfig,
    tutorSocratic, reasoningPlan, reasoningCaption, reasoningConfig, courseIds, lessonChip,
    autonomyConfig, autonomyText, planTasks, extractFacts, factsForTask, formatBytes, storageMeter, storageLines,
    calcFmt: Calc.fmt, calcCheck: Calc.check, calcRun: Calc.run, urlKey, exactMatches,
    codeAnswer, codeText, answersOnActivate,
    sysConfig, sysText, sysIntent, sysWanted, batteryReading, batteryParts, batteryText, signedUnits, tenths, litSegments,
    batteryLevel, batteryDelta, keepSamples, formatUptime, trackText, sysLines, sysAnswer, sysCardLines, groupDigits,
    wifiConfig, wifiText, wifiIntent, wifiWanted, signalBars, signalLevel, signalPctFromDbm, macClean, ouiVendor,
    maskSecret, channelScores, bestChannel, evilTwins, crossMatch, wifiObservation, mergeObservations, wifiLines,
    wifiCardLines, wifiAnswer, webPlatform, bridgeSnapshot,
    skills, byId, name, description, text, vault: vaultData,
  };
})();
