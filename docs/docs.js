// The contents of the tutorial: marks where you are, and folds away on a small screen.
{
  const toc = document.getElementById("toc"), small = matchMedia("(max-width: 1000px)");
  const links = [...toc.querySelectorAll("a")], heads = links.map((a) => document.getElementById(a.hash.slice(1)));
  toc.classList.add("follows");

  let here = null;
  const mark = () => {
    const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    let n = 0;
    heads.forEach((h, i) => { if (h.getBoundingClientRect().top < 130) n = i; });
    const at = heads.findIndex((h) => h.id === location.hash.slice(1));
    if (end && at > n) n = at; // the last sections are too short to reach the top
    if (links[n] === here) return;
    here?.classList.remove("here"); here?.removeAttribute("aria-current");
    here = links[n];
    here.classList.add("here"); here.setAttribute("aria-current", "true");
    for (const chapter of toc.querySelectorAll("nav > ul > li")) chapter.classList.toggle("open", chapter.contains(here));
    if (!small.matches) { // keep it in sight, without moving the page
      const box = toc.getBoundingClientRect(), a = here.getBoundingClientRect();
      if (a.top < box.top + 40 || a.bottom > box.bottom - 40) toc.scrollTop += a.top - box.top - box.height / 3;
    }
  };
  let waiting = false;
  const soon = () => { if (!waiting) { waiting = true; requestAnimationFrame(() => { waiting = false; mark(); }); } };
  addEventListener("scroll", soon, { passive: true });
  addEventListener("resize", soon);
  addEventListener("hashchange", soon);

  const fit = () => { toc.open = !small.matches; };
  small.addEventListener("change", fit);
  toc.addEventListener("click", (event) => { if (small.matches && event.target.closest("a")) toc.open = false; });
  fit();
  mark();
}
