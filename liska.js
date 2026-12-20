// The playable Liska at the top of the page, the theme button and the install box.
{
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;

  // Theme: the fox at night, or on the snow.
  const theme = $("theme");
  const paint = () => {
    const snow = root.dataset.theme === "light";
    theme.textContent = snow ? "Night theme" : "Snow theme";
    theme.setAttribute("aria-pressed", snow);
    document.querySelector("meta[name=theme-color]").content = snow ? "#f6f6f5" : "#181818";
  };
  theme.onclick = () => {
    root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
    try { localStorage.setItem("liska-theme", root.dataset.theme); } catch {}
    paint();
  };
  paint();

  // ---- The playable Liska ----
  // It draws what Liska draws, cell by cell and in Liska's colours: the same frames,
  // names, circles, rounding and places to drop a window. tests/test_site.py holds it
  // against screens of the real program. The shell, the agent and the files are pretend.
  const term = $("term"), screen = $("screen"), hits = $("hits"), told = $("told");
  const stage = document.querySelector(".stage");
  const CW = 9, CH = 18, SIDE = 28, STRIP = 4, PHONE = 64, NARROW = 90, EDGE = .25;
  const f32 = Math.fround;
  const split = (dir, at, a, b) => ({ dir, at: f32(at), a, b });
  // The windows as Liska lays them out when the file manager and the viewer open beside the shell.
  const RATIOS = [0.59782606, 0.43636364, 0.5];
  const wide = (r = RATIOS) => split("h", r[0], split("h", r[1], split("v", r[2], "bash", "claude"), "files"), "view");
  const tall = () => split("v", .27, "claude", split("v", .36, "files", split("v", .56, "view", "bash")));

  const ICON = { blocked: "●", working: "◐", done: "◉", idle: "○" };
  const COLOUR = { blocked: "red", working: "yellow", done: "teal", idle: "green" };
  const URGENT = ["blocked", "done", "working", "idle"];

  let cols = 120, rows = 30, cells = [], marks = [], S, timer, cursor = true;
  const fresh = (tree) => ({ tree, focus: "files", agent: "working", say: "think", fold: false, pick: 0, drag: null });

  // Cells.
  const clear = () => { cells = Array.from({ length: cols * rows }, () => ({ c: " ", f: "tf", b: "tb", B: 0, U: 0 })); };
  const put = (x, y, text, f, b, B = 0, U = 0) => {
    for (const c of text) {
      if (x >= 0 && x < cols && y >= 0 && y < rows) Object.assign(cells[y * cols + x], { c, f, b, B, U });
      x++;
    }
    return x;
  };
  const fill = (x, y, w, h, f, b) => { for (let j = y; j < y + h; j++) put(x, j, " ".repeat(Math.max(0, w)), f, b); };
  const frame = (x, y, w, h, f, b) => {
    if (w < 2 || h < 2) return;
    for (let i = x + 1; i < x + w - 1; i++) { put(i, y, "─", f, b); put(i, y + h - 1, "─", f, b); }
    for (let j = y + 1; j < y + h - 1; j++) { put(x, j, "│", f, b); put(x + w - 1, j, "│", f, b); }
    put(x, y, "╭", f, b); put(x + w - 1, y, "╮", f, b); put(x, y + h - 1, "╰", f, b); put(x + w - 1, y + h - 1, "╯", f, b);
  };
  const mark = (m) => marks.push(m);

  // Styled text: one { c, f, B, U } for every cell.
  const T = (text, f = "text", B = 0, U = 0) => [...text].map((c) => ({ c, f, B, U }));
  const putRich = (x, y, rich, b, width = Infinity) => rich.slice(0, width).forEach((r, i) => put(x + i, y, r.c, r.f, b, r.B, r.U));
  // Cut at any cell, as a terminal does.
  const chop = (rich, width) => {
    const out = [];
    for (let i = 0; i < rich.length || !out.length; i += width) out.push(rich.slice(i, i + width));
    return out;
  };
  // Words stay whole unless they are longer than a line.
  const wrap = (rich, width, indent = 0) => {
    const words = [];
    for (const r of rich) {
      const space = r.c === " ", last = words[words.length - 1];
      if (last && last.space === space) last.cells.push(r); else words.push({ space, cells: [r] });
    }
    const lines = [];
    let line = [];
    const room = () => width - (lines.length ? indent : 0);
    const flush = () => { lines.push(line); line = []; };
    for (const { space, cells: word } of words) {
      if (line.length + word.length <= room()) { if (!(space && !line.length && lines.length)) line.push(...word); continue; }
      if (space) { flush(); continue; }
      if (line.length) flush();
      for (const piece of chop(word, room())) { if (line.length) flush(); line.push(...piece); }
    }
    if (line.length || !lines.length) flush();
    return lines.map((l, i) => (i && indent ? [...T(" ".repeat(indent)), ...l] : l));
  };

  // Markdown, as Liska's viewer shows it: the subset that the pretend README needs.
  const inline = (text, f = "text", B = 0) => {
    const out = [];
    let bold = B;
    for (let i = 0; i < text.length;) {
      if (text.startsWith("**", i)) { bold = bold === B ? 1 : B; i += 2; continue; }
      const code = text[i] === "`" && text.indexOf("`", i + 1);
      if (code > i) { out.push(...T(text.slice(i + 1, code), "green", bold)); i = code + 1; continue; }
      const link = text[i] === "[" && /^\[([^\]]*)\]\([^)]*\)/.exec(text.slice(i));
      if (link) { out.push(...T(link[1], "accent", bold, 1)); i += link[0].length; continue; }
      out.push(...T(text[i], f, bold)); i++;
    }
    return out;
  };
  const PYTHON = /("[^"]*")|(\d+)|([A-Za-z_]\w*)|(.)/g;
  const python = (line) => {
    const out = [];
    for (const m of line.matchAll(PYTHON)) {
      const before = line[m.index - 1], after = line[m.index + m[0].length];
      const f = m[1] ? "string" : m[2] ? "number" : m[3] ? (before === "." ? "method" : after === "." ? "ident" : "text") : "text";
      out.push(...T(m[0], f));
    }
    return out;
  };
  const table = (rows_, room) => {
    const cellsOf = rows_.map((r, i) => r.map((c) => (i ? inline(c) : inline(c, "text", 1))));
    const n = cellsOf[0].length;
    const natural = [...Array(n)].map((_, k) => Math.max(...cellsOf.map((r) => r[k].length)) + 2);
    const space = room - (n + 1);
    let widths = natural;
    if (natural.reduce((a, b) => a + b, 0) > space) {
      const share = space / n, kept = natural.map((w) => w <= share);
      const left = space - natural.reduce((a, w, k) => a + (kept[k] ? w : 0), 0), shared = kept.filter((k) => !k).length;
      let given = 0, last = kept.lastIndexOf(false);
      widths = natural.map((w, k) => { if (kept[k]) return w; const v = k === last ? left - given : Math.floor(left / shared); given += v; return v; });
    }
    const line = (l, m, r) => [...T(l, "overlay0"), ...widths.flatMap((w, k) => [...T("─".repeat(w), "overlay0"), ...(k < n - 1 ? T(m, "overlay0") : [])]), ...T(r, "overlay0")];
    const out = [line("╭", "┬", "╮")];
    cellsOf.forEach((r, i) => {
      const parts = r.map((c, k) => wrap(c, widths[k] - 2));
      for (let j = 0; j < Math.max(...parts.map((p) => p.length)); j++) {
        out.push([...T("│", "overlay0"), ...parts.flatMap((p, k) => {
          const text = p[j] || [];
          return [...T(" "), ...text, ...T(" ".repeat(widths[k] - 1 - text.length)), ...T("│", "overlay0")];
        })]);
      }
      if (!i) out.push(line("├", "┼", "┤"));
    });
    out.push(line("╰", "┴", "╯"));
    return out;
  };
  const markdown = (source, width, room) => {
    const lines = source.replace(/\n+$/, "").split("\n"), blocks = [];
    for (let i = 0; i < lines.length;) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (line.startsWith("```")) {
        const code = [];
        for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i]);
        i++;
        blocks.push(code.flatMap((c) => chop(python(c), width - 3).map((piece) => [...T("┊ ", "overlay0"), ...piece])));
      } else if (line.startsWith("|")) {
        const rows_ = [];
        for (; i < lines.length && lines[i].startsWith("|"); i++) if (!/^\|[-| ]+\|$/.test(lines[i])) rows_.push(lines[i].slice(1, -1).split("|").map((c) => c.trim()));
        blocks.push(table(rows_, room));
      } else if (line.startsWith("- ")) {
        const items = [];
        for (; i < lines.length && lines[i].startsWith("- "); i++) items.push(...wrap([...T("• ", "accent"), ...inline(lines[i].slice(2))], width, 2));
        blocks.push(items);
      } else if (line.startsWith("#")) {
        const [, hashes, text] = /^(#+) (.*)/.exec(line);
        blocks.push(wrap([...T(hashes, "overlay0"), ...T(" "), ...inline(text, "accent", 1)], width));
        i++;
      } else {
        const text = [];
        for (; i < lines.length && lines[i].trim() && !/^(#|- |\||```)/.test(lines[i]); i++) text.push(lines[i]);
        blocks.push(wrap(inline(text.join(" ")), width));
      }
    }
    return [[], ...blocks.flatMap((b, k) => (k ? [[], ...b] : b))];
  };

  const README = "# Den\n\nA to-do list for foxes, **in one file**.\n\n| Command | Does |\n|---|---|\n| `add` | Remember something |\n| `done` | Forget it again |\n\n```python\nden.add(\"count the hens\")\nden.done(1)\n```\n\n- No cloud\n- No account\n- See [notes](notes.md)\n";
  const FILES = [["up", "↑ .."], ["dir", "▶ /.git"], ["yellow", "den.py"], ["green", "ideas.md"], ["text", "notes.md"], ["text", "README.md"], ["text", "test_den.py"]];
  const BASH = [
    T("$ git status --short", "tf"), [...T(" ", "tf"), ...T("M", "a1"), ...T(" den.py", "tf")], [...T("??", "a1"), ...T(" ideas.md", "tf")],
    T("$ python3 test_den.py", "tf"), T("..", "tf"), T("-".repeat(70), "tf"), T("Ran 2 tests in 0.000s", "tf"), [], T("OK", "tf"), T("$ ", "tf"),
  ];
  const FILES_HINT = "enter open · f3 preview · f5 copy · f6 move · f8 delete · f2 rename · f7 new folder · q quit · ? help";
  const VIEW_HINT = "ctrl+f find · q quit · ? help";
  const ASK = "make done() safe on an empty den";
  const SAY = {
    think: ["* Thinking… (3s · esc to interrupt)"],
    ask: ["done() crashes when the den is empty. Return nothing instead?", "", "❯ 1. Yes", "  2. No"],
    yes: ["* Changing den.py… (esc to interrupt)"], no: ["* Leaving it as it is… (esc to interrupt)"],
    yesdone: ["Done. An empty den is fine now.", "", "> "], nodone: ["Done. Nothing was changed.", "", "> "],
  };

  // Where the panel, the tabs and the windows go: Liska's own rules for these widths.
  const mode = () => (cols <= PHONE ? "phone" : cols < NARROW ? "strip" : "side");
  const paneArea = () => ({ side: { x: SIDE, y: 1, w: cols - SIDE, h: rows - 1 }, strip: { x: STRIP, y: 1, w: cols - STRIP, h: rows - 1 }, phone: { x: 0, y: 2, w: cols, h: rows - 2 } }[mode()]);
  // The first part of a split takes round(size × ratio) cells, the second the rest.
  const rects = (node, r, out = {}) => {
    if (typeof node === "string") { out[node] = r; return out; }
    const across = node.dir === "h", size = across ? r.w : r.h, first = Math.round(f32(size * node.at));
    const a = across ? { ...r, w: first } : { ...r, h: first }, b = across ? { ...r, x: r.x + first, w: r.w - first } : { ...r, y: r.y + first, h: r.h - first };
    rects(node.a, a, out); rects(node.b, b, out);
    return out;
  };
  const leaves = (node) => (typeof node === "string" ? [node] : [...leaves(node.a), ...leaves(node.b)]);
  const without = (node, name) => {
    if (typeof node === "string") return node === name ? null : node;
    const a = without(node.a, name), b = without(node.b, name);
    return a && b ? { ...node, a, b } : a || b;
  };
  const change = (node, name, to) => (typeof node === "string" ? (node === name ? to : node) : { ...node, a: change(node.a, name, to), b: change(node.b, name, to) });

  // Drawing, in Liska's order: the panel or the header, the tabs, the windows, a window being dragged.
  const draw = () => {
    clear(); marks = [];
    const m = mode();
    if (m === "side") sidebar(); else if (m === "strip") strip(); else header();
    if (m !== "phone") tabBar(m === "side" ? SIDE : STRIP);
    const all = rects(S.tree, paneArea());
    for (const [name, r] of Object.entries(all)) pane(name, r);
    if (S.drag && S.drag.target) dropArea(S.drag);
    render();
  };

  const sidebar = () => {
    const waiting = S.agent === "blocked";
    fill(0, 0, SIDE, rows, "text", "panel");
    frame(0, 0, SIDE, rows, "border", "panel");
    if (waiting) {
      put(1, 0, " workspaces", "overlay1", "panel", 1);
      put(12, 0, " ● 1 needs you ", "red", "panel", 1);
      mark({ key: "waiting", x: 12, y: 0, w: 15, label: "1 needs you: go to claude", go: () => { focus("claude"); hits.querySelector("[data-say=yes]")?.focus(); } });
    } else put(2, 0, " workspaces ", "overlay1", "panel", 1);
    const bottom = rows - 1;
    put(2, bottom, " + new ", "overlay0", "panel"); put(16, bottom, " menu ", "overlay0", "panel"); put(23, bottom, " « ", "overlay0", "panel");
    let y = 1;
    // The workspace in use: a tree of its windows, or only its agents when folded.
    const names = leaves(S.tree);
    const items = S.fold
      ? [{ agent: S.agent, name: "claude" }, { note: `${names.length} windows` }]
      : names.map((name) => ({ name, agent: name === "claude" ? S.agent : null, current: name === S.focus, go: name }));
    y = card(y, { name: "den", branch: "main", active: true, needs: waiting, items });
    y = card(y, { name: "burrow", items: [{ agent: "idle", name: "codex" }, { note: "3 windows" }] });
    card(y, { name: "attic", items: [{ note: "1 window" }] });
  };
  const card = (y, w) => {
    const h = w.items.length + 2, line = w.active ? (w.needs ? "red" : "accent") : "border", mk = w.active && !S.fold ? "▾" : "▸";
    frame(1, y, SIDE - 2, h, line, "panel");
    if (w.active) put(3, y, ` ${mk} ${w.name} `, "accent", "panel", 1);
    else { put(3, y, " ", "subtext0", "panel"); put(4, y, mk, "accent", "panel"); put(5, y, ` ${w.name} `, "subtext0", "panel"); }
    if (w.branch) put(SIDE - 9, y, ` ${w.branch} `, "mauve", "panel");
    if (w.active) mark({ key: "fold", x: 4, y, w: 1, label: S.fold ? "Open den" : "Fold den", expanded: !S.fold });
    w.items.forEach((item, k) => {
      const row = y + 1 + k, b = item.current ? "activerow" : "panel";
      if (item.current) fill(2, row, SIDE - 4, 1, "text", "activerow");
      let x = 3;
      if (item.note) { put(x, row, item.note, "overlay0", b); return; }
      if (item.agent) { put(x, row, ICON[item.agent], COLOUR[item.agent], b); x += 2; }
      put(x, row, item.name, item.current ? "text" : "subtext0", b, item.current ? 1 : 0);
      if (item.go) mark({ key: `go-${item.go}`, x: 2, y: row, w: SIDE - 4, label: `Go to ${item.go}`, data: { go: item.go }, current: item.current, agent: item.agent });
    });
    return y + h;
  };
  const strip = () => {
    fill(0, 0, STRIP, rows, "text", "panel");
    for (let y = 0; y < rows; y++) put(STRIP - 1, y, "│", "activerow", "panel");
    fill(0, 0, STRIP - 1, 1, "text", "activerow");
    put(0, 0, "1 ", S.agent === "blocked" ? "red" : "accent", "activerow", 1);
    put(2, 0, ICON[S.agent], COLOUR[S.agent], "activerow");
    put(0, 1, "2 ", "overlay0", "panel"); put(2, 1, ICON.idle, COLOUR.idle, "panel");
    put(0, 2, "3 ", "overlay0", "panel");
    put(1, rows - 1, "»", "overlay0", "panel");
  };
  // Below 65 columns Liska has a header instead of a panel.
  const header = () => {
    fill(0, 0, cols, 2, "text", "panel");
    const bx = Math.max(0, cols - 10), sw = Math.max(0, bx - 1);
    fill(bx, 0, cols - bx, 2, "text", "surface0");
    put(bx, 0, "│", "surfacedim", "surface0"); put(bx, 1, "│", "surfacedim", "surface0");
    put(bx + 1 + Math.floor((cols - bx - 1 - 6) / 2), 1, "switch", "text", "surface0", 1);
    if (S.agent === "blocked") put(cols - 1, 0, "●", "red", "surface0");
    const tab = S.focus, tw = Math.min(tab.length + 1, sw), nw = sw - tw;
    put(0, 0, ` ${ICON[S.agent]} `.slice(0, Math.min(3, nw)), COLOUR[S.agent], "panel");
    put(3, 0, "den".slice(0, Math.max(0, nw - 4)), "text", "panel", 1);
    put(sw - tw + 1, 0, tab.slice(0, tw - 1), "overlay1", "panel");
    const states = [S.agent, "idle"], counts = URGENT.map((s) => [s, states.filter((v) => v === s).length]).filter(([, n]) => n);
    if (!counts.some(([s]) => s !== "idle")) { put(0, 1, " all idle", "overlay1", "panel"); return; }
    let x = 1;
    counts.forEach(([s, n], k) => {
      const text = `${ICON[s]} ${n} ${s}`, sep = k ? " · " : "";
      if (sw - x < sep.length + text.length) return;
      if (sep) x = put(x, 1, sep, "overlay0", "panel");
      x = put(x, 1, text, k ? "overlay1" : s === "done" ? "blue" : COLOUR[s], "panel", k ? 0 : 1);
    });
  };
  // One tab, called after the window used last in it, with the state of its agent.
  const tabBar = (x0) => {
    fill(x0, 0, cols - x0, 1, "text", "panel");
    let x = put(x0, 0, " ", "panel", "accent");
    x = put(x, 0, S.focus, "panel", "accent", 1);
    x = put(x, 0, ` ${ICON[S.agent]} × `, "panel", "accent");
    put(x, 0, " + ", "overlay1", "panel");
  };

  const pane = (name, r) => {
    const on = name === S.focus, line = on ? "accent" : "border";
    frame(r.x, r.y, r.w, r.h, line, "tb");
    const title = ` ${name} `.slice(0, Math.max(0, r.w - 4));
    put(r.x + 2, r.y, title, on ? "accent" : "overlay0", "tb", on ? 1 : 0);
    mark({ key: `pane-${name}`, x: r.x + 2, y: r.y, w: title.length, label: `${name} window. Drag it by its name, or press an arrow key, to move it.`, handle: name });
    const inner = { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 };
    if (inner.w < 1 || inner.h < 1) return;
    if (name === "files") files(inner, on);
    else if (name === "view") viewer(inner, on);
    else shell(inner, on, name === "bash" ? BASH : agentLines(), name);
  };
  const agentLines = () => [T(`> ${ASK}`, "tf"), [], ...SAY[S.say].map((l) => T(l, "tf"))];
  const shell = (r, on, lines, name) => {
    fill(r.x, r.y, r.w, r.h, "tf", "tb");
    // The shell's text is cut where the line ends; the agent wraps its own by words.
    const width = Math.max(1, r.w - 1), shown = lines.flatMap((l) => (name === "claude" ? wrap(l, width) : chop(l, width)));
    const over = shown.length > r.h, top = over ? shown.length - r.h : 0;
    shown.slice(top, top + r.h).forEach((l, k) => putRich(r.x, r.y + k, l, "tb"));
    if (over) {
      const thumb = Math.max(1, Math.round(r.h * r.h / shown.length));
      for (let k = 0; k < r.h; k++) put(r.x + r.w - 1, r.y + k, "▕", k >= r.h - thumb ? "overlay0" : "activerow", "tb");
    }
    if (on && cursor && name === "bash") {
      const last = Math.min(shown.length, r.h) - 1, at = shown[top + last].length;
      if (at < r.w) put(r.x + at, r.y + last, " ", "tb", "tf");
    }
    if (name === "claude" && S.say === "ask") {
      const at = shown.findIndex((l) => l.map((c) => c.c).join("").includes("1. Yes")) - top;
      [["yes", "Yes"], ["no", "No"]].forEach(([say, word], k) => {
        if (at + k >= 0 && at + k < r.h) mark({ key: `say-${say}`, x: r.x, y: r.y + at + k, w: Math.min(r.w, 9), label: word, data: { say }, go: () => answer(say) });
      });
    }
  };
  const files = (r, on) => {
    fill(r.x, r.y, r.w, r.h, "text", "panel");
    put(r.x, r.y, " ~/den".padEnd(r.w).slice(0, r.w), on ? "text" : "overlay0", on ? "surface0" : "panel", on ? 1 : 0);
    FILES.forEach(([kind, label], i) => {
      const y = r.y + 1 + i;
      if (y >= r.y + r.h - 1) return;
      const picked = i === S.pick, colour = kind === "up" || kind === "dir" ? "text" : kind;
      const row = kind === "up" || kind === "dir" ? T(` ${label}`, colour) : [...T("  ", colour), ...T(" "), ...T(label, colour)];
      if (picked) {
        const f = on ? "panel" : colour, b = on ? "accent" : "selection";
        fill(r.x, y, r.w - 1, 1, f, b);
        putRich(r.x, y, row.map((c) => ({ ...c, f, B: on ? 1 : 0 })), b, r.w - 1);
      } else putRich(r.x, y, row, "panel", r.w - 1);
      mark({ key: `file-${i}`, x: r.x, y, w: r.w - 1, label: label.replace(/^[↑▶] /, ""), data: { file: label }, go: () => { S.pick = i; focus("files"); } });
    });
    footer(r, FILES_HINT, null, on);
  };
  const viewer = (r, on) => {
    fill(r.x, r.y, r.w, r.h, "text", "panel");
    put(r.x, r.y, " ~/den/README.md".padEnd(r.w).slice(0, r.w), on ? "text" : "overlay0", on ? "surface0" : "panel", on ? 1 : 0);
    const body = r.h - 2;
    let lines = markdown(README, r.w, r.w - 2);
    const over = lines.length > body;
    if (over) lines = markdown(README, r.w - 1, r.w - 2);
    lines.slice(0, body).forEach((l, k) => putRich(r.x, r.y + 1 + k, l, "panel", r.w - (over ? 1 : 0)));
    put(r.x, r.y + 1, " ", "panel", "accent");
    if (over) {
      const thumb = Math.max(1, Math.round(body * body / lines.length));
      for (let k = 0; k < body; k++) put(r.x + r.w - 1, r.y + 1 + k, k < thumb ? "▌" : "│", "accent", "panel");
    }
    if (body >= 1) footer(r, VIEW_HINT, `1/${lines.length}`, on);
  };
  // The bottom line of a tool: its hints on the left, as many as fit and always "? help",
  // and its position on the right, in the colour of the title.
  const fitHints = (text, room) => {
    if (text.length <= room) return text;
    const parts = text.split(" · "), help = parts[parts.length - 1].endsWith("help") ? parts.pop() : null;
    for (;;) {
      const shown = [...parts, ...(help ? [help] : [])].join(" · ");
      if (shown.length <= room) return shown;
      if (!parts.pop()) return "";
    }
  };
  const footer = (r, hint, right, on) => {
    const y = r.y + r.h - 1;
    let room = Math.max(0, r.w - 3);
    if (right && right.length + 2 <= room) {
      put(r.x + r.w - 2 - (right.length + 2), y, ` ${right} `, on ? "accent" : "overlay0", "panel");
      room -= right.length + 2;
    }
    const text = fitHints(hint, Math.max(0, room - 2));
    if (text) put(r.x, y, ` ${text} `.slice(0, room), "overlay0", "panel");
  };
  // The orange area where a dragged window will land, as in Liska.
  const dropArea = ({ rect, label }) => {
    for (let y = rect.y; y < rect.y + rect.h; y++)
      for (let x = rect.x; x < rect.x + rect.w; x++) if (x < cols && y < rows) Object.assign(cells[y * cols + x], { f: "panel", b: "accent" });
    if (label.length <= rect.w) {
      const x = rect.x + Math.floor((rect.w - label.length) / 2), y = rect.y + Math.floor(rect.h / 2);
      [...label].forEach((c, i) => Object.assign(cells[y * cols + x + i], { c, f: "panel", b: "accent", B: 1, U: 0 }));
    }
  };

  // Cells to HTML. Lines, blocks and circles are drawn, as terminals draw them; fonts leave gaps.
  const GLYPH = { "─": "h", "│": "v", "┊": "dv", "╭": "tl", "╮": "tr", "╰": "bl", "╯": "br", "├": "lt", "┤": "rt", "┬": "tt", "┴": "bt", "┼": "x",
    "▏": "l8", "▕": "r8", "▌": "lh", "▐": "rh", "▄": "bh", "▀": "th", "▁": "b8", "▔": "t8", "●": "dot", "○": "ring", "◐": "half", "◉": "eye", "▸": "tri", "▾": "down", "▶": "play" };
  const ALONE = new Set(["«", "»", "❯", "…", "·", "•", "×", "↑"]);
  const esc = (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c);
  const render = () => {
    let html = "";
    for (let y = 0; y < rows; y++) {
      html += '<div class="r">';
      let run = "", style = "";
      const flush = () => { if (run) html += `<span class="${style}">${run}</span>`; run = ""; };
      for (let x = 0; x < cols; x++) {
        const c = cells[y * cols + x], cls = `f-${c.f} b-${c.b}${c.B ? " B" : ""}${c.U ? " U" : ""}`;
        if (GLYPH[c.c] || ALONE.has(c.c)) {
          flush();
          html += `<i class="${GLYPH[c.c] ? `g-${GLYPH[c.c]}` : "g"} ${cls}">${GLYPH[c.c] ? "" : esc(c.c)}</i>`;
        } else {
          if (cls !== style) { flush(); style = cls; }
          run += esc(c.c);
        }
      }
      flush();
      html += "</div>";
    }
    screen.innerHTML = html;
    term.style.width = `${cols * CW}px`;
    term.style.height = `${rows * CH}px`;
    buttons();
  };

  // Buttons over the cells, for the mouse, the keyboard and screen readers. They keep their
  // place in the page between drawings, so that the keyboard focus stays on them.
  const made = new Map();
  const buttons = () => {
    const seen = new Set();
    for (const m of marks) {
      seen.add(m.key);
      let b = made.get(m.key);
      if (!b) {
        b = document.createElement("button");
        b.type = "button";
        if (m.handle) handle(b, m.handle);
        else b.addEventListener("click", () => (made.get(m.key)?._go || (() => {}))());
        made.set(m.key, b);
        hits.append(b);
      }
      b._go = m.go || (m.data?.go ? () => focus(m.data.go) : m.key === "fold" ? () => { S.fold = !S.fold; draw(); } : null);
      Object.assign(b.style, { left: `${m.x * CW}px`, top: `${m.y * CH}px`, width: `${m.w * CW}px`, height: `${(m.h || 1) * CH}px` });
      b.setAttribute("aria-label", m.label);
      b.className = m.handle ? "handle" : "";
      for (const [k, v] of Object.entries(m.data || {})) b.dataset[k] = v;
      if ("current" in m) b.setAttribute("aria-current", m.current);
      if ("expanded" in m) b.setAttribute("aria-expanded", m.expanded);
      if (m.agent) b.dataset.agent = m.agent; else delete b.dataset.agent;
    }
    for (const [key, b] of made) if (!seen.has(key)) { b.remove(); made.delete(key); }
  };

  const focus = (name) => {
    if (S.focus === name) return draw();
    S.focus = name;
    if (name === "claude" && S.agent === "done") S.agent = "idle";
    draw();
  };
  const cellAt = (event) => {
    const box = screen.getBoundingClientRect();
    return { x: Math.floor((event.clientX - box.left) / CW), y: Math.floor((event.clientY - box.top) / CH) };
  };
  const paneAt = (p) => Object.entries(rects(S.tree, paneArea())).find(([, r]) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h);
  // Liska's rule: a quarter of the window at each edge docks, the middle swaps.
  const target = (name, p) => {
    const hit = paneAt(p);
    if (!hit || hit[0] === name) return null;
    const [to, r] = hit, fx = (p.x - r.x + .5) / r.w, fy = (p.y - r.y + .5) / r.h;
    const [near, side] = [[fx, "left"], [1 - fx, "right"], [fy, "above"], [1 - fy, "below"]].sort((a, b) => a[0] - b[0])[0];
    if (near >= EDGE) return { target: to, side: "swap", label: "swap", rect: r };
    const hw = Math.max(1, Math.floor(r.w / 2)), hh = Math.max(1, Math.floor(r.h / 2));
    const rect = { left: { ...r, w: hw }, right: { ...r, x: r.x + r.w - hw, w: hw }, above: { ...r, h: hh }, below: { ...r, y: r.y + r.h - hh, h: hh } }[side];
    return { target: to, side, label: `dock ${side}`, rect };
  };
  const move = (name, to, side) => {
    if (side === "swap") {
      S.tree = change(change(change(S.tree, name, "?"), to, name), "?", to);
      told.textContent = `${name} and ${to} changed places.`;
    } else {
      const dir = side === "left" || side === "right" ? "h" : "v", first = side === "left" || side === "above";
      S.tree = change(without(S.tree, name), to, split(dir, .5, first ? name : to, first ? to : name));
      told.textContent = `${name} is now ${{ left: "to the left of", right: "to the right of", above: "above", below: "below" }[side]} ${to}.`;
    }
    focus(name);
  };
  const handle = (b, name) => {
    let from = null;
    b.addEventListener("pointerdown", (event) => { if (event.button === 0) { from = cellAt(event); b.setPointerCapture(event.pointerId); focus(name); } });
    b.addEventListener("pointermove", (event) => {
      if (!from) return;
      const p = cellAt(event);
      if (!S.drag && p.y === from.y && Math.abs(p.x - from.x) < 2) return;
      S.drag = { name, ...(target(name, p) || {}) };
      term.classList.add("dragging");
      draw();
    });
    const end = (apply) => {
      const drag = S.drag;
      from = null; S.drag = null; term.classList.remove("dragging");
      if (apply && drag && drag.target) move(name, drag.target, drag.side); else draw();
    };
    b.addEventListener("pointerup", () => end(true));
    b.addEventListener("pointercancel", () => end(false));
    b.addEventListener("keydown", (event) => {
      if (event.key === "Escape") return end(false);
      const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!way) return;
      event.preventDefault();
      const all = rects(S.tree, paneArea()), mid = (r) => [r.x + r.w / 2, r.y + r.h / 2], [mx, my] = mid(all[name]);
      const next = Object.entries(all).filter(([n]) => n !== name)
        .map(([n, r]) => { const [x, y] = mid(r); return [n, (x - mx) * way[0] + (y - my) * way[1], Math.abs((x - mx) * way[1]) + Math.abs((y - my) * way[0])]; })
        .filter(([, ahead]) => ahead > 1).sort((a, c) => a[1] + a[2] * 2 - c[1] - c[2] * 2)[0];
      if (next) { move(name, next[0], "swap"); made.get(`pane-${name}`)?.focus(); } else told.textContent = `There is no window on that side of ${name}.`;
    });
  };
  // A click anywhere in a window puts the keyboard there, as in Liska.
  screen.addEventListener("pointerdown", (event) => { const hit = paneAt(cellAt(event)); if (hit) focus(hit[0]); });

  // The agent works, asks, and is done; the fox looks up while it asks.
  const state = (agent, say) => {
    S.agent = agent; S.say = say;
    stage.classList.toggle("watching", agent === "blocked");
    draw();
  };
  const later = (then, wait) => { clearTimeout(timer); timer = setTimeout(then, wait); };
  const begin = () => { state("working", "think"); later(() => state("blocked", "ask"), 4500); };
  // Finished while you look, it is idle; else it is done until you do.
  const answer = (say) => {
    state("working", say);
    later(() => state(S.focus === "claude" ? "idle" : "done", `${say}done`), 2200);
  };

  const size = () => {
    const was = mode();
    const box = term.parentElement, css = getComputedStyle(box);
    const room = box.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    cols = Math.max(24, Math.floor(room / CW));
    if (S && mode() !== was && (mode() === "phone" || was === "phone")) S.tree = mode() === "phone" ? tall() : wide();
  };
  const reset = () => { S = fresh(null); size(); S.tree = mode() === "phone" ? tall() : wide(); begin(); };
  $("reset").onclick = () => { reset(); told.textContent = "Back to the start."; };
  new ResizeObserver(() => { const before = cols; size(); if (cols !== before) draw(); }).observe(term.parentElement);
  reset();

  // For tests/test_site.py: a screen of a given size and state, and what is in its cells.
  window.liskaDemo = {
    set(o) {
      clearTimeout(timer);
      if (o.cols) cols = o.cols;
      if (o.rows) rows = o.rows;
      S = { ...fresh(o.phone ? tall() : wide(o.ratios)), ...o.state };
      cursor = o.cursor !== false;
      if (o.drag) S.drag = { name: o.drag[0], ...target(o.drag[0], { x: o.drag[1], y: o.drag[2] }) };
      draw();
    },
    state: () => ({ focus: S.focus, agent: S.agent, fold: S.fold, pick: S.pick, cols, rows, mode: mode() }),
    rects: () => rects(S.tree, paneArea()),
    cells() {
      const css = getComputedStyle(term), hex = (role) => css.getPropertyValue(`--t-${role}`).trim().toLowerCase();
      const out = [];
      for (let y = 0; y < rows; y++) out.push(cells.slice(y * cols, (y + 1) * cols).map((c) => [c.c, hex(c.f), hex(c.b), c.B, c.U]));
      return out;
    },
  };

  // The install box: the command for your system first, a copy button for every command.
  const systems = [...document.querySelectorAll("[data-os]")];
  const choose = (os) => { for (const b of systems) { b.setAttribute("aria-pressed", b.dataset.os === os); $(b.dataset.os).hidden = b.dataset.os !== os; } };
  for (const b of systems) b.onclick = () => choose(b.dataset.os);
  choose(/Windows/.test(navigator.userAgent) ? "windows" : /Mac OS X|Macintosh/.test(navigator.userAgent) ? "macos" : "linux");
  for (const copy of document.querySelectorAll(".copy")) {
    copy.onclick = async () => {
      const code = copy.parentElement.querySelector("pre");
      try { await navigator.clipboard.writeText(code.textContent); copy.textContent = "Copied"; }
      catch { getSelection().selectAllChildren(code); copy.textContent = "Press ctrl+c"; }
      setTimeout(() => { copy.textContent = "Copy"; }, 2000);
    };
  }
}
