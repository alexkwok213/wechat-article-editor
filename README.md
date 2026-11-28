# 公众号编辑器

独立的本机公众号图文工具。桌面版和网页版共用排版引擎，作者可以选模板、字体与版式，插入对照卡、图集、互动题等组件，AI 通过 CLI 或 MCP 操作同一批文章。文章和配图保存在对应选题的「公众号编辑器」子目录。

## 使用

从 [GitHub Releases](https://github.com/alexkwok213/wechat-article-editor/releases) 下载 Apple 芯片版 DMG。打开镜像后，将「公众号编辑器」拖到「应用程序」。当前预览版尚未通过 Apple 公证，macOS 可能会阻止首次打开。运行环境已随应用提供。在顶部「公众号设置」完成绑定，已配置的账号会复用本机钥匙串。[桌面安装与绑定指南](desktop/使用指南.md)

构建目标为 Apple 芯片、macOS 14 及以上。在源码目录运行 `./desktop/build-macos.sh` 可以重新生成内含应用的 DMG 安装包。日常使用请打开「应用程序」中的公众号编辑器。当前应用和安装包均使用 Apple Development 证书签名，尚未进行 Apple Developer ID 签名和公证。首次读取已有文稿时，系统可能会询问是否允许访问「下载」文件夹。图标采用当前 macOS 的系统圆角，在 macOS 14 或 15 可能显示为方形。

源码版可下载仓库或使用 Git 克隆。在项目目录用 Node.js 24 以上版本运行 `npm ci` 和 `npm start`，然后打开本机 4317 端口。[打开网页版](http://127.0.0.1:4317/)

网页内选文章或新建，编辑正文、署名和摘要，选择模板、字体和排版，插入互动效果。新文章在设置封面后可同步微信。样式和客户端可用字体共同决定最终显示，图片、交互和排版可以用「复制正文」进入微信实际预览。

AI 可直接运行 `wechat-article catalog` 查询所有样式和效果。MCP 客户端使用 `wechat-article mcp`。[AI 调用示例与 MCP 配置](AI调用.md)

## 连接公众号与发表

1. 在微信开发者后台查看自己公众号的 AppID、AppSecret 和接口权限。如微信要求 IP 白名单，添加运行编辑器的出口公网 IP。
2. 在编辑器右上角点「发表 → 绑定公众号」，也可双击「配置公众号.command」。AppID 保存在本机用户配置目录，AppSecret 存放于 macOS 钥匙串的 local.wechat-article-editor 项。配置完成后刷新编辑器。服务部署也可以通过进程环境变量 WECHAT_APP_ID 与 WECHAT_APP_SECRET 指定一组账户凭据。
3. 在目标文章中上传并选择封面，然后同步草稿，或点击发表并确认。同步操作保存或更新可编辑草稿。点击发表时，编辑器按已确认的本地版本新建专用草稿并提交，保留你此前在微信后台手动修改的草稿。提交后用状态查询查看最终结果。接口发表和向订阅者群发是两个独立的微信操作。
4. 微信自 2025 年 7 月起回收个人主体、企业主体未认证及不支持认证账号的相关发布接口权限。草稿和发表权限以该公众号实际接口返回为准。缺少发表权限时，可使用草稿箱或复制到公众号后台手动发表。[微信草稿管理](https://developers.weixin.qq.com/doc/subscription/guide/product/draft.html) · [微信发布能力与账号范围](https://developers.weixin.qq.com/doc/subscription/guide/product/publish.html)

回执显示上一版本仍在处理中时，可继续查状态。若微信未返回正文上传或草稿更新结果，可以重试。如果提示核对封面素材或新草稿，请先到后台查看，确认后可重试该非公开操作；可能会出现第二份素材或草稿。正式发表提交失去回执时，须到公众号后台核对，保留原回执以防重复发表。

## 本地设置

默认内容根目录为 ~/Downloads/work/OPCroad/01-内容项目。WECHAT_EDITOR_ROOT 可指定另一个绝对目录；WECHAT_EDITOR_PORT 可修改网页端口。CLI 和网页需要使用同一内容根目录。回归测试命令为 `npm test`。
