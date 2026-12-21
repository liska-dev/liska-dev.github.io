"""The install scripts, run against a pretend release served from this computer.

install.sh runs on Linux and macOS. install.ps1 runs in Windows PowerShell, on
Windows itself in CI, or from WSL on a developer's computer. Settings folders are
always test folders: no test touches a real Liska. Only on CI's throwaway Windows
machine does a test change the user's PATH.
"""
import functools
import hashlib
import http.server
import io
import os
import shutil
import subprocess
import tarfile
import threading
import time
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
WINDOWS = os.name == "nt"
# From WSL, Windows PowerShell can be started as well, and reaches this computer's servers.
FROM_WSL = not WINDOWS and shutil.which("powershell.exe") is not None


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def pretend_liska(version: str) -> bytes:
    return f'#!/bin/sh\n[ "$1" = --version ] && echo "liska {version}"\nexit 0\n'.encode()


def tar_gz(files: dict) -> bytes:
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as archive:
        for name, data in files.items():
            info = tarfile.TarInfo(name)
            info.size, info.mode = len(data), 0o755 if not name.isupper() else 0o644
            archive.addfile(info, io.BytesIO(data))
    return out.getvalue()


def zip_file(files: dict) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return out.getvalue()


def publish(folder: Path, version: str, broken: bool = False) -> None:
    """A release's files, as GitHub serves them, with SHA256SUMS."""
    folder.mkdir(parents=True, exist_ok=True)
    files = {"liska-windows-x64.zip": zip_file({"liska.exe": f"liska {version}".encode(), "liska-tools.exe": b"tools",
                                                "conpty/conpty.dll": b"dll", "conpty/x64/OpenConsole.exe": b"console", "LICENSE": b"licence"})}
    for system in ("linux", "macos"):
        for cpu in ("x64", "arm64"):
            files[f"liska-{system}-{cpu}.tar.gz"] = tar_gz({"liska": pretend_liska(version), "liska-tools": pretend_liska(version),
                                                            "LICENSE": b"licence"})
    sums = ""
    for name, data in sorted(files.items()):
        (folder / name).write_bytes(data)
        sums += f"{hashlib.sha256(b'other' if broken else data).hexdigest()}  {name}\n"
    (folder / "SHA256SUMS").write_text(sums)


@pytest.fixture(scope="module")
def release(tmp_path_factory):
    """Serves releases/latest (9.9.9), v9.9.10 and v6.6.6 (whose checksums are wrong), and the scripts."""
    root = tmp_path_factory.mktemp("site")
    publish(root / "releases" / "latest" / "download", "9.9.9")
    publish(root / "releases" / "download" / "v9.9.10", "9.9.10")
    publish(root / "releases" / "download" / "v6.6.6", "6.6.6", broken=True)
    for script in ("install.sh", "install.ps1"):
        shutil.copy(ROOT / script, root / script)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(root)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


# --- install.sh ---------------------------------------------------------------------------

unix = pytest.mark.skipif(WINDOWS, reason="install.sh is for Linux and macOS")


@pytest.fixture
def home(tmp_path):
    (tmp_path / "home").mkdir()
    return tmp_path / "home"


def sh(release, home, *args, piped=True):
    env = {"PATH": os.environ["PATH"], "HOME": str(home), "LISKA_DOWNLOAD_URL": f"{release}/releases"}
    script = (ROOT / "install.sh").read_bytes()
    # As `curl ... | sh -s -- ARGS` does it: the script comes on standard input.
    command = ["sh", "-s", "--", *args] if piped else ["sh", str(ROOT / "install.sh"), *args]
    return subprocess.run(command, input=script if piped else None, env=env, capture_output=True, timeout=60)


@unix
def test_the_one_line_command_installs_both_programs_in_local_bin(release, home):
    done = sh(release, home)
    assert done.returncode == 0, done.stderr
    folder = home / ".local" / "bin"
    for program in ("liska", "liska-tools"):
        assert os.access(folder / program, os.X_OK), program
    assert b"Installed liska 9.9.9 in" in done.stdout
    assert b"is not on your PATH yet" in done.stdout
    assert not list(folder.glob(".*.new"))


@unix
def test_running_it_again_updates_and_a_version_can_be_chosen(release, home):
    assert sh(release, home).returncode == 0
    done = sh(release, home, "--version", "v9.9.10")
    assert done.returncode == 0, done.stderr
    assert b"Installed liska 9.9.10" in done.stdout
    assert b"9.9.10" in (home / ".local" / "bin" / "liska").read_bytes()


