# Contributors 头像图片逻辑梳理

> 对应源码：`.github/workflows/update-contributors.yml`（生成/提交链路）、`contributors.svg`（产物）
> 结论基于本仓库当前内容实测（2026-11-03），不是 action 官方文档的推断。

## 1. 一句话结论

头像不是运行时去请求的，而是 **GitHub Actions 每周一调一次 GitHub Contributors API，把每个贡献者的头像图片下载下来、base64 内嵌进 `contributors.svg`，再自动提交回 main**。但仓库里没有任何文档引用这个 SVG，所以它目前是「只生产、不消费」的孤儿产物。

## 2. 触发与运行环境

`.github/workflows/update-contributors.yml:4-5`：

```yaml
on:
  schedule:
    - cron: '0 0 * * 1'
```

- 每周一 00:00 UTC 触发一次。
- **没有 `workflow_dispatch` / `push` 触发器**，所以 GitHub UI 上无法手动 "Run workflow"，只能等定时任务，或对已产生的 run 执行 re-run。
- `.github/workflows/update-contributors.yml:7-8` 声明 `permissions: contents: write`，供最后一步推送提交。
- 定时 workflow 只在**仓库默认分支**上运行，因此实际作用分支取决于默认分支设置（`origin` 指向 `https://github.com/LukeWang166/personal-agent.git`）。

## 3. 三步流水线

| 步骤 | 位置 | 作用 |
|---|---|---|
| 1. checkout | `.github/workflows/update-contributors.yml:14-16` | `actions/checkout`（固定 SHA，v6.0.2），用 `GITHUB_TOKEN` 拉仓库 |
| 2. 生成 SVG | `.github/workflows/update-contributors.yml:18-22` | `jaywcjlove/github-action-contributors`（固定 SHA），`output: contributors.svg`、`repository: ${{ github.repository }}` |
| 3. 自动提交 | `.github/workflows/update-contributors.yml:24-28` | `stefanzweifel/git-auto-commit-action`（v5），只提交 `contributors.svg`，message `docs: update contributors`，`branch: main` |

workflow 未覆写 action 的默认参数，故取默认值：`svgWidth=740`、`avatarSize=24`、`avatarMargin=5`、`truncate=12`、`count` 不限（上限 100）、`filter-author` 未设置（不过滤 bot）。

## 4. 头像图片从哪里来、怎么变成 SVG 里的图

1. **列表来源**：action 调用 GitHub REST `GET /repos/{owner}/{repo}/contributors`（List repository contributors），带 `GITHUB_TOKEN`。该接口默认按 contributions 降序返回，所以 SVG 第一个就是贡献最多的 `claude-code-best`（`contributors.svg:8`）。
2. **头像地址**：接口返回每个用户的 `avatar_url`（形如 `https://avatars.githubusercontent.com/u/<id>?v=4`）。
3. **下载 + 编码**：action 下载 `avatar_url` 指向的图片，直接 base64 编码后写进 `<image>` 的 `xlink:href="data:image/<mime>;base64,..."`。这正是单文件 3.5 MB 的来源。
4. **为什么内嵌而不是外链**：图片数据在文件内部，SVG 被 `<img>` 或 README 引用时不产生额外请求，也不依赖 GitHub 头像 CDN（规避防盗链、隐私追踪、离线下失效）。代价是体积大、每次全量重写。
5. **MIME 标注不可靠**：47 个 `<image>` 全部标成 `data:image/apng`，但解码实际字节是 **22 个真 PNG + 25 个 JPEG**（无 GIF/APNG）。浏览器按 magic bytes 解码所以能显示，但不能按标注判断格式。

## 5. SVG 产物结构（实测）

- 根元素：`width="740" height="102"`，含 `<style>.contributor-link { cursor: pointer; }</style>`（`contributors.svg:1-7`）。
- 每个贡献者 = 一个 `<a>` 包一个 `<image>`（`contributors.svg:8-9` 为第一组）：
  - `<a xlink:href="https://github.com/<login>" ... id="<login>" target="_blank" rel="nofollow sponsored">`
  - `<image x="…" y="…" width="24" height="24" xlink:href="data:image/apng;base64,…"/>`
