logger.info(logger.yellow("- 正在加载 Telegram 适配器插件"))

import makeConfig from "../../lib/plugins/config.js"
import TelegramAdapter from "./adapter/Telegram.js"
import { accountId } from "./adapter/connection.js"
import { manage } from "./adapter/admin.js"
process.env.NTBA_FIX_350 = 1

const { config, configSave } = await makeConfig("Telegram", {
  tips: "",
  permission: "master",
  proxy: "",
  reverseProxy: "",
  token: [],
  commands: {},
  image: {
    height: 1280,
    width: 1280,
  },
}, {
  tips: [
    "欢迎使用 TRSS-Yunzai Telegram Plugin ! 作者：时雨🌌星空",
    "参考：https://github.com/TimeRainStarSky/Yunzai-Telegram-Plugin",
  ],
})

// 云崽热加载入口时复用同一模块的连接，避免产生第二个轮询器。
const adapter = Bot.adapter.find(item => item instanceof TelegramAdapter) ?? new TelegramAdapter(config)
if (!Bot.adapter.includes(adapter)) Bot.adapter.push(adapter)

export class Telegram extends plugin {
  constructor() {
    super({
      name: "TelegramAdapter",
      dsc: "Telegram 适配器设置",
      event: "message",
      rule: [
        {
          reg: "^#[Tt][Gg](帮助|状态|统计|版本|重连|上线|下线|测试|代理测试|菜单|刷新菜单)(?:\\s+(?:tg_)?\\d+)?\\s*$",
          fnc: "Manage",
          permission: config.permission,
        },
        {
          reg: "^#[Tt][Gg]账号$",
          fnc: "List",
          permission: config.permission,
        },
        {
          reg: "^#[Tt][Gg]设置\\s*[0-9]+:[\\w-]+\\s*$",
          fnc: "Token",
          permission: config.permission,
        },
        {
          reg: "^#[Tt][Gg](代理|反代)(?!测试)",
          fnc: "Proxy",
          permission: config.permission,
        }
      ]
    })
  }

  Manage() {
    const self = this.e.self_id
    return manage(adapter, config, this.e.msg, msg => {
      if (this.e.bot?.closed && Bot[self]) return adapter.sendMsg({
        bot: Bot[self], id: String(this.e.chat.id), self_id: self,
      }, msg)
      return this.reply(msg)
    })
  }

  List() {
    const accounts = config.token.map(accountId)
    this.reply(`共${accounts.length}个账号：\n${accounts.join("\n")}`, true)
  }

  async Token() {
    const token = this.e.msg.replace(/^#[Tt][Gg]设置/, "").trim()
    if (config.token.includes(token)) {
      config.token = config.token.filter(item => item !== token)
      await configSave()
      try {
        await this.reply(`账号已删除，共${config.token.length}个账号`)
      } finally {
        await adapter.connections.stop(accountId(token), true)
      }
      return true
    } else {
      if (await adapter.connect(token)) {
        config.token.push(token)
        this.reply(`账号已连接，共${config.token.length}个账号`)
      } else {
        this.reply(`账号连接失败`)
        return false
      }
    }
    await configSave()
  }

  async Proxy() {
    const proxy = this.e.msg.replace(/^#[Tt][Gg](代理|反代)/, "").trim()
    if (proxy) {
      const url = URL.parse(proxy)
      if (!url || !["http:", "https:"].includes(url.protocol) || url.search || url.hash)
        return this.reply("请使用有效的 HTTP 或 HTTPS 地址，不含查询参数或片段")
    }
    if (/^#[Tt][Gg]代理/.test(this.e.msg)) {
      config.proxy = proxy
      this.reply(`代理已${proxy?"设置":"删除"}，重连后生效`)
    } else {
      config.reverseProxy = proxy
      this.reply(`反代已${proxy?"设置":"删除"}，重连后生效`)
    }
    await configSave()
  }
}

logger.info(logger.green("- Telegram 适配器插件 加载完成"))