@unix
def test_a_wrong_checksum_installs_nothing(release, home):
    done = sh(release, home, "--version", "v6.6.6")
    assert done.returncode != 0
    assert b"does not match its checksum" in done.stderr
    assert not (home / ".local" / "bin" / "liska").exists()


@unix
def test_uninstall_keeps_settings_and_purge_removes_them(release, home, tmp_path):
    folder = tmp_path / "elsewhere"
    assert sh(release, home, "--dir", str(folder), piped=False).returncode == 0
    settings, state = home / ".config" / "liska", home / ".local" / "state" / "liska"
    for kept in (settings, state):
        kept.mkdir(parents=True)
        (kept / "session.json").write_text("{}")
    done = sh(release, home, "--dir", str(folder), "--uninstall")
    assert done.returncode == 0 and not (folder / "liska").exists() and not (folder / "liska-tools").exists()
    assert (settings / "session.json").exists() and (state / "session.json").exists()
    assert sh(release, home, "--dir", str(folder), "--purge").returncode == 0
    assert not settings.exists() and not state.exists()


@unix
def test_help_and_wrong_options(release, home):
    assert b"--purge" in sh(release, home, "--help").stdout
    done = sh(release, home, "--colour")
    assert done.returncode != 0 and b"unknown option --colour" in done.stderr


# --- install.ps1 --------------------------------------------------------------------------

windows = pytest.mark.skipif(not (WINDOWS or FROM_WSL), reason="needs Windows PowerShell")


def win(path: Path) -> str:
    return str(path) if WINDOWS else subprocess.run(["wslpath", "-w", str(path)], capture_output=True, text=True, check=True).stdout.strip()


@pytest.fixture
def winroot():
    """A folder on Windows' own disk (from WSL too), with pretend AppData folders in it."""
    if WINDOWS:
        base = Path(os.environ["TEMP"])
    else:
        temp = subprocess.run(["cmd.exe", "/c", "echo %TEMP%"], capture_output=True, text=True, cwd="/mnt/c").stdout.strip()
        base = Path(subprocess.run(["wslpath", "-u", temp], capture_output=True, text=True, check=True).stdout.strip())
    root = base / f"liska-install-test-{os.getpid()}-{time.monotonic_ns()}"
    for folder in ("Roaming", "Local", "bin"):
        (root / folder).mkdir(parents=True)
    yield root
    shutil.rmtree(root, ignore_errors=True)


def ps(release, winroot, command, keep_path=True, install=True):
    """Windows PowerShell 5.1, the one every Windows has, with this test's own AppData folders."""
    env = dict(os.environ, LISKA_DOWNLOAD_URL=f"{release}/releases", APPDATA=win(winroot / "Roaming"),
               LOCALAPPDATA=win(winroot / "Local"))
    if install:
        env["LISKA_INSTALL_DIR"] = win(winroot / "bin")
    if keep_path:
        env["LISKA_KEEP_PATH"] = "1"
    names = ["LISKA_DOWNLOAD_URL", "APPDATA", "LOCALAPPDATA", "LISKA_INSTALL_DIR", "LISKA_KEEP_PATH"]
    if not WINDOWS:
        env["WSLENV"] = ":".join(n for n in names if n in env)
    return subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command],
                          env=env, capture_output=True, text=True, timeout=120, cwd=None if WINDOWS else "/mnt/c")


@windows
def test_the_powershell_command_installs_into_the_users_programs(release, winroot):
    done = ps(release, winroot, f"irm {release}/install.ps1 | iex")
    assert done.returncode == 0, done.stdout + done.stderr
    for name in ("liska.exe", "liska-tools.exe", "conpty/conpty.dll", "LICENSE"):
        assert (winroot / "bin" / name).is_file(), name
    assert "Installed" in done.stdout
    # Without a chosen folder: %LOCALAPPDATA%\Programs\liska.
    done = ps(release, winroot, f"irm {release}/install.ps1 | iex", install=False)
    assert done.returncode == 0, done.stdout + done.stderr
    assert (winroot / "Local" / "Programs" / "liska" / "liska.exe").is_file()


