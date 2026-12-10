#!/usr/bin/env python3
"""Restore Liveborn workspaces and Git refs from the December 2026 archive."""

import argparse
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request


ROOT = Path(__file__).resolve().parent
REPO = "https://raw.githubusercontent.com/depthd/newlifeboon/"
NAMES = ("workspace", "local-history")


def checked_relative(value):
    p = PurePosixPath(value)
    if p.is_absolute() or ".." in p.parts or not p.parts or "\\" in value:
        raise ValueError(f"Недопустимый путь в описи: {value}")
    return p.as_posix()


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as file:
        for block in iter(lambda: file.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def verified(path, item):
    return path.is_file() and path.stat().st_size == item["bytes"] and digest(path) == item["sha256"]


def read_source(name, commit):
    name = checked_relative(name)
    if commit is None:
        return (ROOT / name).open("rb")
    request = urllib.request.Request(REPO + commit + "/recovery/" + urllib.parse.quote(name),
                                     headers={"User-Agent": "Liveborn-project-restore/1"})
    return urllib.request.urlopen(request, timeout=90)


def cache_file(item, cache, commit):
    if not re.fullmatch(r"[a-f0-9]{64}", item["sha256"]):
        raise ValueError("Повреждён SHA-256 в описи")
    path = cache / item["sha256"]
    if verified(path, item):
        return path
    for attempt in range(4):
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as f:
            temp = Path(f.name)
        try:
            with read_source(item["path"], commit) as source, temp.open("wb") as target:
                shutil.copyfileobj(source, target, 1024 * 1024)
            if not verified(temp, item):
                raise ValueError(f"Не совпала контрольная сумма {item['path']}")
            os.replace(temp, path)
            return path
        except (OSError, ValueError):
            if attempt == 3 or commit is None:
                raise
            time.sleep(2 ** attempt)
        finally:
            temp.unlink(missing_ok=True)


def join_bundle(item, cache, commit, jobs):
    target = cache / (item["name"] + ".bundle")
    if verified(target, item):
        return target
    with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
        parts = list(pool.map(lambda p: cache_file(p, cache, commit), item["parts"]))
    with tempfile.NamedTemporaryFile(dir=cache, delete=False) as output:
        temp = Path(output.name)
    try:
        with temp.open("wb") as output:
            for path in parts:
                with path.open("rb") as source:
                    shutil.copyfileobj(source, output, 1024 * 1024)
        if not verified(temp, item):
            raise ValueError("Не совпала контрольная сумма " + item["name"])
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)
    return target


def check_repo(path, checkout, item):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(path), *args], text=True).strip()

    if checkout:
        if not (path / ".git").is_dir() or git("rev-parse", "HEAD") != item["head"]:
            raise ValueError(f"Существующий каталог содержит другой проект: {path}")
        if git("status", "--porcelain"):
            raise ValueError(f"В каталоге {path} есть изменения. Выберите новый каталог для распаковки.")
    else:
        if not (path / "HEAD").is_file() or git("rev-parse", "--is-bare-repository") != "true":
            raise ValueError(f"Каталог не является архивом истории: {path}")
        present = set(git("for-each-ref", "--format=%(objectname) %(refname)").splitlines())
        if any(f"{sha} {ref}" not in present for ref, sha in item["refs"].items()):
            raise ValueError(f"В {path} другой набор архивных веток")
    git("fsck", "--full", "--no-dangling")


def restore(root, name, bundle, item):
    checkout = name == "workspace"
    target = root / ("workspace" if checkout else "history.git")
    if target.exists():
        check_repo(target, checkout, item)
        print("Уже восстановлено:", target, flush=True)
        return
    args = ["--branch", "workspace"] if checkout else ["--mirror"]
    with tempfile.TemporaryDirectory(dir=root) as staging:
        tmp = Path(staging) / "checkout"
        subprocess.run(["git", "clone", "--quiet", *args, str(bundle), str(tmp)], check=True)
        check_repo(tmp, checkout, item)
        os.rename(tmp, target)
    print("Восстановлено:", target, flush=True)


def main():
    parser = argparse.ArgumentParser(description="Скачать, проверить и восстановить резервную копию Liveborn.")
    parser.add_argument("destination", type=Path)
    parser.add_argument("--only", choices=NAMES, help="Восстановить один комплект")
    parser.add_argument("--verify-only", action="store_true", help="Скачать и проверить архивы без распаковки")
    parser.add_argument("--remote", help="Взять опись и все части из этого 40-значного коммита GitHub")
    parser.add_argument("--jobs", type=int, default=5, choices=range(1, 17), metavar="1..16")
    args = parser.parse_args()
    commit = args.remote
    expected = None
    pin = ROOT / "archive-pin.json"
    if pin.is_file() and commit is None:
        details = json.loads(pin.read_bytes())
        commit, expected = details["commit"], details["manifest_sha256"]
    if commit is not None and not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Нужен полный идентификатор коммита GitHub")
    with read_source("manifest.json", commit) as file:
        data = file.read()
    if expected and hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("Получена другая версия описи")
    manifest = json.loads(data)
    if manifest["version"] != 1:
        raise ValueError("Неизвестный формат описи")
    root = args.destination.resolve()
    cache = root / ".liveborn-parts"
    cache.mkdir(parents=True, exist_ok=True)
    for key in [args.only] if args.only else NAMES:
        item = manifest["archives"][key]
        print(f"{key} — {item['bytes']:,} байт", flush=True)
        bundle = join_bundle(item, cache, commit, args.jobs)
        if not args.verify_only:
            restore(root, key, bundle, item)
    for item in manifest.get("sidecars", []):
        source = cache_file(item, cache, commit)
        target = root / "recovery-info" / checked_relative(item["path"])
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists() and not verified(target, item):
            raise ValueError(f"Существующий файл отличается: {target}")
        if not target.exists():
            shutil.copyfile(source, target)
    print("Контрольные суммы SHA-256 совпали.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
