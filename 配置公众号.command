#!/bin/zsh
set -eu
print '绑定微信公众平台开发者账号。AppSecret 将由 macOS 钥匙串收取。'
printf 'AppID：'
IFS= read -r wx_appid
if ! [[ "$wx_appid" =~ '^wx[[:xdigit:]]{16}$' ]]; then
  print -u2 '请输入以 wx 开头的完整公众号 AppID。'
  exit 1
fi
print '请在钥匙串提示中输入公众号 AppSecret，输入时不会显示。'
/usr/bin/security add-generic-password -a "$wx_appid" -s 'local.wechat-article-editor' -l '公众号编辑器 · 微信 AppSecret' -U -w
umask 077
account_dir="$HOME/.config/wechat-article-editor"
mkdir -p "$account_dir"
account_file=$(mktemp "$account_dir/.account.XXXXXXXX")
trap 'rm -f "$account_file"' EXIT
printf '{"appId":"%s"}\n' "$wx_appid" > "$account_file"
mv -f "$account_file" "$account_dir/account.json"
print '已保存本机账号配置。刷新公众号编辑器即可使用。'
