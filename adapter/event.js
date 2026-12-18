import { cacheMessage } from "./message.js"
import { isPresent, rememberMember } from "./member.js"
import { call, receive } from "../utils/queue.js"

export function bindEvents(adapter, bot) {
  const self_id = bot.uin
  const seen = new Map

  function memberChange(raw, user, subtype, info) {
    const { chat, from, date } = raw
    if (!chat || chat.type === "private" || !user || bot.closed) return
    const key = `${chat.id}:${user.id}:${subtype}`
    if (info) rememberMember(bot, chat.id, user, info)
    if (["increase", "decrease"].includes(subtype) && date) {
      if (seen.get(key) === date) return
      if (seen.size >= 500) seen.delete(seen.keys().next().value)
      seen.set(key, date)
    }
    const data = {
      self_id, chat, from: user, raw, time: date, operator_id: from && `tg_${from.id}`,
      post_type: "notice", notice_type: "group", sub_type: subtype,
      old_chat_member: raw.old_chat_member, new_chat_member: info,
    }
    adapter.prepareEvent(data)
    if (subtype === "decrease") bot.gml.get(data.group_id)?.delete(data.user_id)
    Bot.em(`notice.group.${subtype}`, data)
  }

  const changed = raw => {
    const before = raw.old_chat_member
    const after = raw.new_chat_member
    let subtype = "member_update"
    if (isPresent(before) !== isPresent(after)) subtype = isPresent(after) ? "increase" : "decrease"
    else if ([before.status, after.status].includes("administrator")) subtype = "admin"
    else if ([before.status, after.status].includes("restricted")) subtype = "ban"
    memberChange(raw, after.user, subtype, after)
  }
  bot.on("chat_member", changed)
  bot.on("my_chat_member", changed)
  bot.on("message", message => {
    for (const user of message.new_chat_members ?? []) memberChange(message, user, "increase")
    if (message.left_chat_member) memberChange(message, message.left_chat_member, "decrease")
  })

  const edited = async message => {
    if (bot.closed) return
    cacheMessage(bot, message)
    const data = await adapter.normalize({ ...message, self_id })
    if (bot.closed) return
    data.post_type = "notice"
    data.notice_type = data.group_id ? "group" : "friend"
    data.sub_type = "message_edit"
    Bot.em(`notice.${data.notice_type}.message_edit`, data)
  }
  for (const event of ["edited_message", "edited_channel_post"])
    bot.on(event, m => receive(bot, m.chat.id, () => edited(m)))

  for (const kind of ["inline_query", "chosen_inline_result", "poll", "poll_answer",
    "message_reaction", "message_reaction_count"]) {
    bot.on(kind, raw => {
      if (bot.closed) return
      const sender = raw.from ?? raw.user
      const data = {
        self_id, raw, from: sender, sender_chat: raw.actor_chat ?? raw.voter_chat,
        post_type: "notice", notice_type: kind, chat: raw.chat, message_id: raw.message_id,
      }
      if (sender || data.sender_chat || data.chat) adapter.prepareEvent(data)
      else Object.defineProperty(data, "bot", { value: bot })
      if (!data.chat) data.reply = () => false
      if (kind === "inline_query") {
        data.query = raw.query
        data.offset = raw.offset
        data.answer = (results, options = {}) => {
          if (!Array.isArray(results) || results.length > 50)
            throw new RangeError("内联查询结果最多 50 条")
          return call(bot, "answerInlineQuery", raw.id, results, options)
        }
      }
      Bot.em(`notice.${kind}`, data)
    })
  }
}
