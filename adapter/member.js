import { call } from "../utils/queue.js"

export function displayName(user) {
  const name = user.title || [user.first_name, user.last_name].filter(Boolean).join(" ")
  return [name, user.username].filter(Boolean).join("-") || String(user.id)
}

export function memberId(id) {
  const value = String(id).replace(/^tg_/, "")
  if (!/^[1-9]\d*$/.test(value)) throw new TypeError("Telegram 用户 ID 无效")
  return value
}

export function members(bot, chat) {
  const id = `tg_${chat}`
  if (!bot.gml.has(id)) bot.gml.set(id, new Map)
  return bot.gml.get(id)
}

export function isPresent(info) {
  return info.status !== "left" && info.status !== "kicked" &&
    (info.status !== "restricted" || info.is_member)
}

export function rememberMember(bot, chat, user, info) {
  const map = members(bot, chat)
  const key = `tg_${user.id}`
  const record = {
    ...(info ?? map.get(key)), user,
    group_id: `tg_${chat}`, user_id: key, nickname: displayName(user),
  }
  record.role = record.status === "creator" ? "owner" : record.status === "administrator" ? "admin" : "member"
  record.card = record.custom_title || record.tag || record.nickname
  if (isPresent(record)) map.set(key, record)
  else map.delete(key)
  return record
}

export async function memberInfo(bot, chat, id) {
  const info = await call(bot, "getChatMember", chat, memberId(id))
  return rememberMember(bot, chat, info.user, info)
}

const permissions = [
  "send_messages", "send_audios", "send_documents", "send_photos", "send_videos", "send_video_notes",
  "send_voice_notes", "send_polls", "send_other_messages", "add_web_page_previews", "react_to_messages",
  "edit_tag", "change_info", "invite_users", "pin_messages", "manage_topics",
]

export async function mute(bot, chat, id, seconds = 600) {
  const user = memberId(id)
  // Telegram 将小于 30 秒或超过 366 天的限制视为永久，拒绝意外永久禁言。
  if (!Number.isInteger(seconds) || (seconds !== 0 && (seconds < 60 || seconds > 366 * 86400)))
    throw new RangeError("禁言时间须为 60 秒到 366 天，0 表示解除")
  const rights = Object.fromEntries(permissions.map(key => [`can_${key}`, !seconds]))
  const form = { permissions: JSON.stringify(rights), use_independent_chat_permissions: true }
  if (seconds) form.until_date = Math.floor(Date.now() / 1000) + seconds
  return call(bot, "restrictChatMember", chat, user, form)
}
