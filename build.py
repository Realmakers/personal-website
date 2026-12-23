# /// script
# requires-python = ">=3.9"
# dependencies = ["markdown>=3.5", "pyyaml>=6.0"]
# ///
"""把 content/posts/*.md 构建成 dist/index.html。

用法：
  uv run build.py build            构建
  uv run build.py new "文章标题"   新建文章草稿
  uv run build.py serve            本地预览 http://localhost:8000
"""

import json
import re
import shutil
import sys
import webbrowser
import zlib
from datetime import date
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import markdown
import yaml

ROOT = Path(__file__).resolve().parent
TEMPLATE = ROOT / "templates" / "index.html"
POSTS_DIR = ROOT / "content" / "posts"
IMAGES_DIR = ROOT / "content" / "images"
DIST = ROOT / "dist"
# 除首页外，原样复制到 dist/ 的后台与公共文件
STATIC_PAGES = ["admin.html", "shared.js"]

LATEST_COUNT = 4
COVERS = ["pc-1", "pc-2", "pc-3", "pc-4", "pc-5", "pc-6"]


def load_post(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    _, frontmatter, body = text.split("---", 2)
    meta = yaml.safe_load(frontmatter) or {}
    for key in ("title", "date"):
        if key not in meta:
            raise SystemExit(f"{path.name}: 缺少 {key} 字段")
    post_date = meta["date"]
    if isinstance(post_date, date):
        post_date = post_date.isoformat()
    slug = re.sub(r"^\d{4}-\d{2}-\d{2}-", "", path.stem)
    html = markdown.markdown(
        body, extensions=["fenced_code", "tables", "toc", "sane_lists"]
    )
    minutes = round(len(re.sub(r"<[^>]+>", "", html)) / 300) or 1
    index = zlib.crc32(slug.encode("utf-8")) % len(COVERS)
    return {
        "id": slug,
        "cat": meta.get("cat", "随想"),
        "cover": meta.get("cover", COVERS[index]),
        "date": post_date.replace("-", "."),
        "read": f"{minutes} 分钟",
        "title": meta["title"],
        "sub": meta.get("sub", ""),
        "draft": bool(meta.get("draft", False)),
        "body": [["html", html]],
    }


def esc(value) -> str:
    return (
        str(value)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def latest_markup(post: dict) -> str:
    return (
        f'          <a class="post fade" href="#/post/{post["id"]}">\n'
        f'            <time datetime="{post["date"].replace(".", "-")}">{post["date"]}</time>\n'
        "            <div>\n"
        f'              <h4>{esc(post["title"])}</h4>\n'
        f'              <p>{esc(post["sub"])}</p>\n'
        "            </div>\n"
        '            <span class="chevron">›</span>\n'
        "          </a>"
    )


def build() -> None:
    posts = sorted(
        (load_post(p) for p in POSTS_DIR.glob("*.md")), key=lambda p: p["date"], reverse=True
    )
    drafts = [p["id"] for p in posts if p["draft"]]
    posts = [p for p in posts if not p["draft"]]
    if not posts:
        raise SystemExit("content/posts/ 下没有可发布的文章")

    page = TEMPLATE.read_text(encoding="utf-8")
    posts_js = json.dumps(posts, ensure_ascii=False, indent=2)
    posts_js = posts_js.replace("</", "<\\/").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    latest = "\n".join(latest_markup(p) for p in posts[:LATEST_COUNT])

    for name, start, end, content in (
        ("POSTS", "/*__POSTS_START__*/", "/*__POSTS_END__*/", f"  var POSTS = {posts_js};"),
        ("LATEST", "<!--__LATEST_START__-->", "<!--__LATEST_END__-->", latest),
    ):
        pattern = re.escape(start) + r".*?" + re.escape(end)
        if not re.search(pattern, page, re.S):
            raise SystemExit(f"模板里找不到 {name} 标记")
        page = re.sub(
            pattern, lambda _m, s=start, c=content, e=end: f"{s}\n{c}\n  {e}", page, flags=re.S
        )

    DIST.mkdir(exist_ok=True)
    (DIST / "index.html").write_text(page, encoding="utf-8")
    for name in STATIC_PAGES:
        src = ROOT / "templates" / name
        if src.is_file():
            (DIST / name).write_text(src.read_text(encoding="utf-8"), encoding="utf-8")
    if IMAGES_DIR.is_dir():
        shutil.copytree(IMAGES_DIR, DIST / "images", dirs_exist_ok=True)
    cname = ROOT / "CNAME"
    if cname.is_file():
        shutil.copy(cname, DIST / "CNAME")

    print(f"已生成 dist/index.html（含后台 admin.html）：{len(posts)} 篇文章")
    for post in posts:
        print(f"  {post['date']}  {post['title']}")
    for slug in drafts:
        print(f"  （草稿未发布）{slug}")


def new(title: str) -> None:
    path = POSTS_DIR / f"{date.today().isoformat()}-{title}.md"
    path.write_text(
        "---\n"
        f'title: "{title}"\n'
        'sub: "一句话摘要"\n'
        f"date: {date.today().isoformat()}\n"
        'cat: "随想"\n'
        "draft: true\n"
        "---\n\n"
        "## 小标题\n\n正文。\n",
        encoding="utf-8",
    )
    print(f"已创建 {path.relative_to(ROOT)}，写完后把 draft 改成 false 再构建")


def serve() -> None:
    if not (DIST / "index.html").is_file():
        build()
    url = "http://localhost:8000"
    print(f"预览地址：{url}，按 Ctrl+C 停止")
    try:
        webbrowser.open(url)
    except Exception:
        pass
    handler = lambda *a, **k: SimpleHTTPRequestHandler(*a, directory=str(DIST), **k)
    ThreadingHTTPServer(("", 8000), handler).serve_forever()


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else "build"
    if command == "build":
        build()
    elif command == "new":
        new(" ".join(sys.argv[2:]) or "未命名")
    elif command == "serve":
        serve()
    else:
        raise SystemExit(f"未知命令：{command}")
