// On every page: the theme button, the commands for your system, and the copy buttons.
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
