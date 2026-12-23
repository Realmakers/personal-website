# 个人求职博客

页面设计沿用 `templates/index.html`（苹果风多页面版），文章全部来自 `content/posts/` 下的 Markdown 文件。

## 目录

```
content/posts/    文章，一篇一个 .md
content/images/   文章里引用的图片，写 /images/xxx.png
templates/        页面模板（不要直接改 dist/）
build.py          构建脚本
CNAME             自定义域名（从 CNAME.example 复制后改成你的域名）
.github/          推送到 GitHub 后自动发布
```

## 写文章

```
uv run build.py new "文章标题"
```

会在 `content/posts/` 下生成一个草稿。文件头部是文章信息，正文用 Markdown 写：

```markdown
---
title: "文章标题"
sub: "一句话摘要，显示在列表里"
date: 2026-12-23
cat: "数据治理"
draft: false
---

## 小标题

正文，支持 **加粗**、`代码`、列表、引用、图片和代码块。

> 引用
```

| 字段 | 说明 |
| --- | --- |
| `title` | 必填，标题 |
| `date` | 必填，发布日期，列表按它倒序 |
| `sub` | 摘要 |
| `cat` | 分类，默认「随想」 |
| `cover` | 封面配色，`pc-1` 到 `pc-6`，不填自动分配 |
| `draft` | `true` 时不发布，默认 `false` |

## 本地预览

```
uv run build.py build
uv run build.py serve
```

打开 http://localhost:8000 查看。

## 发布

第一次需要做三件事，都在 GitHub 网页上操作：

1. 新建一个仓库，把 `blog/` 目录推上去（`main` 分支）。
2. 仓库 Settings → Pages → Source 选 **GitHub Actions**。
3. 仓库 Settings → Pages → Custom domain 填你的域名，并在域名服务商处按提示添加解析记录。

之后每次发布只需：

```
git add -A
git commit -m "发布新文章"
git push
```

推送后 GitHub Actions 会自动构建并发布，通常一两分钟生效，可以在仓库的 Actions 页面看进度。

如果暂时没有自己的域名，网站会先通过 `https://<用户名>.github.io/<仓库名>/` 访问。
