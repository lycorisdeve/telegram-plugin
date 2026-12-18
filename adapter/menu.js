import { call } from "../utils/queue.js"

const defaults = { start: "#帮助", help: "#帮助", sign: "#签到", status: "#状态", music: "#点歌" }

export function mappings(config, scope) {
  return config.commands?.[scope] ?? defaults
}

export function mapCommand(data, config) {
  const first = data.message.find(i => i.type !== "reply")
  if (first?.type !== "text" || !["group", "private"].includes(data.message_type)) return
  const match = first.text.match(/^\/([a-zA-Z0-9_]+)(?=\s|$)/)
  if (!match) return
  const commands = mappings(config, data.message_type)
  const key = match[1].toLowerCase()
  if (!Object.hasOwn(commands, key)) return
  const value = commands[key]
  const target = typeof value === "string" ? value : value?.target
  if (typeof target === "string" && target) first.text = target + first.text.slice(match[0].length)
}

export async function menu(bot, config, sync) {
  const scopes = ["private", "group"].map(key => {
    const entries = Object.entries(mappings(config, key))
    if (entries.length > 100) throw new RangeError("每个菜单最多 100 条指令")
    const commands = entries.map(([command, item]) => {
      const target = typeof item === "string" ? item : item?.target
      const description = item?.description ?? target
      if (!/^[a-z0-9_]{1,32}$/.test(command) || typeof target !== "string" || !target ||
          typeof description !== "string" || !description.trim() || description.length > 256)
        throw new RangeError("菜单配置无效，请检查命令名、目标指令和描述")
      return { command, description }
    })
    return { key, commands, type: key === "private" ? "all_private_chats" : "all_group_chats" }
  })
  const lines = []
  for (const { key, commands, type } of scopes) {
    if (sync) {
      if (!bot) return "请先上线账号"
      await call(bot, "setMyCommands", commands, { scope: { type } })
    }
    lines.push(key === "private" ? "私聊" : "群聊", ...commands.map(c => `/${c.command}  ${c.description}`))
  }
  return (sync ? "菜单已同步\n" : "本地菜单\n") + lines.join("\n")
}