@windows
def test_the_command_leaves_the_terminal_it_runs_in_as_it_was(release, winroot):
    """`iex` runs the script in the terminal itself, where its settings and functions would stay."""
    show = "\"$ErrorActionPreference $ProgressPreference $(@(Get-ChildItem function: | ? Name -in Stop-Liska, Set-UserPath, Fail).Count)\""
    done = ps(release, winroot, f"{show}; irm {release}/install.ps1 | iex; {show}")
    assert done.returncode == 0, done.stdout + done.stderr
    lines = [line for line in done.stdout.splitlines() if line.startswith("Continue") or line.startswith("Stop ")]
    assert lines == ["Continue Continue 0"] * 2, done.stdout


@windows
def test_a_running_liska_is_set_aside_and_cleaned_up_later(release, winroot):
    """Windows deletes no program that runs. What is moved away must not stay next to Liska's
    ConPTY: Liska accepts no other file there and could open no window any more."""
    folder = winroot / "bin"
    console = folder / "conpty" / "x64" / "OpenConsole.exe"
    console.parent.mkdir(parents=True)
    ping = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "PING.EXE" if WINDOWS else Path("/mnt/c/Windows/System32/PING.EXE")
    # The last one was left there by an earlier version of the script, and still runs.
    running = [folder / "liska.exe", console, console.with_name("OpenConsole.exe.old-1")]
    for program in running:
        shutil.copy(ping, program)
    processes = [subprocess.Popen([str(program), "-n", "5", "127.0.0.1"], stdout=subprocess.DEVNULL) for program in running]
    conpty = lambda: sorted(path.relative_to(folder / "conpty").as_posix() for path in (folder / "conpty").rglob("*") if path.is_file())
    try:
        time.sleep(.5)
        done = ps(release, winroot, f"irm {release}/install.ps1 | iex")
        assert done.returncode == 0, done.stdout + done.stderr
        assert running[0].read_bytes() == b"liska 9.9.9" and console.read_bytes() == b"console"
        assert conpty() == ["conpty.dll", "x64/OpenConsole.exe"]
        assert len(list((folder / "old").iterdir())) == 3, "the running ones were set aside"
    finally:
        for process in processes:
            process.wait(timeout=30)
    assert ps(release, winroot, f"irm {release}/install.ps1 | iex").returncode == 0
    assert not (folder / "old").exists(), "and removed once they had stopped"
    assert conpty() == ["conpty.dll", "x64/OpenConsole.exe"]


@windows
def test_a_wrong_checksum_installs_nothing_on_windows(release, winroot):
    done = ps(release, winroot, f"$env:LISKA_VERSION = 'v6.6.6'; irm {release}/install.ps1 | iex")
    assert done.returncode != 0
    assert "does not match its checksum" in done.stdout + done.stderr
    assert not (winroot / "bin" / "liska.exe").exists()


@windows
def test_uninstall_keeps_settings_and_purge_removes_them_on_windows(release, winroot):
    block = f"& ([scriptblock]::Create((irm {release}/install.ps1)))"
    assert ps(release, winroot, f"{block} -Version v9.9.10").returncode == 0
    assert (winroot / "bin" / "liska.exe").read_bytes() == b"liska 9.9.10"
    settings, state = winroot / "Roaming" / "liska", winroot / "Local" / "liska"
    for kept in (settings, state):
        kept.mkdir()
        (kept / "session.json").write_text("{}")
    done = ps(release, winroot, f"{block} -Uninstall")
    assert done.returncode == 0, done.stdout + done.stderr
    # The script itself names the folder it keeps: this test's, never the real one.
    assert win(settings) in done.stdout
    assert not (winroot / "bin").exists() and (settings / "session.json").exists()
    assert ps(release, winroot, f"{block} -Purge").returncode == 0
    assert not settings.exists() and not state.exists()


@pytest.mark.skipif(not (WINDOWS and os.environ.get("CI")), reason="changes the user's PATH: only on CI's throwaway Windows")
def test_the_install_folder_is_added_to_the_users_path_and_removed_again(release, winroot):
    import winreg

    def user_path():
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
            return winreg.QueryValueEx(key, "Path")

    before, kind = user_path()
    assert ps(release, winroot, f"irm {release}/install.ps1 | iex", keep_path=False).returncode == 0
    after, after_kind = user_path()
    assert after.split(";")[0] == str(winroot / "bin") and after_kind == kind
    assert ps(release, winroot, f"irm {release}/install.ps1 | iex", keep_path=False).returncode == 0
    assert user_path()[0].split(";").count(str(winroot / "bin")) == 1, "added once"
    assert ps(release, winroot, f"& ([scriptblock]::Create((irm {release}/install.ps1))) -Uninstall", keep_path=False).returncode == 0
    assert str(winroot / "bin") not in user_path()[0].split(";")
