// Telegram 的文本实体与 JS 字符串都使用 UTF-16 偏移。
export function parseText(data) {
  const text = data.text ?? data.caption ?? ""
  const entities = data.entities ?? data.caption_entities ?? []
  const { username, active_usernames = [] } = data.bot.info
  const names = [username, ...active_usernames].filter(Boolean).map(name => name.toLowerCase())
  let pending = ""
  let start = 0
  for (const { type, offset, length, user } of [...entities].sort((a, b) => a.offset - b.offset)) {
    const end = offset + length
    if (offset < start || end > text.length) continue
    const value = text.slice(offset, end)
    const at = value.lastIndexOf("@")
    const addressed = at >= 0 && names.includes(value.slice(at + 1).toLowerCase())
    let qq
    if (type === "text_mention" && user?.id) {
      qq = `tg_${user.id}`
    } else if (type === "mention" && addressed) {
      qq = data.self_id
    } else if (type === "bot_command" && addressed) {
      data.atBot = true
      pending += text.slice(start, offset + at)
      start = end
      continue
    } else {
      continue
    }
    pending += text.slice(start, offset)
    if (pending) data.message.push({ type: "text", text: pending })
    pending = ""
    data.message.push({ type: "at", qq })
    if (qq === data.self_id) data.atBot = true
    start = end
  }
  pending += text.slice(start)
  if (pending) data.message.push({ type: "text", text: pending })
  data.atme = data.atBot
  data.raw_message = text
}

export function* splitText(text, options) {
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 4096, text.length)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
    const form = { ...options }
    if (end < text.length) delete form.reply_markup
    if (Array.isArray(options.entities)) {
      form.entities = options.entities
        .filter(i => i.offset < end && i.offset + i.length > start)
        .map(i => ({
          ...i,
          offset: Math.max(0, i.offset - start),
          length: Math.min(i.offset + i.length, end) - Math.max(i.offset, start),
        }))
    }
    yield { text: text.slice(start, end), form }
    start = end
  }
}

export function richText(item) {
  const { text, entities } = item
  if (typeof text !== "string" || !text || !Array.isArray(entities))
    throw new TypeError("富文本须提供 text 和 entities")
  for (const { offset, length } of entities) {
    if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 1 ||
        offset + length > text.length || !text.slice(offset, offset + length).isWellFormed())
      throw new RangeError("富文本实体的 UTF-16 范围无效")
  }
  return { type: "text", text, entities }
}
