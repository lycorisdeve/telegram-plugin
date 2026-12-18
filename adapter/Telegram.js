import { parseText } from "../message.js"
import { addNative, chatMethods, react } from "../utils/native.js"
import { addMedia, getFile, receiveAlbum } from "../utils/media.js"
import { handleButton } from "../utils/keyboard.js"
import { mapCommand } from "./menu.js"
import { cacheMessage, edit, history, sendParts } from "./message.js"
import { Connections } from "./connection.js"
import { bindEvents } from "./event.js"
import { groupMethods } from "./group.js"
import { displayName, memberInfo, members, mute, rememberMember } from "./member.js"
import { call, daily, enqueue, logError, receive } from "../utils/queue.js"

export default class TelegramAdapter {
  constructor(config) {
    this.config = config
    this.connections = new Connections(config, (bot, id) => this.bind(bot, id))
    this.id = "Telegram"
    this.name = "TelegramBot"
    this.version = `node-telegram-bot-api v0.66.0`
  }

  sendMsg(data, msg, opts) {
    return enqueue(data.bot, data.id, async () => {
      try {
        return await sendParts(data, msg, this.config, opts)
      } catch (err) {
        daily(data.bot).failed++
        throw err
      }
    })
  }

  async recallMsg(data, message_id, opts) {
    Bot.makeLog("info", `撤回消息：[${data.id}] ${message_id}`, data.self_id)
    if (!Array.isArray(message_id))
      message_id = [message_id]
    const msgs = []
    for (const i of message_id) {
      msgs.push(await call(data.bot, "deleteMessage", data.id, i, { ...opts }))
      data.bot.history?.delete(`${data.id}:${i}`)
    }
    return msgs
  }

  async getAvatarUrl(data) {
    try {
      const { photo } = await call(data.bot, "getChat", data.id)
      if (!photo?.big_file_id) return false
      const image = await getFile(data.bot, photo.big_file_id)
      return `base64://${image.toString("base64")}`
    } catch (err) {
      logError("获取头像", err, data.self_id)
      return false
    }
  }

  pickFriend(id, user_id) {
    user_id = String(user_id).replace(/^tg_/, "")
    const i = {
      ...Bot[id].fl.get(`tg_${user_id}`),
      self_id: id,
      bot: Bot[id],
      id: user_id,
    }
    return this.chatMethods(i)
  }

  chatMethods(i) {
    return {
      ...i,
      ...chatMethods(i),
      sendMsg: (msg, opts) => this.sendMsg(i, msg, opts),
      sendFile: (file, name, opts) => this.sendMsg(i, { type: "file", file, name }, opts),
      recallMsg: (message_id, opts) => this.recallMsg(i, message_id, opts),
      getInfo: () => call(i.bot, "getChat", i.id),
      getAvatarUrl: () => this.getAvatarUrl(i),
      getMsg: messageId => this.getMsg(i, messageId),
      editMsg: (messageId, msg, opts) => edit(i, messageId, msg, opts),
    }
  }

  pickMember(id, group_id, user_id) {
    const friend = this.pickFriend(id, user_id)
    group_id = String(group_id).replace(/^tg_/, "")
    const member = members(friend.bot, group_id).get(`tg_${friend.id}`)
    return {
      ...friend,
      ...member,
      group_id,
      user_id: friend.id,
      getInfo: () => memberInfo(friend.bot, group_id, friend.id),
      mute: seconds => mute(friend.bot, group_id, friend.id, seconds),
    }
  }

  pickGroup(id, group_id) {
    group_id = String(group_id).replace(/^tg_/, "")
    const i = {
      ...Bot[id].gl.get(`tg_${group_id}`),
      self_id: id,
      bot: Bot[id],
      id: group_id,
    }
    return {
      ...this.chatMethods(i),
      ...groupMethods(i.bot, i.id),
      pickMember: user_id => i.bot.pickMember(i.id, user_id),
    }
  }

  prepareEvent(data, remember = true) {
    const { chat, self_id, message_id } = data
    const bot = Bot[self_id]
    const sender = data.sender_chat || data.from || chat
    Object.defineProperty(data, "bot", { value: bot, enumerable: false })
    data.user_id = `tg_${sender.id}`
    data.sender = { user_id: data.user_id, nickname: displayName(sender) }
    if (remember && !data.sender_chat && data.from)
      bot.fl.set(data.user_id, { ...data.from, ...data.sender })
    if (!chat) return

    data.message_type = chat.type === "supergroup" ? "group" : chat.type
    if (chat.type !== "private") {
      data.group_id = `tg_${chat.id}`
      data.group_name = displayName(chat)
      if (remember && data.from && !data.sender_chat && data.from.id > 0) {
        const member = rememberMember(bot, chat.id, data.from)
        data.sender.card = member.card
        data.sender.role = member.role
      }
      if (remember) bot.gl.set(data.group_id, { ...chat, group_id: data.group_id, group_name: data.group_name })
    }
    const target = { bot, self_id, id: String(chat.id) }
    const topic = {}
    if ((data.is_topic_message || chat.is_forum) && data.message_thread_id)
      topic.message_thread_id = data.message_thread_id
    if (data.direct_messages_topic)
      topic.direct_messages_topic_id = data.direct_messages_topic.topic_id
    data.sendChatAction = (action = "typing") => call(bot, "sendChatAction", target.id, action, topic)
    if (message_id) {
      data.react = (emoji, big) => react(target, message_id, emoji, big)
      data.editMsg = (msg, opts) => edit(target, message_id, msg, opts)
    }
    data.reply = (msg, quote = false) => {
      const opts = typeof quote === "object" ? { ...topic, ...quote } : { ...topic }
      if (quote === true && message_id) opts.reply_parameters = { message_id }
      return this.sendMsg(target, msg, opts)
    }
  }