- 数量：47 组（`<a>` / `<image>` 各 47 个）。
- 排布：按 29px 网格（24 头像 + 5 间距）排成 3 行，`y = 5 / 34 / 63`，每行 21 / 21 / 5 个；`x` 从 5 起，最大 585。
- 源图：PNG 样本为 174×174（从 IHDR 读出），JPEG 未解析但同样是方形；显示统一缩放为 24×24。
- 体积：整文件 3,525,656 字节；单头像解码后 543 B ~ 325 KB，平均约 56 KB。
- 无 `<title>` / `<desc>`；`<a>` 里也没有可见用户名（纯头像墙）。

## 6. 提交侧的证据链

- `git log --all -- contributors.svg` 共 37 个提交，时间跨度 2026-04-06 ~ 2026-08-24。
- 其中 34 个 message 为 `docs: update contributors`；33 个的 author 是 `claude-code-best <272536312+claude-code-best@users.noreply.github.com>`，committer 是 `github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>`。
- 这是 `git-auto-commit-action` 的默认身份行为：checkout 用 `GITHUB_TOKEN`，提交 author 取触发者（仓库所有者的 GitHub noreply 邮箱），committer 固定为 `github-actions[bot]`。所以 `git log` 里一大串同 message、同 author 的提交是预期现象。
- 另有 3 个功能 PR 提交（mcjjin / guunergooner / HitMargin）在 history simplification 中被计入该文件变更，是合并历史的副作用，并非有人手动编辑头像。

## 7. 消费方现状：目前没有任何引用

全仓库搜索 `contributors.svg`（排除 `.git`、`node_modules` 和文件自身）只命中 workflow 的两处配置（`.github/workflows/update-contributors.yml:21`、`:27`）。README、`docs/`、`Friends.md` 都没有引用。

也就是说：头像逻辑「生产端」完整，「展示端」缺失。要真正展示，需要在 README 或 docs 里引用，例如：

````markdown
![Contributors](contributors.svg)
````

````html
<img src="contributors.svg" alt="Contributors" />
````

## 8. 已知风险与可调项

| 问题 | 说明 | 处理方式 |
|---|---|---|
| 仓库体积膨胀 | 每周全量重写 3.5 MB base64 SVG，git 难以有效 delta | 用 `count` 限制人数；或改用 action 的 `htmlList`/`htmlTable` 输出外链头像；或停用该 workflow |
| MIME 标注错误 | 全部标 `image/apng`，实际混有 JPEG | 浏览器可用，但不要按 MIME 判断格式 |
| 无法手动触发 | 只有 `schedule` | 补 `workflow_dispatch:` |
| 无人引用 | 生成物是孤儿 | 在 README/docs 引用，或删掉 workflow + svg |
| 未过滤 bot | `filter-author` 未设置 | 需要时传正则，如 `filter-author: '\[bot\]'` |
| 历史已压缩 | 当前分支只剩 9 个提交，svg 的 37 次变更不在当前分支历史里 | 追溯用 `git log backup/1025_log-before-squash -- contributors.svg` |

## 9. 关键位置索引

- `.github/workflows/update-contributors.yml:4-5` — 每周一 cron
- `.github/workflows/update-contributors.yml:7-8` — `contents: write`
- `.github/workflows/update-contributors.yml:14-16` — checkout
- `.github/workflows/update-contributors.yml:18-22` — contributors action（输出 `contributors.svg`）
- `.github/workflows/update-contributors.yml:24-28` — 自动提交到 main
- `contributors.svg:1-7` — SVG 根元素与 740×102 画布
- `contributors.svg:8-9` — 单个贡献者节点样例（`<a>` + base64 `<image>`）
