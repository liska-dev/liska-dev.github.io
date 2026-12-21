"""The tutorial: its links, its contents, its pictures, and that it can be read on any screen."""
import re
import struct
from html.parser import HTMLParser

import pytest

from conftest import ROOT, wait_until

DOCS = ROOT / "docs"


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.ids, self.links, self.pictures, self.contents, self.headings = [], [], [], [], []
        self.text, self.inside = None, set()
        self.feed(path.read_text(encoding="utf-8"))

    def handle_starttag(self, tag, attributes):
        a = dict(attributes)
        if "id" in a:
            self.ids.append(a["id"])
        if tag == "a":
            self.links.append(a["href"])
        if tag == "img":
            self.pictures.append(a)
        if tag == "details":
            self.inside.add("contents" if a.get("id") == "toc" else "other")
        if tag == "h2" or tag == "h3" or tag == "a" and "contents" in self.inside:
            self.text = [a.get("id") or a.get("href", "")[1:], ""]

    def handle_data(self, data):
        if self.text:
            self.text[1] += data

    def handle_endtag(self, tag):
        if tag == "details":
            self.inside.clear()
        if self.text and tag in ("h2", "h3", "a") and (tag == "a") == ("contents" in self.inside):
            (self.contents if tag == "a" else self.headings).append(tuple(self.text))
            self.text = None


TUTORIAL, MAIN = Page(DOCS / "index.html"), Page(ROOT / "index.html")


def test_every_link_leads_somewhere():
    assert len(set(TUTORIAL.ids)) == len(TUTORIAL.ids), "an id is there twice"
    for page, folder in ((TUTORIAL, DOCS), (MAIN, ROOT)):
        for link in page.links:
            if link.startswith("https://"):
                continue
            path, _, place = link.partition("#")
            target = (folder / path).resolve() if path else folder
            target = target / "index.html" if target.is_dir() else target
            assert target.is_file(), link
            if place:
                assert place in {DOCS: TUTORIAL, ROOT: MAIN}[target.parent].ids, link


def test_the_contents_name_every_heading():
    assert TUTORIAL.contents == TUTORIAL.headings
    assert len(TUTORIAL.headings) > 50


def test_every_picture_is_there_used_and_described():
    shown = [p for p in TUTORIAL.pictures if p["src"].startswith("pictures/")]
    assert sorted(p["src"] for p in shown) == sorted(f"pictures/{p.name}" for p in (DOCS / "pictures").iterdir())
    for picture in shown:
        width, height = struct.unpack(">II", (DOCS / picture["src"]).read_bytes()[16:24])
        assert (picture["width"], picture["height"]) == (str(width), str(height)), picture["src"]
        assert len(picture["alt"]) > 20 and picture["loading"] == "lazy", picture["src"]


def test_both_pages_install_the_same_way():
    commands = [re.findall(r"<pre><code>([^<]*(?:install\.|brew )[^<]*)</code>", (folder / "index.html").read_text(encoding="utf-8")) for folder in (ROOT, DOCS)]
    assert len(commands[0]) == 4 and commands[1][:4] == commands[0]


@pytest.mark.parametrize("width", [1360, 1000, 390, 320])
def test_it_fits_the_screen(visit, width):
    page = visit(width=width, path="docs/")
    assert page.evaluate("document.documentElement.scrollWidth") <= width
    page.evaluate("document.querySelectorAll('img').forEach(picture => picture.loading = 'eager')")
    wait_until(lambda: page.evaluate("[...document.images].every(picture => picture.naturalWidth)"), "every picture is loaded")
    wide = page.evaluate("[...document.querySelectorAll('.scroll')].filter(box => box.scrollWidth > box.clientWidth + 1).map(box => box.innerText.slice(0, 60))")
    assert not wide, "tables that have to be pushed sideways"


def test_the_contents_follow_the_reader(visit):
    page = visit(width=1360, path="docs/")
    here = page.locator("#toc .here")
    assert here.inner_text() == "Start here"
    page.locator("#toc").get_by_role("link", name="Files, git and text").click()
    wait_until(lambda: here.inner_text() == "Files, git and text", "the chapter is marked")
    page.locator("#toc").get_by_role("link", name="Git", exact=True).click()
    wait_until(lambda: here.inner_text() == "Git", "the section is marked")
    assert page.locator("#git").bounding_box()["y"] < 130
    assert page.locator("#toc").get_by_role("link", name="Workspaces", exact=True).count() == 0, "other chapters are folded"
    page.goto(page.url.split("#")[0] + "#help")
    wait_until(lambda: here.inner_text() == "When something is wrong", "the last section is marked")


def test_the_contents_are_folded_on_a_phone(visit):
    page = visit(width=390, height=844, path="docs/")
    link = page.locator("#toc").get_by_role("link", name="Agents", exact=True)
    assert not link.is_visible()
    page.get_by_text("Contents", exact=True).click()
    link.click()
    wait_until(lambda: abs(page.locator("#agents").bounding_box()["y"] - 72) < 60, "the chapter is at the top")
    assert not link.is_visible(), "folded again"


def test_it_can_be_read_without_script(visit):
    page = visit(path="docs/", java_script_enabled=False)
    assert page.locator("#toc").get_by_role("link", name="Git", exact=True).is_visible()
    assert "irm https://liska-dev.github.io/install.ps1 | iex" in page.locator("#windows").inner_text()


def test_the_theme_is_the_same_on_both_pages(visit):
    page = visit()
    page.get_by_role("button", name="Snow theme").click()
    page.get_by_role("navigation").get_by_role("link", name="Tutorial").click()
    page.wait_for_url("**/docs/")
    assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(246, 246, 245)"
    page.get_by_role("button", name="Night theme").click()
    assert page.evaluate("getComputedStyle(document.body).backgroundColor") == "rgb(24, 24, 24)"


def test_an_example_can_be_copied(visit):
    page = visit(path="docs/", permissions=["clipboard-read", "clipboard-write"])
    example = page.locator(".code", has_text="resume_agents_on_restore")
    example.get_by_role("button", name="Copy").click()
    assert page.evaluate("navigator.clipboard.readText()") == "[session]\nresume_agents_on_restore = false"
