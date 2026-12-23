# 个人求职博客

页面设计沿用 `templates/index.html`（苹果风多页面版），文章全部来自 `content/posts/` 下的 Markdown 文件。

## 目录

```
content/posts/    文章，一篇一个 .md
content/images/   文章里引用的图片，正文里写 images/xxx.png
templates/        页面模板：index.html 前台、admin.html 后台、shared.js 公共配置（不要直接改 dist/）
build.py          构建脚本
extras/           全站统计接口的参考实现（可选，不会被部署）
CNAME             自定义域名（从 CNAME.example 复制后改成你的域名）
.github/          推送到 GitHub 后自动发布
```

发布后 `/` 是前台，`/admin.html` 是管理后台（前台页面不提供入口，需要直接访问这个地址），`shared.js` 是前后台共用的配置文件。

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

## 管理后台

后台地址是 `https://<用户名>.github.io/<仓库名>/admin.html`，不需要服务器：登录靠 GitHub Token，文章直接以 Markdown 提交到仓库，每次保存都会触发一次自动构建。

第一次使用：

1. GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate new token。
2. Repository access 选 **Only select repositories**，只勾选本站仓库。
3. Permissions：**Contents** 设为 Read and write，**Actions** 设为 Read and write（用于显示构建状态和一键重跑部署）。
4. 打开 `admin.html`，粘贴 Token 登录。只有 `shared.js` 里 `adminLogin` 指定的 GitHub 账号可以进入。

后台能做的事：

- **写新文章 / 编辑已有文章**：所见即所得编辑器，支持标题、加粗、列表、引用、代码、表格，粘贴或拖入图片会自动上传到 `content/images/`。
- **保存草稿或发布**：草稿不会出现在网站上；发布后右上角会弹出部署进度面板，实时显示 GitHub Actions 正在执行哪一步（拉取代码、生成页面、发布等）以及对应的实际命令，并给出「详细进度见 GitHub Actions」的链接。部署成功或失败都会明确提示：成功后显示「查看网站」，失败后显示「重新部署」和「查看构建详情」。整个过程通常 1–2 分钟。
- **上传图片**：粘贴或拖入图片时会显示上传进度（第几张 / 共几张），完成后提示成功。
- **查看文章列表**：标题、分类、日期、状态，以及每篇文章的阅读、点赞、分享次数，点击数字可以修正。
- **重新部署**：GitHub 偶发会出现构建成功但发布步骤失败的情况，页面顶部会提示「构建失败，点击重跑」，也可以随时点「重新部署」重新触发。Token 没有 Actions 写入权限时会自动改为打开 GitHub Actions 页面，手动点 Re-run all jobs 即可。

关于统计数据：GitHub Pages 没有数据库，默认情况下阅读、点赞、分享保存在访客自己的浏览器里（`shared.js` 中 `stats.provider: 'local'`），开箱即用但不是全站汇总。如果需要真实的全站数据，把 `extras/stats-worker.js` 部署成一个小服务（文件内有步骤和接口约定），然后把 `stats.provider` 改成 `'custom'` 并填上 `stats.endpoint`。

Token 只保存在浏览器里，不会写进仓库；不勾选「保持登录」时关闭标签页即失效。

## 评论与联系

- 每篇文章和每个作品页底部都可以显示评论区，访客可匿名留言。评论必须存在服务端，所以默认关闭；开启方式二选一（在 `shared.js` 的 `comments` 里配置）：
  - `provider: 'custom'`：使用 `extras/stats-worker.js` 这个服务（和统计共用一个地址），支持匿名评论、蜜罐反垃圾和每 IP 每分钟 5 条的限流。删除评论需要在后台「评论管理」里填入服务端设置的 `ADMIN_KEY`。
  - `provider: 'giscus'`：基于 GitHub Discussions，不需要自己部署，但评论者要登录 GitHub。先在仓库 Settings 里开启 Discussions，再到 https://giscus.app 生成 `repoId` 和 `categoryId` 填入配置。
- 作品页的「交流这个项目」、文章列表的「订阅更新」、文章页的「与我讨论」点击后会在按钮下方弹出微信和微信公众号二维码，图片在 `content/images/wechat-qr.png` 与 `content/images/wechat-mp-qr.jpg`。
- 页脚「联系」栏显示同样两张二维码；页面「有想法？」部分的邮箱按钮在 `templates/index.html` 中修改。
