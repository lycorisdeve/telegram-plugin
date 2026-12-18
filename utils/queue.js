import { setTimeout as sleep } from "node:timers/promises"

const queues = new WeakMap()
const downloads = new WeakMap()

export function enqueue(bot, chat, run) {
  if (!queues.has(bot)) queues.set(bot, new Map)
  const active = queues.get(bot)
  const key = String(chat)
  const previous = active.get(key) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(run).finally(() => {
    if (active.get(key) === next) active.delete(key)
  })
  active.set(key, next)
  return next
}

// 在收到更新时排队，避免慢附件和相册等待期间的后续消息抢先派发。
export function receive(bot, chat, run) {
  return enqueue(bot, `receive:${chat}`, () => {
    if (!bot.closed) return run()
  }).catch(err => logError("接收消息", err, bot.uin))
}

export async function download(bot, run) {
  if (!downloads.has(bot)) downloads.set(bot, { active: 0, waiting: [] })
  const pool = downloads.get(bot)
  if (pool.active >= 3) await new Promise(resolve => pool.waiting.push(resolve))
  else pool.active++
  try {
    return await run()
  } finally {
    if (pool.waiting.length) pool.waiting.shift()()
    else pool.active--
  }
}

export function errorCode(err) {
  return err?.response?.body?.error_code ?? err?.response?.statusCode ?? err?.code
}

export function reason(err) {
  const code = errorCode(err)
  const hint = {
    400: "参数无效，请检查聊天、消息和格式",
    401: "Token 无效或已撤销，请重新配置",
    403: "访问被拒绝，请检查成员状态和机器人权限",
    404: "接口不存在，请检查 Token 和反代根地址",
    409: "轮询冲突，请检查其他实例或 webhook",
    429: "请求过于频繁，请稍后重试",
    EFATAL: "请求失败，请检查网络和代理",
    ETIMEDOUT: "连接超时，请检查网络和代理",
    ENOTFOUND: "域名解析失败，请检查 DNS 和代理",
  }[code]
  return hint ? `${code} ${hint}` : "请求失败，请检查网络、代理或服务端状态"
}

// 避免上层日志打印 SDK 响应里的 URL、原始请求和代理凭据。
export function safeError(err, bot) {
  const code = errorCode(err)
  if (!code && !err?.response && !err?.request && !err?.message?.includes(bot.token)) return err
  const safe = new Error(`Telegram ${reason(err)}`)
  if (/^[A-Z0-9_]+$/.test(String(code))) safe.code = code
  if (code === 400 && /can't parse entities/i.test(err.response?.body?.description))
    safe.parseError = true
  return safe
}

export function logError(action, err, id) {
  Bot.makeLog("error", `Telegram ${action}失败，${reason(err)}`, id)
}

export function daily(bot) {
  const day = new Date().toDateString()
  if (bot.metrics?.day !== day)
    bot.metrics = { day, received: 0, sent: 0, failed: 0, limited: 0 }
  return bot.metrics
}

// 仅重试 Telegram 明确拒绝的限流请求。网络超时无法判断是否已送达。
export async function call(bot, method, ...args) {
  for (let attempt = 0; ; attempt++) {
    if (bot.closed) throw new Error("Telegram 账号已下线")
    try {
      const params = args.map(value => value?.constructor === Object ? { ...value } : value)
      return await bot[method](...params)
    } catch (err) {
      const seconds = err.response?.body?.parameters?.retry_after
      if (errorCode(err) !== 429 || !Number.isInteger(seconds) || seconds < 0 || attempt >= 2)
        throw safeError(err, bot)
      if (method === "restrictChatMember" && args[2]?.until_date &&
          args[2].until_date - Date.now() / 1000 - seconds < 35) throw safeError(err, bot)
      daily(bot).limited++
      await sleep(seconds * 1000, undefined, { signal: bot.controller?.signal })
    }
  }
}
