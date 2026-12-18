import { randomBytes } from "node:crypto"
import { call, logError } from "./queue.js"

function rowsOf(segment, register) {
  let rows = segment.buttons ?? segment.data
  if (!Array.isArray(rows)) rows = [rows]
  // TRSS 的 segment.button(...data) 可能把二维键盘再包一层。
  if (rows.length === 1 && Array.isArray(rows[0]?.[0])) rows = rows[0]
  if (!Array.isArray(rows[0])) rows = [rows]
  return rows.map(row => {
    if (!Array.isArray(row) || !row.length) throw new Error("Telegram 按钮行不能为空")
    return row.map(item => {
      const button = typeof item === "string" ? { text: item } : item
      if (!button?.text) throw new Error("Telegram 按钮缺少文本")
      if (segment.type === "keyboard") return button

      const result = { text: button.text }
      const style = String(button.style ?? button.color ?? "").replace(/^bg_/, "")
      if (["primary", "success", "danger"].includes(style)) result.style = style
      const icon = button.icon_custom_emoji_id ?? button.custom_emoji_id ?? button.emoji_id
      if (icon) result.icon_custom_emoji_id = String(icon)

      const actions = {
        callback_data: button.callback_data ?? button.callback,
        url: button.url ?? button.link,
        switch_inline_query_current_chat: button.switch_inline_query_current_chat ?? button.input,
        switch_inline_query: button.switch_inline_query,
        switch_inline_query_chosen_chat: button.switch_inline_query_chosen_chat,
        login_url: button.login_url,
        web_app: typeof button.web_app === "string" ? { url: button.web_app } : button.web_app,
        copy_text: typeof button.copy_text === "string" ? { text: button.copy_text } : button.copy_text,
      }
      const keys = Object.keys(actions).filter(key => actions[key] != null)
      if (keys.length > 1) throw new Error("Telegram 内联按钮只能设置一个动作")
      const key = keys[0] ?? "callback_data"
      result[key] = actions[key] ?? button.text
      if (key === "callback_data") {
        result.callback_data = String(result.callback_data)
        const bytes = Buffer.byteLength(result.callback_data)
        if (!bytes || bytes > 64) throw new RangeError("Telegram callback_data 必须为 1–64 字节")
        if (register) result.callback_data = register(button, result.callback_data)
      }
      return result
    })
  })
}

export function makeMarkup(segments, bot) {
  let markup
  for (const item of segments) {
    if (item?.type === "button" && markup?.inline_keyboard) {
      markup.inline_keyboard.push(...inlineRows(item, bot))
      continue
    }
    let next
    switch (item?.type) {
      case "button":
        next = { inline_keyboard: inlineRows(item, bot) }
        break
      case "keyboard":
        next = { resize_keyboard: true, ...item.options, keyboard: rowsOf(item) }
        break
      case "hide_keyboard":
        next = { remove_keyboard: true, selective: !!item.selective }
        break
      case "force_reply":
        next = { force_reply: true, selective: !!item.selective }
        if (item.placeholder) next.input_field_placeholder = item.placeholder
        break
      default:
        continue
    }
    if (markup) throw new Error("一条 Telegram 消息只能使用一种键盘")
    markup = next
  }
  return markup
}

function inlineRows(item, bot, page = 0, created = Date.now()) {
  const paged = Array.isArray(item.pages)
  if (paged && !item.pages.length) throw new RangeError("分页菜单不能为空")
  const register = (button, value, targetPage) => {
    const user = button.user_id ?? item.user_id
    const ttl = button.expires_in ?? item.expires_in
    if (user != null && !/^(?:tg_)?[1-9]\d*$/.test(String(user))) throw new TypeError("按钮用户 ID 无效")
    if (value.startsWith("tgk:")) throw new Error("tgk: 为适配器保留前缀")
    if (targetPage == null && user == null && ttl == null && !button.clicked_text &&
        !button.remove_on_click && !button.alert && !button.toast) return value
    if (ttl != null && (!Number.isFinite(ttl) || ttl <= 0)) throw new RangeError("按钮有效期须为正数")
    const key = "tgk:" + randomBytes(12).toString("base64url")
    bot.buttons ??= new Map
    if (bot.buttons.size >= 2000) bot.buttons.delete(bot.buttons.keys().next().value)
    bot.buttons.set(key, {
      value, user: user == null ? null : String(user).replace(/^tg_/, ""),
      created, expires: created + 1000 * (ttl ?? 3600), button, item, targetPage,
    })
    return key
  }
  const rows = rowsOf(paged ? { type: "button", data: item.pages[page] } : item, register)
  if (paged && item.pages.length > 1) {
    const nav = []
    if (page > 0) nav.push({ text: "上一页", callback_data: register({}, "", page - 1) })
    if (page + 1 < item.pages.length) nav.push({ text: "下一页", callback_data: register({}, "", page + 1) })
    rows.push(nav)
  }
  return rows
}

export async function handleButton(bot, query) {
  const key = query.data
  const entry = bot.buttons?.get(key)
  const answer = form => call(bot, "answerCallbackQuery", query.id, form)
    .catch(err => logError("应答按钮", err, bot.uin))
  const visible = query.message?.reply_markup?.inline_keyboard
  if (key && visible && !visible.some(row => row.some(button => button.callback_data === key))) {
    await answer({ text: "按钮已失效", show_alert: true })
    return
  }
  if (!entry && !key?.startsWith("tgk:")) {
    await answer({})
    return { value: key }
  }
  if (!entry || Date.now() >= entry.expires) {
    bot.buttons?.delete(key)
    await answer({ text: "按钮已失效", show_alert: true })
    return
  }
  if (entry.user && entry.user !== String(query.from.id)) {
    await answer({ text: "此按钮仅限指定用户", show_alert: true })
    return
  }
  const { button, item, targetPage, value } = entry
  if (button.remove_on_click) bot.buttons.delete(key)
  const text = button.alert || button.toast
  await answer(text ? { text: String(text).slice(0, 200), show_alert: !!button.alert } : {})
  const origin = query.message
  const target = origin ? { chat_id: origin.chat.id, message_id: origin.message_id } : { inline_message_id: query.inline_message_id }
  let keyboard
  if (targetPage != null) {
    keyboard = inlineRows(item, bot, targetPage, entry.created)
  } else if (button.clicked_text || button.remove_on_click) {
    keyboard = origin?.reply_markup?.inline_keyboard?.map(row => row.flatMap(b => {
      if (b.callback_data !== key) return [b]
      return button.remove_on_click ? [] : [{ ...b, text: button.clicked_text }]
    })).filter(row => row.length)
  }
  if (keyboard) {
    await call(bot, "editMessageReplyMarkup", { inline_keyboard: keyboard }, target)
      .catch(err => logError("更新按钮", err, bot.uin))
  }
  if (targetPage == null) return { value }
}
