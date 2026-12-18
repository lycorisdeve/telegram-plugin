<div align="center">

# TRSS-Yunzai Telegram Plugin

TRSS-Yunzai Telegram Bot 适配器 插件

[![访问量](https://visitor-badge.glitch.me/badge?page_id=TimeRainStarSky.Yunzai-Telegram-Plugin&right_color=red&left_text=访%20问%20量)](https://github.com/TimeRainStarSky/Yunzai-Telegram-Plugin)
[![Stars](https://img.shields.io/github/stars/TimeRainStarSky/Yunzai-Telegram-Plugin?color=yellow&label=收藏)](../../stargazers)
[![Downloads](https://img.shields.io/github/downloads/TimeRainStarSky/Yunzai-Telegram-Plugin/total?color=blue&label=下载)](../../archive/main.tar.gz)
[![Releases](https://img.shields.io/github/v/release/TimeRainStarSky/Yunzai-Telegram-Plugin?color=green&label=发行版)](../../releases/latest)

[![访问量](https://profile-counter.glitch.me/TimeRainStarSky-Yunzai-Telegram-Plugin/count.svg)](https://github.com/TimeRainStarSky/Yunzai-Telegram-Plugin)

</div>

## 项目说明

本插件在 [TRSS-Yunzai](https://github.com/TimeRainStarSky/Yunzai) 中通过长轮询接收 Telegram 更新，把私聊、群聊、频道消息和按钮回调转换成云崽事件。账号、好友和群继续使用 `tg_` 前缀，例如 `tg_123` 和 `tg_-100123`。

- 使用 Node.js ESM、`node-telegram-bot-api` 和宿主提供的 `image-size`。Node.js 版本跟随 TRSS-Yunzai，本地测试使用 Node.js 24。
- `index.js` 注册插件和管理指令。`adapter/` 负责账号连接、事件、群成员、命令菜单和消息收发，`message.js` 处理文本实体与拆分，`utils/` 处理键盘、附件、原生消息和队列。
- 由宿主直接加载源码，无独立构建产物。包管理工具为 pnpm。

## 安装与设置

1. 将本项目放在云崽根目录下的 `plugins/Telegram-Plugin/`，更新时请同时复制 `adapter/`、`utils/`、`index.js`、`message.js` 和 `package.json`。已有其他 Telegram 适配器时，请避免让两个实例同时轮询同一个账号。
2. 在云崽根目录执行 `pnpm install`，启动或重启云崽。
3. 在 [BotFather](https://t.me/BotFather) 发送 `/newbot` 创建机器人。建议在宿主的 `config/Telegram.yaml` 中将 Token 写入原有的 `token` 列表并重启。也可以通过可信的私聊使用设置指令，注意宿主和聊天记录可能保留原文。

默认管理权限为 `master`。原配置字段保持不变。

| 指令 | 用途 |
| --- | --- |
| `#TG帮助`、`#TG版本` | 查看命令帮助、适配器及 SDK 版本 |
| `#TG账号` | 查看已配置的账号 ID，隐藏密钥 |
| `#TG设置 <Token>` | 首次输入会验证并连接，再次输入同一个 Token 会立即下线并移除配置 |
| `#TG代理 http://127.0.0.1:7890` | 设置正向代理，单独发送 `#TG代理` 清除，重连后生效 |
| `#TG反代 https://example.org/api` | 设置 Bot API 根地址，单独发送 `#TG反代` 清除，重连后生效 |
| `#TG状态`、`#TG统计` | 查看连接状态、启动延迟、运行时长、已知好友与群数量，或仅看当日统计 |
| `#TG上线`、`#TG下线`、`#TG重连` | 切换当前进程内的连接状态。下线保留配置，下次重启仍会连接 |
| `#TG测试`、`#TG代理测试` | 用当前配置调用 `getMe` 检查可达性和耗时。代理测试还检查是否已配置代理或反代 |
| `#TG菜单`、`#TG刷新菜单` | 查看本地菜单或发布私聊、群聊两个作用域的命令 |

多账号时，状态和统计默认列出全部账号。对单个账号执行操作时在命令后加 ID，例如 `#TG重连 tg_123` 或 `#TG刷新菜单 123`。若对当前聊天使用的机器人执行下线，需从其他已连接的账号操作上线，或重启云崽。

反代地址无需添加 `/bot<Token>`。反代可以读取请求中的凭据，务必使用可信服务。

### 命令菜单

默认映射为 `/start` 和 `/help` → `#帮助`，`/sign` → `#签到`，`/status` → `#状态`，`/music` → `#点歌`。插件保留参数，具体功能仍由相应云崽插件处理。可在 `config/Telegram.yaml` 添加以下可选设置。自定义作用域会替换该作用域的默认映射，空映射 `{}` 可关闭该作用域的转换。

```yaml
commands:
  private:
    start: "#帮助"
    music:
      target: "#点歌"
      description: "搜索歌曲"
  group:
    help: "#帮助"
    sign: "#签到"
```

配置加载后映射立即生效。执行 `#TG刷新菜单` 才会调用 [setMyCommands](https://core.telegram.org/bots/api#setmycommands) 覆盖该账号的私聊与群聊菜单。两次请求依次执行，失败时可能只有第一个菜单已生效。仅在本地查看菜单不会写入 Telegram。

### 连接和重试

- 首次 `getMe` 和 `getUpdates` 均成功后才发布上线事件。已配置账号遇到网络故障或 409 冲突会按 1、2、4 秒递增重试，最长间隔 60 秒。冲突时请检查其他实例或 webhook，插件不会移除 webhook。400、401、403、404 会停止该账号的轮询，修复后执行重连。
- 每个账号按聊天分别排队，收发互不阻塞。图片、相册、后续文字和编辑事件按接收顺序派发。每个账号最多同时下载 3 个附件。
- Telegram 明确返回 429 和 `retry_after` 时按指定秒数等待，单次调用最多重试两次。网络超时可能已送达，因此不会自动重发。重连后请重新获取好友和群对象，旧客户端不能操作新连接。
- 统计在进程内保存，按本机日期重置，重启清空。接收和发送按单条消息计，相册按条目计。发送失败按调用次数计。

## 消息与回调

- 支持引用、提及、图片、语音、音频、视频、文件、贴纸和动图。媒体说明也会解析为文本段。回复话题消息时保留话题 ID。
- `@机器人用户名`、回复机器人和 `/help@机器人用户名` 都会标记 `atBot`。支持机器人别名。定向命令移除本机器人的用户名后再匹配菜单。未映射的命令仍交给云崽处理。
- 照片、静态贴纸和 `getAvatarUrl()` 返回的头像下载成功后使用云崽支持的 `base64://` 格式，避免暴露带密钥的 Telegram 下载地址。附件段包含 `file_id`、`name` 和 `getFile()`，可通过 `await e.file.getFile()` 读取 Buffer。下载上限为 20 MB。相同账号可直接复用 `file_id`，跨账号发送需要读取文件内容。
- 普通文本按 4096 个 UTF-16 单元保守拆分。超过 1024 个单元的媒体说明会在附件后单独发送。图片超过配置尺寸或无法识别尺寸时按文件发送。
- `segment.markdown(...)` 使用 [Telegram MarkdownV2](https://core.telegram.org/bots/api#markdownv2-style)。仅当 Telegram 明确返回文本实体解析错误时，才以纯文本重发该段。

### 发送带内联按钮的消息

```js
await e.reply([
  segment.markdown("*请选择操作*"),
  segment.button([
    { text: "确认", callback: "confirm", style: "success" },
    { text: "文档", link: "https://core.telegram.org/bots/api" },
  ]),
], true)
```

内联按钮每个只能包含一个动作。支持 `callback`、`link`、`input`、`web_app` 和 `copy_text` 等。回调数据为 1–64 个 UTF-8 字节。`input` 需要机器人已启用 Inline Mode。键盘只附在最后一条消息上。

按钮可加 `clicked_text`、`remove_on_click`、`toast` 或 `alert`。内联回调支持按用户 ID 限制和超时，分页示例如下。

```js
await e.reply(["搜索结果", {
  type: "button",
  user_id: e.user_id,
  expires_in: 120,
  pages: [
    [{ text: "第一首", callback: "song:1", clicked_text: "已选择", toast: "选择成功" }],
    [{ text: "第二首", callback: "song:2", remove_on_click: true, alert: "已选择第二首" }],
  ],
}])
```

分页按钮会直接编辑原键盘。带扩展行为的按钮使用 `tgk:` 保留前缀及进程内随机标识，默认有效一小时，每账号最多保存 2000 个标识。过期、重连或缓存淘汰后点击会提示失效。用户限制仅适用于回调按钮，业务操作仍须校验权限。

### 处理按钮点击

```js
Bot.on("notice.button", async e => {
  if (e.bot?.adapter?.id !== "Telegram" || e.button_data !== "confirm") return
  if (e.chat) await e.reply("已确认", true)
})
```

适配器自动应答回调，原始数据保存在 `e.raw`，不会将回调内容作为聊天命令执行。涉及权限的操作仍需由业务插件检查点击者身份。仅含 `inline_message_id` 的回调没有目标聊天，`e.reply()` 返回 `false`。

普通回复键盘可使用 `{ type: "keyboard", data: [["确认", "取消"]], options: { one_time_keyboard: true } }`。另支持 `{ type: "hide_keyboard" }` 和 `{ type: "force_reply", placeholder: "请输入" }`。

### 引用、编辑、相册

```js
const chat = e.group || e.friend
const sent = await e.reply("正在查询", true)
await chat.editMsg(sent.message_id[0], "查询完成")

const original = await e.getReply?.()
const cached = await chat.getMsg(e.message_id)
await chat.sendFile(Buffer.from("hello"), "hello.txt")
```

- 每个账号在内存中保留最近 500 条原始消息，按聊天和消息 ID 隔离，未命中时 `getMsg` 返回 `false`。引用消息直接使用 Telegram 附带的内容。只有机器人有权编辑的消息可修改。编辑媒体说明时可传 `{ caption: true }`，编辑按钮可仅传按钮段。
- 连续可发送的图片、视频按 2–10 个合并成相册，需附键盘的末项单发。接收相册在最后一个条目到达 350 毫秒后聚合，满 10 项立即分发。延迟更久的条目可能另成一组。查看 `e.message_ids` 获取整组 ID，调用 `await e.recall()` 申请整组撤回。发送回执的 `message_id` 数组也可直接传给 `chat.recallMsg()`。

### 原生消息与互动

下面是独立示例，适用于事件处理函数。

```js
await e.sendChatAction("typing")
await e.react("👍") // 传 null 清除，第二个参数为是否放大
await e.reply({ type: "html", text: "<b>查询完成</b>" })
await e.reply({ type: "rich", text: "重要通知", entities: [{ type: "bold", offset: 0, length: 2 }] })
await e.reply({ type: "location", latitude: 31.23, longitude: 121.47 })
await e.reply({ type: "contact", phone_number: "+10000000000", first_name: "示例" })
await e.reply({ type: "poll", question: "选哪天？", options: ["周六", "周日"] })
await e.reply({ type: "quiz", question: "1 + 1 等于几？", options: ["1", "2"], correct_option_ids: [1] })
```

`chat.stopPoll(messageId)` 可结束投票，`chat.react(messageId, emoji)` 可回应指定消息。接收位置、联系人和投票时保留原始字段。超长 HTML 或 MarkdownV2 的标签可能跨越分段，解析失败时回退到原文。需要跨段保留样式时建议用 `rich` 的 UTF-16 实体范围。

在 BotFather 中启用 Inline Mode 后，插件可以响应内联搜索。

```js
Bot.on("notice.inline_query", async e => {
  if (e.bot?.adapter?.id !== "Telegram") return
  await e.answer([{
    type: "article", id: "example", title: "发送查询文字",
    input_message_content: { message_text: e.query || "你好" },
  }], { cache_time: 0, is_personal: true })
})
```

其他更新可监听 `notice.chosen_inline_result`、`notice.poll`、`notice.poll_answer`、`notice.message_reaction` 和 `notice.message_reaction_count`。通过 `e.raw` 读取原始更新。内联结果反馈、成员与反应更新取决于机器人设置和 Telegram 授权。

### 群管理和成员事件

以下接口供业务插件调用。调用前由业务插件验证操作者的身份和权限，并确保机器人拥有相应的 Telegram 管理权。适配器不会自动提升权限。

| 接口 | 行为 |
| --- | --- |
| `e.group.getInfo()` | 查询 Telegram 聊天信息 |
| `e.group.getMemberMap()` | 获取已见成员的缓存快照，不保证覆盖全群 |
| `e.member.getInfo()`、`e.group.getMemberInfo(id)` | 查询当前角色和权限，保留 Telegram 返回的原始权限字段 |
| `e.member.mute(seconds)`、`e.group.muteMember(id, seconds)` | 超级群禁言，默认 600 秒。0 解除限制。为避免意外永久限制，接受 60 秒至 366 天 |
| `e.group.kickMember(id, reject)` | 默认移出并允许再加入，明确传 `true` 才封禁 |
| `e.group.setAdmin(id, enable)` | 默认仅请求 `can_manage_chat`，可传明确的权限对象或 `false` 撤销管理权 |
| `e.group.setCard(id, title)` | 普通成员使用成员标签，需 `can_manage_tags`。管理员使用自定义头衔，受 Telegram 提升关系限制 |
| `e.group.pinMsg(id, silent)`、`e.group.unpinMsg(id)` | 置顶或取消置顶指定消息 |

群通知包括 `notice.group.increase`、`notice.group.decrease`、`notice.group.admin`、`notice.group.ban` 和 `notice.group.member_update`。可用 `e.operator_id`、`e.old_chat_member` 和 `e.new_chat_member` 查看变更。编辑消息发送 `notice.group.message_edit` 或 `notice.friend.message_edit`，不会再次触发普通指令。

## 本地验证

在插件目录执行 `node --check index.js` 和 `node --check message.js` 检查入口和消息处理模块的语法。启动云崽后，使用 `#TG状态` 查看账号连接状态。

## 参考项目与文档

本次适配参考了 [A-Kevin1217/Telegram-Plugin](https://github.com/A-Kevin1217/Telegram-Plugin) 的消息与按钮功能、[LyricalNanoha/Yunzai-Telegram-Plugin](https://github.com/LyricalNanoha/Yunzai-Telegram-Plugin) 的提及与代理处理，以及 [Telegram Bot API 文档](https://core.telegram.org/bots/api)。
