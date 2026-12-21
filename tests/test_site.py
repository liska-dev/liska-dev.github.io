"""The page in a real browser: the playable demo, the themes, and that it loads nothing from elsewhere."""
import functools
import gzip
import http.server
import json
import threading
import time
from pathlib import Path

import pytest
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def wait_until(check, what, timeout=10):
    end = time.monotonic() + timeout
    while not check():
        assert time.monotonic() < end, f"not within {timeout} s: {what}"
        time.sleep(.03)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        yield browser
        browser.close()


@pytest.fixture(scope="session")
def address():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}/"
    server.shutdown()


@pytest.fixture
def visit(browser, address):
    """Open the page; afterwards nothing may have failed or come from another server."""
    contexts, wrong = [], []

    def open_page(width=1280, height=1000, **options):
        context = browser.new_context(viewport={"width": width, "height": height}, **options)
        contexts.append(context)
        page = context.new_page()
        page.on("pageerror", lambda error: wrong.append(str(error)))
        page.on("response", lambda r: wrong.append(f"{r.status} {r.url}") if r.status >= 400 else None)
        page.on("request", lambda r: None if r.url.startswith((address, "data:")) else wrong.append(r.url))
        page.goto(address, wait_until="networkidle")
        return page

    yield open_page
    for context in contexts:
        context.close()
    assert not wrong


# Screens of the real Liska in the demo's scene, from e2e/website_screens.py in Liska's repository.
SCREENS = json.load(gzip.open(ROOT / "tests" / "liska-screens.json.gz", "rt"))
# Which screen, and the state the demo is put in to draw the same.
SAME = [
    ("liska-120x30", "start", {}),
    ("liska-120x30", "asks", {"state": {"agent": "blocked", "say": "ask"}}),
    ("liska-120x30", "idle", {"state": {"agent": "idle"}}),
    ("liska-120x30", "folded", {"state": {"fold": True}}),
    ("liska-120x30", "bash", {"state": {"focus": "bash"}}),
    ("liska-120x30", "dock_below", {"state": {"focus": "bash"}, "drag": "below"}),
    ("liska-120x30", "swap", {"state": {"focus": "bash"}, "drag": "swap"}),
    ("liska-light-120x30", "start", {}),
    ("liska-light-120x30", "asks", {"state": {"agent": "blocked", "say": "ask"}}),
    ("liska-light-120x30", "folded", {"state": {"fold": True}}),
    ("liska-light-120x30", "dock_below", {"state": {"focus": "bash"}, "drag": "below"}),
    ("liska-134x30", "start", {}),
    ("liska-88x30", "start", {}),
    ("liska-60x30", "start", {}),
]


def cells_of(screen, shot):
    """[text, foreground, background, bold, underline] of every cell; None is the terminal's own colour."""
    out = []
    for text, runs in screen["shots"][shot]:
        row = []
        for length, *style in runs:
            for _ in range(length):
                row.append([text[len(row)], *style])
        out.append(row)
    return out


