# 随记写作

生活页的“随记”从 `_notes/*.md` 自动读取，按日期从新到旧排列。日常随笔、影评和读后感都放在这里。

## 新增一篇

在 `_notes/` 新建一个使用英文短横线命名的 Markdown 文件，例如 `a-film-afterthought.md`：

```yaml
---
layout: article
title: 一部电影之后
description: 用一两句话概括这篇随记，显示在生活页列表和分享摘要里。
date: 2026-12-05
category: 影评
tags: [电影, 生活]
---
```

在 front matter 后直接写 Markdown 正文。页面会生成文章标题，正文从 `##` 开始。`category` 可使用“日常”“影评”“读后感”等名称；`tags` 填相关关键词。

文章地址为 `/daily/notes/文件名.html`。列表、篇数、目录、相邻随记导航和站点地图会自动更新。随记不会进入工程笔记的归档、搜索或技术 RSS。

## 测试文章与评论

当前测试文章是 [`a-page-to-begin.md`](../_notes/a-page-to-begin.md)，可直接替换其标题、摘要和正文，也可删除后另建文章。

- `status: 测试文章` 会在列表和正文标题下显示测试标记，正式发布时可删掉。
- `comments: false` 关闭该篇评论；不设置时沿用站点评论系统。

## 本地验证

```sh
bundle exec jekyll build --strict_front_matter
node scripts/check-site.mjs
git diff --check
```
