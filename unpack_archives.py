#!/usr/bin/env python3
"""
Распаковывает все архивы из исходной папки в целевую.
Правила:
  - если в корне архива одна папка — извлекается как есть
  - если в корне несколько файлов/папок — создаётся папка с именем архива
"""

import subprocess
import sys
import os
import argparse
from pathlib import Path

SEVENZIP = r"C:\Program Files\7-Zip\7z.exe"

ARCHIVE_EXTS = {".zip", ".rar", ".7z", ".tar", ".gz", ".bz2", ".xz", ".tar.gz", ".tar.bz2", ".tar.xz", ".tgz"}


def find_7z() -> str:
    if os.path.isfile(SEVENZIP):
        return SEVENZIP
    # Попробуем найти в PATH
    result = subprocess.run(["where", "7z"], capture_output=True, text=True)
    if result.returncode == 0:
        return result.stdout.strip().splitlines()[0]
    raise FileNotFoundError(
        "7z.exe не найден. Убедитесь, что 7-Zip установлен и доступен в PATH, "
        f"или укажите путь в переменной SEVENZIP в скрипте (сейчас: {SEVENZIP})"
    )


def list_archive_root(sevenzip: str, archive: Path) -> list[str]:
    """Возвращает список путей в корне архива (первый уровень)."""
    result = subprocess.run(
        [sevenzip, "l", "-slt", str(archive)],
        capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    if result.returncode != 0:
        raise RuntimeError(f"Ошибка при чтении архива {archive.name}:\n{result.stderr}")

    root_entries: set[str] = set()
    in_files_section = False
    for line in result.stdout.splitlines():
        # Записи файлов начинаются после разделителя "----------"
        if line.startswith("----------"):
            in_files_section = True
            continue
        if not in_files_section:
            continue
        if line.startswith("Path = "):
            path = line[7:].strip()
            # Берём только первый компонент пути
            top = path.split("/")[0].split("\\")[0]
            if top:
                root_entries.add(top)

    return list(root_entries)


def extract(sevenzip: str, archive: Path, dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        [sevenzip, "x", str(archive), f"-o{dest}", "-y"],
        capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    if result.returncode != 0:
        raise RuntimeError(f"Ошибка при распаковке {archive.name}:\n{result.stderr}")


def is_archive(path: Path) -> bool:
    name = path.name.lower()
    for ext in ARCHIVE_EXTS:
        if name.endswith(ext):
            return True
    return False


def process_archive(sevenzip: str, archive: Path, output_dir: Path) -> None:
    print(f"  Анализ: {archive.name} ...", end=" ", flush=True)

    try:
        root_entries = list_archive_root(sevenzip, archive)
    except RuntimeError as e:
        print(f"ОШИБКА\n{e}")
        return

    # Убираем служебные записи (сам корень архива ".")
    root_entries = [e for e in root_entries if e not in (".", "")]

    if len(root_entries) == 1:
        # Одна корневая папка/файл — извлекаем прямо в output_dir
        dest = output_dir
        mode = f"напрямую (корень: '{root_entries[0]}')"
    else:
        # Несколько элементов — создаём папку с именем архива
        archive_stem = archive.name
        # Убираем все известные расширения
        for ext in sorted(ARCHIVE_EXTS, key=len, reverse=True):
            if archive_stem.lower().endswith(ext):
                archive_stem = archive_stem[: -len(ext)]
                break
        dest = output_dir / archive_stem
        mode = f"в папку '{archive_stem}/' ({len(root_entries)} элементов в корне)"

    print(mode)

    try:
        extract(sevenzip, archive, dest)
        print(f"  OK: {archive.name}")
    except RuntimeError as e:
        print(f"  ОШИБКА: {e}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Распаковывает архивы из SOURCE_DIR в OUTPUT_DIR с помощью 7z"
    )
    parser.add_argument("source_dir", help="Папка с архивами")
    parser.add_argument("output_dir", help="Папка для распакованных файлов")
    args = parser.parse_args()

    source = Path(args.source_dir).resolve()
    output = Path(args.output_dir).resolve()

    if not source.is_dir():
        print(f"Ошибка: папка не существует: {source}", file=sys.stderr)
        sys.exit(1)

    try:
        sevenzip = find_7z()
    except FileNotFoundError as e:
        print(f"Ошибка: {e}", file=sys.stderr)
        sys.exit(1)

    print(f"7z: {sevenzip}")
    print(f"Источник: {source}")
    print(f"Цель:     {output}\n")

    archives = [p for p in sorted(source.iterdir()) if p.is_file() and is_archive(p)]

    if not archives:
        print("Архивы не найдены.")
        return

    print(f"Найдено архивов: {len(archives)}\n")

    for archive in archives:
        process_archive(sevenzip, archive, output)

    print("\nГотово.")


if __name__ == "__main__":
    main()
