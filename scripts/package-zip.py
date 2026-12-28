#!/usr/bin/env python3
# 交付打包：把仓库打成 zip，排除依赖、构建产物、本地配置和验收截图
# 用法：python scripts/package-zip.py [--out 输出路径]
import argparse
import json
import os
import time
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

EXCLUDE_DIRS = {
    "node_modules", ".git", "dist", "dist-ssr", "release", ".temp", "tasks", ".skills",
    "test-results", ".dumate", "coverage", ".vite", "__pycache__", ".pytest_cache",
    "shots",  # 验收截图只在本地留证，不进交付包
}
EXCLUDE_FILES = {"probe_db.py", ".env", ".env.local", ".DS_Store"}


def version() -> str:
    with open(os.path.join(ROOT, "package.json"), encoding="utf-8") as handle:
        return json.load(handle).get("version", "0.0.0")


def main() -> None:
    parser = argparse.ArgumentParser()
    default_name = f"KnowledgeHub-{version()}-{time.strftime('%Y%m%d')}.zip"
    parser.add_argument("--out", default=os.path.join(ROOT, "release-zip", default_name))
    args = parser.parse_args()

    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)

    count = 0
    skipped = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for current, dirs, files in os.walk(ROOT):
            dirs[:] = [d for d in dirs if d not in EXCLUDE_DIRS]
            for name in files:
                if name in EXCLUDE_FILES or name.endswith(".zip"):
                    skipped += 1
                    continue
                path = os.path.join(current, name)
                rel = os.path.relpath(path, ROOT).replace("\\", "/")
                archive.write(path, rel)
                count += 1

    size = os.path.getsize(out)
    print(f"打包完成：{out}")
    print(f"条目 {count} 个，跳过 {skipped} 个文件，大小 {size / 1024 / 1024:.2f} MB")
    print("已排除：shots/、node_modules、dist、release、.env 等")


if __name__ == "__main__":
    main()
