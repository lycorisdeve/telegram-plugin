import { call } from "../utils/queue.js"
import { memberId, memberInfo, members, mute } from "./member.js"

const adminKeys = [
  "is_anonymous", "can_manage_chat", "can_delete_messages", "can_manage_video_chats",
  "can_restrict_members", "can_promote_members", "can_change_info", "can_invite_users",
  "can_post_stories", "can_edit_stories", "can_delete_stories", "can_post_messages",
  "can_edit_messages", "can_pin_messages", "can_manage_topics", "can_manage_direct_messages",
  "can_manage_tags", "can_send_welcome_messages",
]

async function setAdmin(bot, chat, id, enable = true) {
  const user = memberId(id)
  let rights
  if (typeof enable === "boolean") {
    rights = enable ? { can_manage_chat: true } : Object.fromEntries(adminKeys.map(key => [key, false]))
  } else {
    if (!enable || !Object.keys(enable).length || Object.entries(enable).some(([key, value]) =>
      !adminKeys.includes(key) || typeof value !== "boolean")) throw new TypeError("管理员权限参数无效")
    rights = enable
  }
  const result = await call(bot, "promoteChatMember", chat, user, rights)
  members(bot, chat).delete(`tg_${user}`)
  return result
}

async function setCard(bot, chat, id, title) {
  const user = memberId(id)
  if (typeof title !== "string" || [...title].length > 16 || /\p{Extended_Pictographic}/u.test(title))
    throw new RangeError("成员标签限 16 个字符且不含表情")
  const info = await memberInfo(bot, chat, user)
  let result
  if (info.status === "administrator") {
    result = await call(bot, "setChatAdministratorCustomTitle", chat, user, title)
    info.custom_title = title
  } else if (info.status === "member" || (info.status === "restricted" && info.is_member)) {
    // node-telegram-bot-api 0.66 尚未提供这个 Bot API 方法。
    result = await call(bot, "_request", "setChatMemberTag", { form: { chat_id: chat, user_id: user, tag: title } })
    info.tag = title
  } else {
    throw new Error("Telegram 不支持为此成员设置标签")
  }
  info.card = title || info.nickname
  return result
}

export function groupMethods(bot, chat) {
  return {
    getMemberMap: () => new Map(members(bot, chat)),
    getMemberInfo: id => memberInfo(bot, chat, id),
    muteMember: (id, seconds) => mute(bot, chat, id, seconds),
    async kickMember(id, reject = false) {
      const user = memberId(id)
      // unbanChatMember 默认会移出成员并允许重新加入。
      const result = await call(bot, reject === true ? "banChatMember" : "unbanChatMember", chat, user)
      members(bot, chat).delete(`tg_${user}`)
      return result
    },
    setAdmin: (id, enable) => setAdmin(bot, chat, id, enable),
    setCard: (id, title) => setCard(bot, chat, id, title),
    pinMsg: (id, silent = false) => call(bot, "pinChatMessage", chat, id, { disable_notification: silent }),
    unpinMsg: id => call(bot, "unpinChatMessage", chat, { message_id: id }),
  }
}
