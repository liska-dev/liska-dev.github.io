"""The page in a real browser: the playable demo, the themes, and that it loads nothing from elsewhere."""
import functools
import http.server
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


def rect(page, name):
    """Where a pane is headed, also while it still glides there."""
    return page.evaluate("n => ['left', 'top', 'width', 'height'].map(k => parseFloat(document.getElementById('p-' + n).style[k].replace('calc(', '')))", name)


def drag(page, name, target, across, down, drop=True):
    start, box = page.locator(f"#p-{name} .name").bounding_box(), page.locator(f"#p-{target}").bounding_box()
    page.mouse.move(start["x"] + start["width"] / 2, start["y"] + start["height"] / 2)
    page.mouse.down()
    page.mouse.move(box["x"] + box["width"] * across, box["y"] + box["height"] * down, steps=8)
    if drop:
        page.mouse.up()


@pytest.mark.parametrize("theme", ["dark", "light"])
@pytest.mark.parametrize("width", [360, 760, 1280, 1920])
def test_fits_the_screen(visit, width, theme):
    page = visit(width)
    page.evaluate("t => document.documentElement.dataset.theme = t", theme)
    assert page.evaluate("document.documentElement.scrollWidth - innerWidth") <= 0
    page.evaluate("document.querySelectorAll('img').forEach(i => i.loading = 'eager')")
    wait_until(lambda: page.evaluate("[...document.images].filter(i => i.offsetParent).every(i => i.complete && i.naturalWidth)"), "every picture")


def test_page_links_lead_somewhere(visit):
    page = visit()
    assert page.evaluate("[...document.querySelectorAll('a[href^=\"#\"]')].filter(a => !document.querySelector(a.hash)).map(a => a.hash)") == []


@pytest.mark.parametrize("across,down,label", [(.06, .5, "dock left"), (.94, .5, "dock right"), (.5, .06, "dock above"), (.5, .94, "dock below"), (.5, .5, "swap")])
def test_drag_a_pane_by_its_name(visit, across, down, label):
    page = visit()
    view = rect(page, "view")
    drag(page, "bash", "view", across, down, drop=False)
    assert page.locator("#drop").inner_text() == label
    page.mouse.up()
    bash, now = rect(page, "bash"), rect(page, "view")
    assert page.locator("#drop").is_hidden()
    if label == "swap":
        assert bash == view
    elif label in ("dock left", "dock right"):
        assert bash[1] == now[1] and (bash[0] < now[0]) == (label == "dock left")
    else:
        assert bash[0] == now[0] and (bash[1] < now[1]) == (label == "dock above")


def test_dropping_a_pane_on_itself_changes_nothing(visit):
    page = visit()
    before = rect(page, "view")
    drag(page, "view", "view", .5, .5)
    assert rect(page, "view") == before


def test_arrow_keys_move_a_pane(visit):
    page = visit()
    files, view = rect(page, "files"), rect(page, "view")
    page.locator("#p-files .name").focus()
    page.keyboard.press("ArrowRight")
    assert rect(page, "files") == view and rect(page, "view") == files
    page.locator("#reset").click()
    assert rect(page, "files") == files


def test_tree_leads_to_the_windows_and_folds(visit):
    page = visit()
    for name in ("bash", "view", "claude"):
        page.locator(f"#tree [data-go={name}]").click()
        assert "on" in page.locator(f"#p-{name}").get_attribute("class").split()
        assert page.locator("#tree [aria-current=true]").get_attribute("data-go") == name
    page.locator("#fold").click()
    assert page.locator("#tree li:visible").count() == 1  # the agent
    page.locator("#fold").click()
    assert page.locator("#tree li:visible").count() == 4


def test_the_sidebar_has_the_frame_of_a_window(visit):
    page = visit()
    look = lambda node: page.locator(node).evaluate("e => { const s = getComputedStyle(e); return [s.borderTopWidth, s.borderTopStyle, s.borderRadius, s.backgroundColor, s.borderTopColor] }")
    assert look(".side") == look("#p-view")
    inside = page.locator(".side").bounding_box()
    page.locator("#waiting").wait_for()
    words = [page.locator(where).bounding_box() for where in (".line b", "#waiting", ".line.last span >> nth=1")]
    assert all(inside["x"] < w["x"] and w["x"] + w["width"] < inside["x"] + inside["width"] for w in words)
    assert words[0]["x"] + words[0]["width"] <= words[1]["x"]


def test_the_circles_are_the_same_in_the_text_and_in_the_panel(visit):
    page = visit()
    shape = lambda dot: dot.evaluate("e => { const s = getComputedStyle(e); return [s.width, s.height, s.backgroundImage, s.color, s.borderRadius] }")
    page.locator("#tree [data-agent].needs").wait_for()
    for state, panel in (("needs", "#tree .dot"), ("idle", ".card .agent .dot")):
        assert shape(page.locator(f".states .dot.{state}")) == shape(page.locator(panel).first), state
    shapes = [str(shape(page.locator(f".states .dot.{s}"))) for s in ("needs", "working", "done", "idle")]
    assert len(set(shapes)) == 4


def test_the_tab_is_called_after_the_window_in_use(visit):
    page = visit()
    tab = page.locator(".tab.on")
    for name in ("bash", "claude", "view"):
        page.locator(f"#tree [data-go={name}]").click()
        assert tab.inner_text().split() == ["1", name, "+3"]
    circle = tab.locator("[data-agent]")
    page.locator("#tree [data-agent].needs").wait_for()
    assert circle.get_attribute("aria-label") == "needs you"


def test_files_open_beside(visit):
    page = visit()
    page.get_by_role("button", name="den.py").click()
    assert "self.items" in page.locator("#page").inner_text()
    assert page.locator("#shown").inner_text() == "~/den/den.py"


def test_the_fox_looks_up_when_the_agent_asks(visit):
    page = visit()
    stage, state = page.locator(".stage"), page.locator("#tree [data-agent]")
    assert state.get_attribute("aria-label") == "working" and "watching" not in stage.get_attribute("class")
    wait_until(lambda: state.get_attribute("aria-label") == "needs you", "the question")
    assert "watching" in stage.get_attribute("class")
    # As in Liska: its card is red, and the line above the cards leads to it.
    assert "needs" in page.locator("#den").get_attribute("class")
    page.get_by_role("button", name="1 needs you").click()
    assert "on" in page.locator("#p-claude").get_attribute("class").split()
    page.get_by_role("button", name="Yes").click()
    assert page.locator("#waiting").is_hidden()
    assert state.get_attribute("aria-label") == "working" and "watching" not in stage.get_attribute("class")
    wait_until(lambda: state.get_attribute("aria-label") == "done", "the answer")


def test_theme_is_remembered(visit):
    page = visit()
    assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(24, 24, 24)"
    page.get_by_role("button", name="Snow theme").click()
    page.reload()
    assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(246, 246, 245)"


def test_install_box(visit):
    page = visit(permissions=["clipboard-read", "clipboard-write"])
    page.get_by_role("button", name="Windows", exact=True).click()
    page.get_by_role("button", name="Copy").click()
    copied = page.evaluate("navigator.clipboard.readText()")
    assert copied.startswith("git clone") and "liska.exe" in copied
    assert page.locator("#linux").is_hidden()
