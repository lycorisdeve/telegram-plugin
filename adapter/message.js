import { sendMedia } from "../utils/media.js"
import { sendNative } from "../utils/native.js"
import { richText, splitText } from "../message.js"
import { call, daily, enqueue } from "../utils/queue.js"
import { makeMarkup } from "../utils/keyboard.js"

export function cacheMessage(bot, raw) {
  if (!raw.chat || !raw.message_id) return
  const credential = /^\s*[#/]tg(设置|代理|反代)/i
  if (credential.test(raw.text ?? raw.caption ?? "") ||
      credential.test(raw.reply_to_message?.text ?? raw.reply_to_message?.caption ?? "")) return
  bot.history ??= new Map
  const key = `${raw.chat.id}:${raw.message_id}`
  bot.history.delete(key)
  if (bot.history.size >= 500) bot.history.delete(bot.history.keys().next().value)
  // 仅保留 Telegram 原始字段，不保留适配器生成的 Base64 图片。
  bot.history.set(key, { ...raw })
}

export function history(data, id) {
  return data.bot.history?.get(`${data.id}:${id}`)
}

export function edit(data, id, msg, opts = {}) {
  return enqueue(data.bot, data.id, async () => {
    const { bot } = data
    const target = { ...opts, chat_id: data.id, message_id: id }
    const current = history(data, id)
    const segments = Array.isArray(msg) ? msg : [msg]
    const markup = makeMarkup(segments, bot)
    if (markup) target.reply_markup = markup
    if (target.reply_markup && !target.reply_markup.inline_keyboard)
      throw new TypeError("编辑消息仅支持内联键盘")
    let text = ""
    for (const part of segments) {
      if (typeof part === "string") text += part
      else if (part.type === "text") text += part.text ?? part.data
      else if (["markdown", "markdownv2", "html"].includes(part.type)) {
        const mode = part.type === "html" ? "HTML" : "MarkdownV2"
        if (target.entities || (target.parse_mode && target.parse_mode !== mode))
          throw new TypeError("编辑消息时不能混用不同的富文本格式")
        text += part.text ?? part.data?.content ?? part.data
        target.parse_mode = mode
      } else if (part.type === "rich") {
        if (target.parse_mode || (target.entities && !Array.isArray(target.entities)))
          throw new TypeError("编辑消息时不能混用不同的富文本格式")
        const rich = richText(part)
        const entities = rich.entities.map(i => ({ ...i, offset: text.length + i.offset }))
        target.entities = [...(target.entities ?? []), ...entities]
        text += rich.text
      } else if (part.type !== "button") throw new TypeError("编辑内容须为文本、说明或按钮")
    }
    const caption = target.caption === true || (target.caption == null &&
      ["photo", "audio", "video", "voice", "document", "animation"].some(key => current?.[key]))
    delete target.caption
    let result
    if (!text && target.reply_markup) {
      const keyboard = target.reply_markup
      delete target.reply_markup
      result = await call(bot, "editMessageReplyMarkup", keyboard, target)
    } else {
      if (!caption && !text) throw new RangeError("消息文本不能为空")
      if (caption && target.entities) {
        target.caption_entities = target.entities
        delete target.entities
      }
      result = await call(bot, caption ? "editMessageCaption" : "editMessageText", text, target)
    }
    if (result?.chat) cacheMessage(bot, result)
    return result
  })
}

export async function sendParts(data, msg, config, opts = {}) {
  const segments = Array.isArray(msg) ? msg : [msg]
  const options = { ...opts }
  const markup = makeMarkup(segments, data.bot) ?? options.reply_markup
  delete options.reply_markup
  if (options.reply_to_message_id != null) {
    options.reply_parameters ??= { message_id: options.reply_to_message_id }
    if (options.allow_sending_without_reply != null && typeof options.reply_parameters === "object") {
      options.reply_parameters = { allow_sending_without_reply: options.allow_sending_without_reply, ...options.reply_parameters }
      delete options.allow_sending_without_reply
    }
    delete options.reply_to_message_id
  }

  const parts = []
  const append = (text, mode = options.parse_mode, mentionId) => {
    if (text == null || text === "") return
    let part = parts.at(-1)
    if (part?.type !== "text" || part.mode !== mode || part.explicit) {
      part = { type: "text", text: "", mode }
      parts.push(part)
    }
    if (!mode && !options.entities && /^\d+$/.test(mentionId)) {
      part.entities ??= []
      part.entities.push({ type: "text_link", offset: part.text.length, length: text.length, url: `tg://user?id=${mentionId}` })
    }
    part.text += text
  }
  for (const item of segments) {
    if (item == null) continue
    if (typeof item !== "object") {
      append(item)
      continue
    }
    switch (item.type) {
      case "text":
        append(item.text ?? item.data)
        break
      case "rich":
        parts.push({ ...richText(item), explicit: true })
        break
      case "html":
        append(item.text ?? item.data, "HTML")
        break
      case "markdown":
      case "markdownv2":
        append(item.text ?? item.data?.content ?? item.data, "MarkdownV2")
        break
      case "image":
      case "record":
      case "video":
      case "file": {
        const caption = item.caption ?? options.caption
        if (parts.at(-1)?.type !== "media") parts.push({ type: "media", items: [] })
        parts.at(-1).items.push(caption?.length > 1024 ? { ...item, caption: "" } : item)
        if (caption?.length > 1024) append(caption)
        break
      }
      case "location":
      case "contact":
      case "poll":
      case "quiz":
      case "node":
        parts.push(item)
        break
      case "reply":
        options.reply_parameters = { message_id: Array.isArray(item.id) ? item.id[0] : item.id }
        break
      case "at": {
        const friend = data.bot.pickFriend(item.qq)
        let user = friend
        if (!friend.username && !friend.nickname && !item.name) {
          try {
            user = await friend.getInfo()
          } catch {
            // 群成员可能从未与机器人私聊。
          }
        }
        const name = user.username || item.name || user.nickname || user.first_name || friend.id
        append(`@${name}`, options.parse_mode, user.username ? undefined : friend.id)
        break
      }
      case "button":
      case "keyboard":
      case "hide_keyboard":
      case "force_reply":
        break
      default:
        append(JSON.stringify(item))
    }
  }

  if (!parts.length && markup) append("请选择")
  const msgs = []
  const save = result => {
    msgs.push(result)
    cacheMessage(data.bot, result)
    daily(data.bot).sent++
  }
  for (const [partIndex, part] of parts.entries()) {
    // SDK 会修改传入的表单，拆分后的每个请求都使用独立参数。
    const params = { ...options }
    if (markup && partIndex === parts.length - 1) params.reply_markup = markup
    if (part.type === "text") {
      if (part.mode) params.parse_mode = part.mode
      if (part.entities) {
        params.entities = part.entities
        delete params.parse_mode
      }
      delete params.caption
      delete params.caption_entities
      for (const { text, form } of splitText(part.text, params)) {
        try {
          save(await call(data.bot, "sendMessage", data.id, text, { ...form }))
        } catch (err) {
          if (!form.parse_mode || !err.parseError)
            throw err
          delete form.parse_mode
          save(await call(data.bot, "sendMessage", data.id, text, form))
        }
      }
    } else if (part.type === "node") {
      const count = Array.isArray(part.data) ? part.data.length : 1
      let index = 0
      const results = await Bot.sendForwardMsg(value => sendParts(data, value, config, ++index === count ? params : options), part.data)
      for (const result of results) msgs.push(...result.data)
    } else if (part.type === "media") {
      await sendMedia(data, part.items, params, config, save)
    } else {
      save(await sendNative(data, part, params))
    }
  }
  return { data: msgs, message_id: msgs.map(item => item.message_id).filter(id => id != null) }
}