@pytest.mark.parametrize("name,shot,how", SAME, ids=[f"{n}-{s}" for n, s, _ in SAME])
def test_the_demo_draws_what_liska_draws(visit, name, shot, how):
    """Every cell: its character, colours, boldness and underline. Only what the agent writes in its own window is its own."""
    screen = SCREENS[name]
    real = cells_of(screen, shot)
    rows, cols = len(real), len(real[0])
    page = visit()
    page.evaluate("t => document.documentElement.dataset.theme = t", "light" if "light" in name else "dark")
    view, left, top = screen["view"], screen["left"], screen["top"]
    drag = None
    if how.get("drag"):
        drag = ["bash", left + view["x"] + view["width"] // 2, top + view["y"] + int(view["height"] * (.9 if how["drag"] == "below" else .5))]
    page.evaluate("o => liskaDemo.set(o)", {"cols": cols, "rows": rows, "cursor": False, "ratios": screen["ratios"], "state": how.get("state", {}), "drag": drag})
    demo = page.evaluate("liskaDemo.cells()")
    own = page.evaluate("() => { const s = getComputedStyle(document.getElementById('term')); return ['tf', 'tb', 'a1'].map(r => s.getPropertyValue('--t-' + r).trim().toLowerCase()) }")
    claude = screen["claude"]
    agent = (left + claude["x"] + 1, top + claude["y"] + 1, claude["width"] - 2, claude["height"] - 2)
    wrong = []
    for y in range(rows):
        for x in range(cols):
            if agent[0] <= x < agent[0] + agent[2] and agent[1] <= y < agent[1] + agent[3]:
                continue
            text, fg, bg, bold, underline = real[y][x]
            fg = own[0] if fg is None else own[2] if fg == 1 else fg.lower()
            bg = own[1] if bg is None else bg.lower()
            got = demo[y][x]
            blank = text == " "
            if got[0] != text or got[2] != bg or got[4] != underline or (not blank and (got[1] != fg or got[3] != bold)):
                wrong.append(f"{x},{y}: Liska {[text, fg, bg, bold, underline]}, demo {got}")
    assert not wrong, f"{len(wrong)} cells differ:\n" + "\n".join(wrong[:20])


def demo_rects(page):
    return page.evaluate("liskaDemo.rects()")


def cell(page, x, y):
    """The middle of a cell of the demo, on the page."""
    box = page.locator("#screen").bounding_box()
    return box["x"] + (x + .5) * 9, box["y"] + (y + .5) * 18


def drag(page, name, target, across, down, drop=True):
    handle = page.locator(f"#hits [aria-label^='{name} window']").bounding_box()
    page.mouse.move(handle["x"] + handle["width"] / 2, handle["y"] + handle["height"] / 2)
    page.mouse.down()
    r = demo_rects(page)[target]
    page.mouse.move(*cell(page, r["x"] + int(r["w"] * across), r["y"] + int(r["h"] * down)), steps=8)
    if drop:
        page.mouse.up()


def shown(page):
    return "\n".join("".join(c[0] for c in row) for row in page.evaluate("liskaDemo.cells()"))


@pytest.mark.parametrize("across,down,label", [(.06, .5, "dock left"), (.94, .5, "dock right"), (.5, .06, "dock above"), (.5, .94, "dock below"), (.5, .5, "swap")])
def test_drag_a_window_by_its_name(visit, across, down, label):
    page = visit()
    view = demo_rects(page)["view"]
    drag(page, "bash", "view", across, down, drop=False)
    assert label in shown(page)
    page.mouse.up()
    now = demo_rects(page)
    bash, after = now["bash"], now["view"]
    assert label not in shown(page)
    if label == "swap":
        assert bash == view
    elif label in ("dock left", "dock right"):
        assert bash["y"] == after["y"] and (bash["x"] < after["x"]) == (label == "dock left")
    else:
        assert bash["x"] == after["x"] and (bash["y"] < after["y"]) == (label == "dock above")
    assert page.evaluate("liskaDemo.state().focus") == "bash"


def test_dropping_a_window_on_itself_changes_nothing(visit):
    page = visit()
    before = demo_rects(page)
    drag(page, "view", "view", .5, .5)
    assert demo_rects(page) == before


def test_arrow_keys_move_a_window(visit):
    page = visit()
    before = demo_rects(page)
    page.locator("#hits [aria-label^='files window']").focus()
    page.keyboard.press("ArrowRight")
    now = demo_rects(page)
    assert now["files"] == before["view"] and now["view"] == before["files"]
    page.locator("#reset").click()
    assert demo_rects(page) == before


def test_the_tree_leads_to_the_windows_and_folds(visit):
    page = visit()
    for name in ("bash", "view", "claude"):
        page.locator(f"#hits [data-go={name}]").click()
        assert page.evaluate("liskaDemo.state().focus") == name
        assert page.locator("#hits [aria-current=true]").get_attribute("data-go") == name
        # The tab is called after the window in use.
        assert shown(page).split("\n")[0][28:].startswith(f" {name} ")
    page.locator("#hits [aria-expanded]").click()
    assert page.locator("#hits [data-go]").count() == 0 and "4 windows" in shown(page)
    page.locator("#hits [aria-expanded]").click()
    assert page.locator("#hits [data-go]").count() == 4


def test_a_click_in_a_window_puts_the_keyboard_there(visit):
    page = visit()
    r = demo_rects(page)["bash"]
    page.mouse.click(*cell(page, r["x"] + 3, r["y"] + r["h"] - 3))
    assert page.evaluate("liskaDemo.state().focus") == "bash"


def test_a_click_picks_a_file(visit):
    page = visit()
    page.locator("#hits [data-file='den.py']").click()
    state = page.evaluate("liskaDemo.state()")
    assert state["pick"] == 2 and state["focus"] == "files"


def test_the_fox_looks_up_when_the_agent_asks(visit):
    page = visit()
    stage = page.locator(".stage")
    agent = lambda: page.evaluate("liskaDemo.state().agent")
    assert agent() == "working" and "watching" not in stage.get_attribute("class")
    wait_until(lambda: agent() == "blocked", "the question")
    assert "watching" in stage.get_attribute("class") and "● 1 needs you" in shown(page)
    # As in Liska: the line above the cards leads to the agent.
    page.locator("#hits [aria-label^='1 needs you']").click()
    assert page.evaluate("liskaDemo.state().focus") == "claude"
    page.locator("#hits [data-say=yes]").click()
    assert agent() == "working" and "needs you" not in shown(page) and "watching" not in stage.get_attribute("class")
    # Finished while you look at it, it is idle; done is for agents you have not seen.
    wait_until(lambda: agent() == "idle", "the answer")


def test_a_phone_gets_liskas_header_instead_of_the_panel(visit):
    page = visit(390, 900)
    state = page.evaluate("liskaDemo.state()")
    assert state["mode"] == "phone" and state["cols"] <= 64
    lines = shown(page).split("\n")
    assert "switch" in lines[1] and "workspaces" not in shown(page)


def test_the_four_circles_are_drawn_next_to_the_agents_states(visit):
    page = visit()
    circles = page.evaluate("""() => [...document.querySelectorAll(".states .dot")].map(dot => {
        const style = getComputedStyle(dot);
        return [dot.className, dot.offsetWidth, style.borderRadius, style.backgroundImage + style.backgroundColor];
    })""")
    assert [name for name, *_ in circles] == ["dot needs", "dot working", "dot done", "dot idle"]
    assert all(width >= 10 and radius == "50%" for _, width, radius, _ in circles), circles
    assert len({fill for *_, fill in circles}) == 4, "each looks different"


def test_theme_is_remembered(visit):
    page = visit()
    assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(24, 24, 24)"
    page.get_by_role("button", name="Snow theme").click()
    page.reload()
    assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(246, 246, 245)"


@pytest.mark.parametrize("agent,system", [("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "windows"),
                                          ("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)", "macos"),
                                          ("Mozilla/5.0 (X11; Linux x86_64)", "linux")])
def test_the_install_box_shows_your_systems_command_first(visit, agent, system):
    page = visit(user_agent=agent)
    for other in ("windows", "macos", "linux"):
        assert page.locator(f"#{other}").is_visible() == (other == system)
    assert page.locator(f"[data-os={system}]").get_attribute("aria-pressed") == "true"


def test_every_system_has_its_command_and_downloads(visit):
    page = visit(permissions=["clipboard-read", "clipboard-write"])
    latest = "https://github.com/liska-dev/liska/releases/latest/download/"
    for system, command, files in (
        ("windows", "irm https://liska-dev.github.io/install.ps1 | iex", ["liska-windows-x64.zip"]),
        ("macos", "curl -fsSL https://liska-dev.github.io/install.sh | sh", ["liska-macos-arm64.tar.gz", "liska-macos-x64.tar.gz"]),
        ("linux", "curl -fsSL https://liska-dev.github.io/install.sh | sh", ["liska-linux-x64.tar.gz", "liska-linux-arm64.tar.gz"]),
    ):
        page.locator(f"[data-os={system}]").click()
        box = page.locator(f"#{system}")
        box.get_by_role("button", name="Copy").first.click()
        assert page.evaluate("navigator.clipboard.readText()") == command
        links = box.locator("a").evaluate_all("as => as.map(a => a.href)")
        assert [latest + name for name in files] == [link for link in links if link.startswith(latest)]
    assert "brew install liska-dev/tap/liska" in page.locator("#macos").inner_text()


def test_the_install_scripts_are_served_with_the_page(visit):
    page = visit()
    for script, first in (("install.sh", "#!/bin/sh"), ("install.ps1", "# Installs Liska on Windows")):
        assert page.request.get(page.url + script).text().startswith(first)
