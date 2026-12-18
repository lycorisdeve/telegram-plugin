import imageSize from "image-size"
import { call, download, logError, safeError } from "./queue.js"

const mediaTypes = {
  photo: { type: "image", method: "sendPhoto", label: "图片", ext: "jpg" },
  animation: { type: "image", method: "sendAnimation", label: "动图", ext: "gif" },
  sticker: { type: "image", method: "sendSticker", label: "贴纸", ext: "webp" },
  video: { type: "video", method: "sendVideo", label: "视频", ext: "mp4" },
  video_note: { type: "video", method: "sendVideoNote", label: "视频消息", ext: "mp4" },
  voice: { type: "record", method: "sendVoice", label: "语音", ext: "ogg" },
  audio: { type: "record", method: "sendAudio", label: "音频", ext: "mp3" },
  document: { type: "file", method: "sendDocument", label: "文件", ext: "bin" },
}

export function getFile(bot, fileId) {
  return download(bot, async () => {
    if (bot.closed) throw new Error("Telegram 账号已下线")
    try {
      return await readFileStream(bot, fileId)
    } catch (err) {
      throw safeError(err, bot)
    }
  })
}

async function readFileStream(bot, fileId) {
  const chunks = []
  let size = 0
  for await (const chunk of bot.getFileStream(fileId)) {
    size += chunk.length
    if (size > 20 * 1024 * 1024) throw new RangeError("Telegram 附件下载超过 20 MB")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function prepare(data, item, config) {
  if (item.file_id && (!item.bot_id || item.bot_id === data.self_id)) {
    const method = mediaTypes[item.telegram_type]?.method ?? {
      image: "sendPhoto", record: "sendVoice", video: "sendVideo", file: "sendDocument",
    }[item.type]
    return { method, media: item.file_id, caption: item.caption }
  }

  // Telegram 的 file_id 只在同一机器人下有效。
  if (!item.file && typeof item.getFile === "function")
    item = { ...item, file: await item.getFile() }
  const file = await Bot.fileType(item)
  if (!Buffer.isBuffer(file?.buffer)) throw new TypeError("无法读取 Telegram 附件")
  const ext = file.type?.ext
  let method = "sendDocument"
  if (item.type === "image") {
    if (ext === "gif") {
      method = "sendAnimation"
    } else if (file.buffer.length <= 10 * 1024 * 1024) {
      try {
        const { width, height } = imageSize(file.buffer)
        if (width <= config.image.width && height <= config.image.height &&
            width + height <= 10000 && Math.max(width, height) <= 20 * Math.min(width, height))
          method = "sendPhoto"
      } catch {
        // 无法识别尺寸时按原文件发送。
      }
    }
  } else if (item.type === "record") {
    if (ext === "mp3" || ext === "m4a") method = "sendAudio"
    else if (ext === "opus" || ext === "ogg") method = "sendVoice"
  } else if (item.type === "video") {
    method = "sendVideo"
  }
  Bot.makeLog("info", `发送附件：[${data.id}] ${method} (${(file.buffer.length / 1024).toFixed(2)}KB)`, data.self_id)
  return { method, media: file.buffer, fileOptions: { filename: file.name }, caption: item.caption }
}


async function flush(data, batch, options, save) {
  const params = { ...options }
  if (batch.length === 1) {
    const { method, media, fileOptions, caption } = batch[0]
    if (caption != null) params.caption = caption
    if (!params.caption) delete params.caption_entities
    if (Array.isArray(params.caption_entities)) params.caption_entities = JSON.stringify(params.caption_entities)
    save(await call(data.bot, method, data.id, media, params, fileOptions))
    return
  }
  const inputs = batch.map(({ method, ...input }, index) => {
    input.type = method === "sendPhoto" ? "photo" : "video"
    if (!index) {
      input.caption ??= params.caption
      if (params.caption_entities) input.caption_entities = params.caption_entities
    }
    if (input.caption && params.parse_mode) input.parse_mode = params.parse_mode
    return input
  })
  delete params.caption
  delete params.caption_entities
  delete params.parse_mode
  const results = await call(data.bot, "sendMediaGroup", data.id, inputs, params)
  for (const result of results) save(result)
}

// 只合并连续的图片和视频。相册不支持键盘，最后一个带键盘的附件单独发送。
export async function sendMedia(data, items, params, config, save) {
  const { reply_markup, ...options } = params
  let batch = []
  for (const [index, item] of items.entries()) {
    const input = await prepare(data, item, config)
    const last = index === items.length - 1
    if (!["sendPhoto", "sendVideo"].includes(input.method) || (last && reply_markup)) {
      if (batch.length) await flush(data, batch, options, save)
      batch = []
      await flush(data, [input], last ? params : options, save)
    } else {
      batch.push(input)
      if (batch.length === 10 || last) {
        await flush(data, batch, options, save)
        batch = []
      }
    }
  }
}

export async function addMedia(data) {
  // animation 同时带有 document 字段，按 Telegram 的具体媒体类型优先处理。
  const kind = Object.keys(mediaTypes).find(key => data[key]?.file_id || (key === "photo" && data.photo?.length))
  if (kind) {
    const media = kind === "photo" ? data.photo.at(-1) : data[kind]
    const { type, label, ext } = mediaTypes[kind]
    const suffix = media.is_animated ? "tgs" : media.is_video ? "webm" : ext
    const file = {
      type, telegram_type: kind, bot_id: data.self_id,
      name: media.file_name || `${media.file_unique_id || media.file_id}.${suffix}`,
      size: media.file_size, mime_type: media.mime_type,
      fid: media.file_id, file_id: media.file_id, unique_id: media.file_unique_id,
      getFile: () => getFile(data.bot, media.file_id),
    }
    // getFileLink 含 Bot Token，不能直接交给插件或第三方图片服务。
    if (kind === "photo" || (kind === "sticker" && suffix === "webp") ||
        (kind === "animation" && media.mime_type === "image/gif")) {
      try {
        const buffer = await file.getFile()
        file.url = file.file = `base64://${buffer.toString("base64")}`
        file.getFile = async () => Buffer.from(file.url.slice(9), "base64")
      } catch (err) {
        logError("读取图片", err, data.self_id)
      }
    }
    data.file = file
    data.message.push(file)
    data.raw_message += `[${label}]`
  }
}

export function receiveAlbum(bot, message) {
  if (!message.media_group_id) return [message]
  const key = `${message.chat.id}:${message.media_group_id}`
  bot.albums ??= new Map
  let album = bot.albums.get(key)
  let pending
  if (!album) {
    const { promise, resolve } = Promise.withResolvers()
    pending = promise
    album = { messages: new Map, resolve }
    bot.albums.set(key, album)
  }
  album.messages.set(message.message_id, message)
  clearTimeout(album.timer)
  const flush = () => {
    bot.albums.delete(key)
    album.resolve([...album.messages.values()].sort((a, b) => a.message_id - b.message_id))
  }
  if (album.messages.size >= 10) flush()
  else album.timer = setTimeout(flush, 350)
  // 仅第一个条目占用接收队列的位置。
  return pending
}
