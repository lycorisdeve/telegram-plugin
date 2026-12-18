import TelegramBot from "node-telegram-bot-api"
import { errorCode, logError, reason, daily } from "../utils/queue.js"

const updates = [
  "message", "channel_post", "callback_query", "chat_member", "my_chat_member",
  "edited_message", "edited_channel_post", "inline_query", "chosen_inline_result",
  "poll", "poll_answer", "message_reaction", "message_reaction_count",
]

export function accountId(token) {
  return `tg_${String(token).match(/^\d+(?=:)/)?.[0] ?? "***"}`
}

function createClient(token, config) {
  return new TelegramBot(token, {
    polling: false,
    baseApiUrl: String(config.reverseProxy || "").trim().replace(/\/+$/, "") || undefined,
    request: { proxy: String(config.proxy || "").trim() || false, timeout: 30000 },
    filepath: false,
  })
}

export async function probe(token, config) {
  const started = Date.now()
  await createClient(token, config).getMe()
  return Date.now() - started
}

export function retryDelay(err, failures) {
  const seconds = err.response?.body?.parameters?.retry_after
  if (errorCode(err) === 429 && Number.isInteger(seconds) && seconds > 0) return seconds * 1000
  return Math.min(60000, 1000 * 2 ** Math.min(failures, 6))
}

// 自行驱动 SDK 的 getUpdates，避免内置轮询在 409 时自动移除 webhook。
export class Connections {
  constructor(config, bind) {
    this.config = config
    this.bind = bind
    this.sessions = new Map
  }

  async connect(token, persistent = false) {
    const id = accountId(token)
    if (id === "tg_***") return false
    const current = this.sessions.get(id)
    if (!current?.stopped && current?.pending && !current.bot) return current.token === token && current.pending
    if (current?.bot) {
      if (current.token !== token) return false
      return true
    }
    if (current?.stopping) await current.stopping
    if (this.sessions.get(id) !== current) return this.connect(token, persistent)
    clearTimeout(current?.timer)
    const state = { id, token, metrics: current?.metrics, offset: current?.offset ?? 0, failures: 0, status: "连接中", persistent }
    this.sessions.set(id, state)
    return this.start(state)
  }

  start(state) {
    state.pending = this.open(state)
    return state.pending
  }

  async open(state) {
    const { token, id } = state
    const bot = createClient(token, this.config)
    try {
      const start = Date.now()
      bot.info = await bot.getMe()
      if (id !== `tg_${bot.info?.id}`) throw new Error("Telegram 账号不匹配")
      state.latency = Date.now() - start
      if (state.stopped) return false
      this.bind(bot, id)
      const first = await this.fetch(bot, state.offset, 0)
      if (state.stopped) return false
      state.bot = bot
      bot.controller = new AbortController()
      bot.metrics = state.metrics
      bot.login = async () => this.sessions.get(id) === state && this.connect(token, true)
      bot.logout = async () => {
        if (this.sessions.get(id)?.bot === bot) await this.stop(id)
      }
      bot.startPolling = bot.login
      bot.stopPolling = bot.logout
      bot.isPolling = () => !bot.closed
      Bot[id] = bot
      bot.pickFriend(id).getAvatarUrl().then(url => { bot.avatar = url })
      state.status = "在线"
      state.failures = 0
      state.error = ""
      Bot.makeLog("mark", `Telegram 已连接，API 延迟 ${state.latency} ms`, id)
      Bot.em(`connect.${id}`, { self_id: id })
      this.dispatch(state, first)
      this.schedule(state, 100)
      return true
    } catch (err) {
      if (state.bot) this.release(state)
      if (!state.stopped) this.failure(state, err)
      return false
    } finally {
      state.pending = undefined
    }
  }

  fetch(bot, offset, timeout) {
    return bot.getUpdates({ offset, timeout, allowed_updates: JSON.stringify(updates) })
  }

  dispatch(state, batch) {
    for (const update of batch) {
      if (state.stopped) break
      state.offset = update.update_id + 1
      try {
        state.bot.processUpdate(update)
      } catch (err) {
        logError("处理更新", err, state.id)
      }
    }
  }

  schedule(state, ms) {
    if (state.stopped) return
    state.timer = setTimeout(() => {
      if (state.bot) state.pending = this.poll(state)
      else this.start(state)
    }, ms)
    state.timer.unref()
  }

  async poll(state) {
    try {
      const batch = await this.fetch(state.bot, state.offset, 10)
      if (state.stopped) return
      state.failures = 0
      state.status = "在线"
      state.error = ""
      this.dispatch(state, batch)
      this.schedule(state, 100)
    } catch (err) {
      if (!state.stopped) this.failure(state, err)
    } finally {
      state.pending = undefined
    }
  }

  failure(state, err) {
    state.error = reason(err)
    logError(state.bot ? "轮询" : "连接", err, state.id)
    if ((!state.bot && !state.persistent) || [400, 401, 403, 404].includes(errorCode(err))) {
      if (state.bot) this.release(state)
      state.status = "连接失败"
      if (!state.persistent) this.sessions.delete(state.id)
      return
    }
    state.status = "重试中"
    this.schedule(state, retryDelay(err, state.failures++))
  }

  release(state) {
    const { bot, id } = state
    bot.closed = true
    bot.controller.abort()
    for (const album of bot.albums?.values() ?? []) {
      clearTimeout(album.timer)
      album.resolve([])
    }
    bot.albums?.clear()
    bot.buttons?.clear()
    bot.history?.clear()
    state.metrics = daily(bot)
    state.bot = undefined
    if (Bot[id] === bot) {
      delete Bot[id]
      if (Array.isArray(Bot.uin)) {
        for (let i = Bot.uin.length - 1; i >= 0; i--)
          if (Bot.uin[i] === id) Bot.uin.splice(i, 1)
        if (Bot.uin.now === id) delete Bot.uin.now
      }
      Bot.em(`disconnect.${id}`, { self_id: id })
    }
  }

  async stop(id, remove = false) {
    const state = this.sessions.get(id)
    if (!state) return
    state.stopped = true
    clearTimeout(state.timer)
    state.status = "已下线"
    state.error = ""
    state.stopping = state.pending
    if (state.bot) this.release(state)
    await state.stopping
    if (remove && this.sessions.get(id) === state) this.sessions.delete(id)
  }
}
