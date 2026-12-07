# 公众号编辑器 AI 调用指南

命令行与编辑器共享文章、素材和回执。桌面版自带 `wechat-article`；以下示例中的命令可以替换为 `"/Applications/公众号编辑器.app/Contents/MacOS/wechat-article"`。AI 可以读文稿目录、选择样式、组合效果、保存修改和导出预览。

## 把 Mac 上的当前文稿交给 AI

安装了 Codex 的 Mac 可点编辑区底部「用 Codex」，或选择「AI → 在 Codex 中继续」。新对话预填文稿引用，用户补充修改要求并发送。交接信息包含本机 id、revision 和 CLI 定位参数。

其他本机 AI 客户端可在 Mac 应用的「AI」菜单选择「复制当前文稿给 AI」（⇧⌘A）。编辑器先保存当前修改，再复制文稿 id、revision 和本机读取命令的参数。粘贴到能调用本机工具的 AI 客户端，接着写下修改要求，例如“保留正文，使用研究简报主题，将关键结论做成一张数据卡”。返回编辑器时，已保存且没有本地改动的文稿会自动显示 AI 写回的新版本。

首次连接支持 stdio MCP 的客户端，可从同一菜单选择「复制 MCP 连接配置」，将生成的服务项加入客户端的 MCP 配置。配置会使用当前应用的真实安装位置和文稿库。也可用交接信息里的 cli 命令与参数数组直接调用。

## 从零制作一篇图文

1. 运行 `wechat-article catalog`。templates、fonts、layouts 中的 id 分别用于 template、font、layout；effects 的 example 是可以放进 markdown 的完整组件。只使用目录实际返回的 id。
2. 运行 `wechat-article list` 查找已有文章。`wechat-article get '<文章 id>'` 返回正文、当前 revision 与素材名。
3. 新建时将 JSON 交给 `wechat-article save` 的标准输入，或通过 `--file` 读取。topic 可指定已有选题目录，title 是文章标题。文章会自动出现在网页列表中。

```sh
wechat-article save <<'JSON'
{
  "title": "让 AI 先问一个好问题",
  "markdown": "面对一个模糊的任务，把对话拆成三步。\n\n:::steps\n说清目标\n让 AI 先追问一个问题\n确认后再要方案\n:::"
}
JSON
```

也可以一次创建整篇排好版的稿件。将以下 JSON 传给同一个 save 命令或 MCP 的 article_save，即可载入「工作室来信」的正文、主题、字体和版式。articleTemplateId 取自 catalog.articleTemplates 的 id，仅在新建时使用。可同时传 title、markdown、template、font、layout 来覆盖模板的对应字段，主题的 template 与整篇模板的 articleTemplateId 分别从各自的目录选择。

```json
{"articleTemplateId":"studio-letter","title":"十二月工作室来信"}
```

使用 Mac 包内 CLI 时，给 save 加 --open 可在保存后请求打开该文稿。MCP 的 article_save 支持 `"openInEditor":true`。返回的 editorOpen 为 requested 表示系统已收到打开请求，unavailable 表示文稿已保存，可稍后从列表打开。打开目标使用当前本机稿库，已有本地修改会先保存。省略此选项即可在后台完成排版。

4. 从返回值获取 id 与 revision。修改文稿时提交 id、最新 revision 和要更新的字段。收到版本冲突就重新 get，比较人和 AI 的修改；不得用旧正文覆盖页面上的新改稿。
5. `wechat-article asset '<id>' '/绝对路径/插图.jpg'` 导入图片；在正文写 `![图注](插图.jpg)`。将 cover 设为已导入的 JPG/PNG 文件名，便于同步微信。每次写入后以返回的当前 revision 为准。
6. `wechat-article render '<id>' --out '/绝对路径/文章预览.html'` 生成带图片的可复制页面。省略 --out 会返回正文 HTML 和预览 HTML，含大图时优先写文件。

可在保存文稿时传入 `sourceUrl` 设置「阅读原文」链接，传入 `comments` 设置留言范围（`all` 所有人、`fans` 仅粉丝）。空字符串清除对应设置。同步草稿时这些字段会一并提交给微信。

## 正文排版