  async getMsg(target, id) {
    const raw = history(target, id)
    if (!raw) return false
    return this.normalize({ ...raw, self_id: target.self_id }, false)
  }

  async normalize(data, remember = true) {
    this.prepareEvent(data, remember)
    data.post_type = "message"
    data.message = []
    const reply = data.reply_to_message
    if (reply?.message_id) data.message.push({ type: "reply", id: reply.message_id })
    data.atBot = reply?.from?.id === data.bot.info.id
    parseText(data)

    if (reply) {
      data.reply_id = reply.message_id
      data.getReply = () => this.normalize({ chat: data.chat, ...reply, self_id: data.self_id }, false)
    }
    addNative(data)
    await addMedia(data)
    return data
  }

  async makeMessage(raw, album = [raw]) {
    if (!raw.chat) return
    const bot = Bot[raw.self_id]
    for (const item of album) {
      if (item.reply_to_message) cacheMessage(bot, { chat: item.chat, ...item.reply_to_message })
      cacheMessage(bot, item)
    }
    const data = await this.normalize({ ...raw })
    daily(bot).received += album.length
    if (album.length > 1) {
      data.message_ids = album.map(item => item.message_id)
      data.recall = () => this.recallMsg({ bot, self_id: raw.self_id, id: raw.chat.id }, data.message_ids)
      for (const item of album.slice(1)) {
        const next = await this.normalize({ ...item, self_id: raw.self_id })
        data.message.push(...next.message.filter(i => i.type !== "reply"))
        data.raw_message += next.raw_message
        data.atBot ||= next.atBot
      }
      data.atme = data.atBot
    }
    if (bot.closed) return
    mapCommand(data, this.config)
    Bot.makeLog("info", `接收消息：[${data.group_id || data.user_id}] ${data.sender.nickname}(${data.user_id})`, data.self_id)
    Bot.em(`message.${data.message_type}`, data)
  }

  async makeCallback(self_id, query) {
    const bot = Bot[self_id]
    const action = await handleButton(bot, query)
    if (!action || bot.closed) return
    const message = query.message
    const data = {
      self_id, raw: query, from: query.from, chat: message?.chat,
      message_id: message?.message_id, inline_message_id: query.inline_message_id,
      message_thread_id: message?.message_thread_id, is_topic_message: message?.is_topic_message,
      direct_messages_topic: message?.direct_messages_topic,
      post_type: "notice", notice_type: "button", button_data: action.value,
    }
    this.prepareEvent(data)
    if (!data.chat) data.reply = () => false
    Bot.em("notice.button", data)
  }

  connect(token) {
    return this.connections.connect(token)
  }

  bind(bot, id) {
    bot.adapter = this
    bot.uin = id
    bot.nickname = displayName(bot.info)
    bot.version = { id: this.id, name: this.name, version: this.version }
    bot.stat = { start_time: Date.now()/1000 }
    bot.fl = new Map
    bot.gl = new Map
    bot.gml = new Map
    const ensureActive = () => {
      if (bot.closed) throw new Error("Telegram 账号已下线")
      return id
    }
    bot.pickFriend = user_id => this.pickFriend(ensureActive(), user_id)
    bot.pickUser = bot.pickFriend
    bot.pickMember = (group_id, user_id) => this.pickMember(ensureActive(), group_id, user_id)
    bot.pickGroup = group_id => this.pickGroup(ensureActive(), group_id)
    bindEvents(this, bot)
    bot.on("polling_error", err => logError("轮询", err, id))
    const onMessage = message => {
      if (bot.closed || !message.chat || message.new_chat_members || message.left_chat_member) return
      const pending = receiveAlbum(bot, message)
      if (!pending) return
      receive(bot, message.chat.id, async () => {
        const batch = await pending
        if (!bot.closed) await this.makeMessage({ ...batch[0], self_id: id }, batch)
      })
    }
    bot.on("message", onMessage)
    bot.on("channel_post", onMessage)
    bot.on("callback_query", query => {
      if (!bot.closed) this.makeCallback(id, query).catch(err => logError("处理按钮", err, id))
    })
  }

  async load() {
    for (const token of new Set(this.config.token))
      await this.connections.connect(token, true)
  }
}
