import { call } from "./queue.js"

export function react(data, messageId, emoji, big = false) {
  const reaction = emoji ? [typeof emoji === "string" ? { type: "emoji", emoji } : emoji] : []
  return call(data.bot, "setMessageReaction", data.id, messageId, { reaction, is_big: big })
}

export function chatMethods(data) {
  return {
    sendChatAction: (action = "typing", opts) => call(data.bot, "sendChatAction", data.id, action, { ...opts }),
    react: (id, emoji, big) => react(data, id, emoji, big),
    stopPoll: (id, opts) => call(data.bot, "stopPoll", data.id, id, { ...opts }),
  }
}

export function addNative(data) {
  if (data.location) {
    data.message.push({ ...data.location, type: "location" })
    data.raw_message += "[位置]"
  }
  if (data.contact) {
    data.message.push({ ...data.contact, type: "contact" })
    data.raw_message += "[联系人]"
  }
  if (data.poll) {
    const poll = data.poll
    data.message.push({ type: "poll", question: poll.question, options: poll.options.map(o => o.text),
      poll_type: poll.type, correct_option_ids: poll.correct_option_ids, is_anonymous: poll.is_anonymous })
    data.raw_message += `[投票] ${poll.question}`
  }
}

export function sendNative(data, item, params) {
  const { id, bot } = data
  if (item.type === "location") {
    const { latitude, longitude } = item
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        !Number.isFinite(longitude) || Math.abs(longitude) > 180) throw new RangeError("经纬度超出范围")
    return call(bot, "sendLocation", id, latitude, longitude, params)
  }
  if (item.type === "contact") {
    if (!item.phone_number || !item.first_name) throw new TypeError("联系人需要电话号码和名字")
    if (item.last_name) params.last_name = item.last_name
    if (item.vcard) params.vcard = item.vcard
    return call(bot, "sendContact", id, item.phone_number, item.first_name, params)
  }

  const { question, options } = item
  if (typeof question !== "string" || !question.trim() || question.length > 300 ||
      !Array.isArray(options) || !options.length || options.length > 12)
    throw new RangeError("投票标题为 1–300 字符，选项为 1–12 个")
  const choices = options.map(option => {
    const value = typeof option === "string" ? { text: option } : option
    if (typeof value?.text !== "string" || !value.text.trim() || value.text.length > 100)
      throw new RangeError("投票选项为 1–100 字符")
    return value
  })
  params.type = item.type === "quiz" ? "quiz" : item.poll_type ?? "regular"
  for (const key of ["is_anonymous", "allows_multiple_answers", "explanation", "open_period", "close_date", "is_closed"])
    if (item[key] != null) params[key] = item[key]
  if (params.type === "quiz") {
    const correct = item.correct_option_ids ?? [item.correct_option_id]
    if (!Array.isArray(correct) || !correct.length ||
        correct.some(i => !Number.isInteger(i) || i < 0 || i >= choices.length))
      throw new RangeError("请提供有效的测验答案序号，从 0 开始")
    params.correct_option_ids = JSON.stringify([...new Set(correct)].sort((a, b) => a - b))
  }
  return call(bot, "sendPoll", id, question, choices, params)
}
