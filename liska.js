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

  // Panes are the leaves of a tree of splits, as in Liska itself.
  const area = $("panes-demo"), drop = $("drop"), told = $("told");
  const narrow = matchMedia("(max-width: 900px)");
  const split = (dir, at, a, b) => ({ dir, at, a, b });
  const start = () => narrow.matches
    ? split("down", .27, "claude", split("down", .36, "files", split("down", .56, "view", "bash")))
    : split("right", .38, split("down", .52, "bash", "claude"), split("right", .33, "files", "view"));
  let tree = start();

  const rects = (node, x = 0, y = 0, w = 100, h = 100, out = {}) => {
    if (typeof node === "string") { out[node] = { x, y, w, h }; return out; }
    if (node.dir === "right") { rects(node.a, x, y, w * node.at, h, out); rects(node.b, x + w * node.at, y, w * (1 - node.at), h, out); }
    else { rects(node.a, x, y, w, h * node.at, out); rects(node.b, x, y + h * node.at, w, h * (1 - node.at), out); }
    return out;
  };
  const place = (el, r, margin) => {
    el.style.left = `${r.x}%`; el.style.top = `${r.y}%`;
    el.style.width = margin ? `calc(${r.w}% - 6px)` : `${r.w}%`; el.style.height = margin ? `calc(${r.h}% - 11px)` : `${r.h}%`;
  };
  const draw = () => { for (const [name, r] of Object.entries(rects(tree))) place($(`p-${name}`), r, true); };
  const without = (node, name) => {
    if (typeof node === "string") return node === name ? null : node;
    const a = without(node.a, name), b = without(node.b, name);
    return a && b ? { ...node, a, b } : a || b;
  };
  const change = (node, name, to) => typeof node === "string" ? (node === name ? to : node)
    : { ...node, a: change(node.a, name, to), b: change(node.b, name, to) };

  const lines = [...document.querySelectorAll("[data-go]")];
  const focus = (name) => {
    for (const p of area.querySelectorAll(".pane")) p.classList.toggle("on", p.id === `p-${name}`);
    for (const line of lines) line.setAttribute("aria-current", line.dataset.go === name);
  };
  // The tree in the sidebar: a line leads to its window, the mark folds the card.
  for (const line of lines) line.onclick = () => focus(line.dataset.go);
  const fold = $("fold");
  fold.onclick = () => {
    const open = fold.getAttribute("aria-expanded") !== "true";
    fold.setAttribute("aria-expanded", open);
    fold.firstElementChild.textContent = open ? "▾" : "▸";
    // Folded, only the agents stay.
    for (const line of lines) line.parentElement.hidden = !open && !line.querySelector(".dot");
  };
  const move = (name, target, side) => {
    if (name === target) return;
    if (side === "swap") {
      tree = change(change(change(tree, name, "?"), target, name), "?", target);
      told.textContent = `${name} and ${target} changed places.`;
    } else {
      const dir = side === "left" || side === "right" ? "right" : "down";
      const first = side === "left" || side === "above";
      tree = change(without(tree, name), target, split(dir, .5, first ? name : target, first ? target : name));
      told.textContent = `${name} is now ${{ left: "to the left of", right: "to the right of", above: "above", below: "below" }[side]} ${target}.`;
    }
    draw(); focus(name);
  };

  // Where a drop at this point would land: near an edge docks, the middle swaps.
  const spot = (event, name) => {
    const box = area.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width * 100, y = (event.clientY - box.top) / box.height * 100;
    const hit = Object.entries(rects(tree)).find(([, r]) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
    if (!hit || hit[0] === name) return null;
    const [target, r] = hit, u = (x - r.x) / r.w, v = (y - r.y) / r.h;
    const [side, near] = Object.entries({ left: u, right: 1 - u, above: v, below: 1 - v }).sort((a, b) => a[1] - b[1])[0];
    if (near > .27) return { target, side: "swap", r };
    return { target, side, r: { left: { ...r, w: r.w / 2 }, right: { ...r, x: r.x + r.w / 2, w: r.w / 2 }, above: { ...r, h: r.h / 2 }, below: { ...r, y: r.y + r.h / 2, h: r.h / 2 } }[side] };
  };

  for (const handle of area.querySelectorAll(".name")) {
    const name = handle.textContent, pane = handle.parentElement;
    handle.setAttribute("aria-label", `${name} pane. Drag it, or press an arrow key, to move it.`);
    pane.addEventListener("pointerdown", () => focus(name));
    pane.addEventListener("focusin", () => focus(name));
    let from = null, land = null;
    const end = (apply) => {
      if (apply && land) move(name, land.target, land.side);
      from = land = null; drop.hidden = true;
      pane.classList.remove("held"); area.classList.remove("dragging");
    };
    handle.addEventListener("pointerdown", (event) => { if (event.button === 0) { from = event; handle.setPointerCapture(event.pointerId); } });
    handle.addEventListener("pointermove", (event) => {
      if (!from || Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) < 5) return;
      pane.classList.add("held"); area.classList.add("dragging");
      land = spot(event, name); drop.hidden = !land;
      if (land) { place(drop, land.r); drop.textContent = land.side === "swap" ? "swap" : `dock ${land.side}`; }
    });
    handle.addEventListener("pointerup", () => end(true));
    handle.addEventListener("pointercancel", () => end(false));
    handle.addEventListener("keydown", (event) => {
      if (event.key === "Escape") return end(false);
      const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!way) return;
      event.preventDefault();
      const all = rects(tree), me = all[name], mid = (r) => [r.x + r.w / 2, r.y + r.h / 2], [mx, my] = mid(me);
      const next = Object.entries(all).filter(([n]) => n !== name).map(([n, r]) => { const [x, y] = mid(r); return [n, (x - mx) * way[0] + (y - my) * way[1], Math.abs((x - mx) * way[1]) + Math.abs((y - my) * way[0])]; })
        .filter(([, ahead]) => ahead > 1).sort((a, b) => a[1] + a[2] * 2 - b[1] - b[2] * 2)[0];
      if (next) move(name, next[0], "swap"); else told.textContent = `There is no pane on that side of ${name}.`;
    });
  }

  // Files open in the pane beside.
  const files = [...area.querySelectorAll("[data-file]")];
  const open = (button) => {
    for (const b of files) b.setAttribute("aria-pressed", b === button);
    $("shown").textContent = `~/den/${button.textContent}`;
    $("page").replaceChildren($(`f-${button.dataset.file}`).content.cloneNode(true));
  };
  for (const b of files) b.onclick = () => open(b);

  // The agent works, asks, and is done; the fox looks up when it asks.
  const say = $("say"), answer = $("answer"), stage = document.querySelector(".stage");
  let timer;
  const state = (word, look, text, ask = false) => {
    for (const el of document.querySelectorAll("[data-state]")) { el.textContent = word; el.className = look; }
    for (const el of document.querySelectorAll("[data-agent]")) el.className = `dot ${look}`;
    say.textContent = text; say.className = look; answer.hidden = !ask; stage.classList.toggle("watching", ask);
    $("waiting").hidden = !ask; $("den").classList.toggle("needs", ask);
  };
  const work = (text, then, wait) => { clearTimeout(timer); state("working", "working", text); timer = setTimeout(then, wait); };
  const ask = () => state("needs you", "needs", "done() crashes when the den is empty. Return nothing instead?", true);
  const begin = () => work("Thinking…", ask, 4500);
  answer.onclick = (event) => {
    const reply = event.target.dataset.say;
    if (reply) work(reply === "yes" ? "Changing den.py…" : "Leaving it as it is…", () => state("done", "done", reply === "yes" ? "Done. An empty den is fine now." : "Done. Nothing was changed."), 2200);
  };

  $("waiting").onclick = () => { focus("claude"); answer.querySelector("button").focus(); };

  const reset = () => { tree = start(); draw(); focus("files"); open(files[0]); begin(); };
  $("reset").onclick = () => { reset(); told.textContent = "Back to the start."; };
  narrow.addEventListener("change", () => { tree = start(); draw(); });
  reset();

  // The install box.
  const systems = [...document.querySelectorAll("[data-os]")];
  const choose = (os) => { for (const b of systems) { b.setAttribute("aria-pressed", b.dataset.os === os); $(b.dataset.os).hidden = b.dataset.os !== os; } };
  for (const b of systems) b.onclick = () => choose(b.dataset.os);
  if (/Windows/.test(navigator.userAgent)) choose("windows");
  const copy = $("copy");
  copy.onclick = async () => {
    const code = document.querySelector(".code pre:not([hidden])");
    try { await navigator.clipboard.writeText(code.textContent); copy.textContent = "Copied"; }
    catch { getSelection().selectAllChildren(code); copy.textContent = "Press ctrl+c"; }
    setTimeout(() => { copy.textContent = "Copy"; }, 2000);
  };
}
