import { menu } from "./menu.js"
import { accountId, probe } from "./connection.js"
import { daily, reason } from "../utils/queue.js"

export const help = [
  "#TG账号、#TG状态、#TG统计、#TG版本、#TG菜单、#TG刷新菜单",
  "#TG上线、#TG下线、#TG重连、#TG测试、#TG代理测试",
  "多账号时可在命令后加账号 ID，例如 #TG重连 tg_123",
  "#TG设置 <Token> 添加或移除账号，请在可信私聊中使用",
  "#TG代理、#TG反代 后接地址设置，留空清除",
].join("\n")

export function status(state, statsOnly) {
  const bot = state?.bot
  const stats = state ? daily(bot || state) : { received: 0, sent: 0, failed: 0, limited: 0 }
  const lines = []
  if (!statsOnly) {
    lines.push(state?.status ?? "已下线")
    if (state?.error) lines.push(state.error)
    if (bot) {
      lines.push(`${bot.nickname} · 长轮询 · 登录延迟 ${state.latency} ms`,
        `运行 ${Math.floor(Date.now()/1000 - bot.stat.start_time)} 秒 · 代理${bot.options.request.proxy ? "已启用" : "未启用"}`,
        `已知好友 ${bot.fl.size} · 群聊 ${bot.gl.size}`)
    }
  }
  lines.push(`今日接收 ${stats.received} · 发送 ${stats.sent} · 失败 ${stats.failed} · 限流 ${stats.limited}`)
  return lines.join("\n")
}

export async function manage(adapter, config, msg, reply) {
  const [, command, target] = msg.match(/^#tg(\S+?)(?:\s+(?:tg_)?(\d+))?\s*$/i) ?? []
  if (command === "帮助") return reply(help)
  if (command === "版本") return reply(`Telegram 适配器 v1.4.0 · ${adapter.version}`)
  const tokens = config.token.filter(t => !target || accountId(t) === `tg_${target}`)
  if (!tokens.length) return reply("没有匹配的 Telegram 账号")
  if (tokens.length > 1 && !["状态", "统计"].includes(command))
    return reply("请在命令后指定一个账号 ID")
  const manager = adapter.connections
  const messages = []
  for (const token of tokens) {
    const id = accountId(token)
    try {
      if (command === "菜单" || command === "刷新菜单") {
        messages.push(await menu(manager.sessions.get(id)?.bot, config, command === "刷新菜单"))
      } else if (command === "状态" || command === "统计") {
        messages.push(`${id} ${status(manager.sessions.get(id), command === "统计")}`)
      } else if (command === "测试" || command === "代理测试") {
        if (command === "代理测试" && !config.proxy && !config.reverseProxy) return reply("尚未设置代理或反代")
        const ms = await probe(token, config)
        messages.push(`${id} API 可用，${ms} ms`)
      } else if (["下线", "上线", "重连"].includes(command)) {
        if (command === "下线") await reply(`正在下线 ${id}`)
        if (command !== "上线") await manager.stop(id)
        if (command === "下线") return true
        const ok = await manager.connect(token, true)
        const state = manager.sessions.get(id)
        messages.push(`${id} ${ok ? "在线" : state?.error || "连接失败"}`)
      }
    } catch (err) {
      messages.push(`${id} ${err instanceof RangeError ? err.message : reason(err)}`)
    }
  }
  return reply(messages.join("\n\n"))
}