`catalog.formats`（MCP 的 `article_catalog` 返回值中的 `formats`）给出工具栏各格式的可复制语法。文字颜色和背景色使用六位十六进制色值，字号支持 12 至 36 的整数，行内单字字体支持 `[font=sans|serif|kai|mono]文字[/font]`。可以在一段文字中组合格式，例如 `[color=#185e88][font=kai]**重点**[/font][/color]`。链接使用 HTTPS。

文稿级排版可在 CLI 的 save 和 MCP 的 article_save 中直接设置。accentColor 使用六位十六进制品牌色（如 `#334455`），letterSpacing 支持 `0`、`0.05em`、`0.1em`、`0.15em`、`0.2em`，firstIndent 为 `2em`，sidePadding 的像素值可选 `8`、`16`、`24`、`32`（均传字符串）。这四项传空字符串可恢复所选主题和版式的默认值。

段落左对齐、居中、右对齐和两端对齐分别使用 `left`、`center`、`right`、`justify`。表格使用管线分列，分隔行的冒号指定列对齐，单元格内的竖线写成 `\|`。

```markdown
:::align center
[size=20]开场白[/size]
:::

| 工具 | 适合场景 |
| --- | --- |
| **引用** | 标出原话 |
```

设置封面时，先导入图片，再用 `cover` 指定素材名。可同时传 `"coverCrop":{"wide":50,"square":50}` 分别设置 2.35:1 横版和 1:1 方形取景位置。数值范围为 0–100，0 靠左或靠上，100 靠右或靠下，50 居中。同步时会按原图尺寸转换为微信草稿接口的 `cover_info.crop_percent_list`。更换图片会清除旧取景，也可用 `null` 清除自定义取景。

可用 `wechat-article drafts` 或 MCP 的 `wechat_drafts` 只读查看微信草稿箱。若返回 nextOffset，可传 `--offset` 或 MCP 的 `offset` 继续翻页。

## 微信账号

`wechat-article account` 显示本机是否设置了连接。桌面版的「公众号设置」可验证微信连接并将密钥保存到 macOS 钥匙串。源码版也可以使用「配置公众号.command」或在运行进程中设置 WECHAT_APP_ID 和 WECHAT_APP_SECRET。

```sh
wechat-article draft '<id>' --revision '<当前版本>'
wechat-article status '<id>'
```

用户明确指定对外发表这篇文章之后才执行以下命令。一个版本的发表请求只提交一次。收到“已提交”后使用 status 查询微信结果。

```sh
wechat-article publish '<id>' --revision '<当前版本>' --confirm
wechat-article status '<id>'
```

若返回 `state: retryable`，按返回消息重试草稿同步。只有返回 `canRetryNonPublic: true` 并且用户已在后台核对时，才用 `wechat-article draft <id> --revision <版本> --retry-nonpublic` 恢复非公开上传或建稿。正式发表回执不明时，请保留历史回执，在官方后台核对。若返回 blocked，先查询上一版本的发表任务。

## MCP

支持标准输入输出传输。客户端启动命令为 `wechat-article`，参数数组为 `["mcp"]`。在 GUI 客户端中可将 command 设为本机的完整可执行路径。若客户端找不到 Node，也可以使用 Node 的绝对路径作为 command，再依次传入本项目 cli.mjs 的绝对路径和 mcp。

安装到「应用程序」后的配置

```json
{
  "mcpServers": {
    "wechat-article": {
      "command": "/Applications/公众号编辑器.app/Contents/MacOS/wechat-article",
      "args": ["mcp"]
    }
  }
}
```

工具有 article_catalog、article_list、article_get、article_save、article_add_image、article_render、wechat_account、wechat_draft、wechat_publish、wechat_status。wechat_publish 要求指定 id、revision 并传 confirm=true。MCP 的图片导入路径限定为内容项目目录。stdio 协议占用标准输出，不要将界面启动命令用作 MCP 服务。

CLI 的 save 和 MCP 的 article_save 可传 `"outputMode":"static"`，将互动组件展开成可直接阅读的问答、步骤和图片。画布预览、正文复制和草稿同步均使用此设置。传 `"outputMode":"interactive"` 可恢复互动版。两种方式共用同一份可编辑的 Markdown。
