<p align="center"><img src="assets/logo.svg" alt="" width="96"></p>

# Liska's website

The page at **https://liska-dev.github.io**. Liska itself, a light terminal
multiplexer, lives in [liska-dev/liska](https://github.com/liska-dev/liska).

Plain HTML, CSS and JavaScript: no framework and nothing to build. GitHub
publishes `main` as it is, so a push is a release.

| File | What it is |
|---|---|
| `index.html` | The main page |
| `style.css` | Colours, layout and both themes |
| `liska.js` | The playable Liska |
| `page.js` | The theme button, the install box and the copy buttons, on both pages |
| `docs/` | The tutorial, at https://liska-dev.github.io/docs/, with its pictures |
| `install.sh`, `install.ps1` | The one-line installers the page shows; they download Liska's latest release |
| `assets/`, `fonts/` | Pictures, and one font with its licence |

## Look at it

```bash
python3 -m http.server 8000     # then open http://localhost:8000
```

## Test it

```bash
python3 -m venv .venv && .venv/bin/pip install -r tests/requirements.txt
.venv/bin/playwright install chromium
.venv/bin/pytest -n 4 tests
```

## Keep it in step with Liska

- The colours are Liska's two themes: `Palette::liska` and `liska_light` in
  `src/app/state.rs`.
- `logo.svg`, `hero.png`, `tree.png`, `git.png` and `palette.png` are copies of
  Liska's `assets/`. `e2e/readme_pictures.py` there takes the last four.

- The tutorial in `docs/index.html` names every key, setting and command. When one
  changes in Liska, change it there too.
- Its pictures are the real program. Take them again, all or some, in Liska's
  repository:

  ```bash
  e2e/.venv/bin/python e2e/tutorial_pictures.py ../liska-dev.github.io/docs/pictures [name ...]
  ```

Licensed under the [Apache License 2.0](LICENSE); the font
[Recursive](https://github.com/arrowtype/recursive) under the
[SIL Open Font License](fonts/OFL.txt).
