#!/usr/bin/env node
/**
 * Static-fetch triage: for each candidate site, fetch it once with a plain HTTP
 * client and decide what a `web_fetch`-style reader would get.
 *
 * Why this exists: background mode (no browser panel) must know, in advance,
 * which sites are worth a `web_fetch` and which always come back as a
 * JavaScript shell or a block page. Every such site that is discovered at
 * runtime costs one failed fetch plus one escalation; a table costs nothing.
 *
 * This is a *triage*, not a fix: it runs outside the agent context so the
 * 30-page dump never enters the conversation, and it prints one line per site.
 *
 *   node tools/probe/static-fetch-triage.mjs [--json out.json] [--only 淘宝,京东]
 *
 * Verdicts:
 *   static-ok  visible text present, no shell/block markers — `web_fetch` wins
 *   shell      renders to almost nothing without JS — browser directly
 *   blocked    403/429/503 or a WAF/CAPTCHA marker — browser (may need a human)
 *   login      login wall — browser (the user may already be signed in)
 *   unknown    fetch failed or ambiguous — inspect by hand
 */

import { writeFileSync } from 'node:fs'

const TIMEOUT_MS = 12_000
const CONCURRENCY = 5
const MAX_BYTES = 512 * 1024

/** Candidates: the user asked for domestic shopping and map sites first. */
const SITES = [
  // shopping
  ['淘宝', 'https://www.taobao.com/'],
  ['天猫', 'https://www.tmall.com/'],
  ['京东', 'https://www.jd.com/'],
  ['拼多多', 'https://www.pinduoduo.com/'],
  ['苏宁易购', 'https://www.suning.com/'],
  ['唯品会', 'https://www.vip.com/'],
  ['当当', 'https://www.dangdang.com/'],
  ['网易严选', 'https://you.163.com/'],
  ['1688', 'https://www.1688.com/'],
  ['抖音商城', 'https://www.douyin.com/'],
  ['小红书', 'https://www.xiaohongshu.com/'],
  ['美团', 'https://www.meituan.com/'],
  ['大众点评', 'https://www.dianping.com/'],
  ['闲鱼', 'https://www.goofish.com/'],
  // maps
  ['百度地图', 'https://map.baidu.com/'],
  ['高德地图', 'https://www.amap.com/'],
  ['腾讯地图', 'https://map.qq.com/'],
  ['天地图', 'https://www.tianditu.gov.cn/'],
  ['必应地图', 'https://www.bing.com/maps'],
  ['谷歌地图', 'https://www.google.com/maps'],
  // travel / ticketing
  ['12306', 'https://www.12306.cn/'],
  ['携程', 'https://www.ctrip.com/'],
  ['飞猪', 'https://www.fliggy.com/'],
  // heavy SPAs and social
  ['知乎', 'https://www.zhihu.com/'],
  ['微博', 'https://weibo.com/'],
  ['B站', 'https://www.bilibili.com/'],
  ['豆瓣', 'https://www.douban.com/'],
]

const SHELL_MARKERS = [
  /<div id="root">\s*<\/div>/i,
  /<div id="app">\s*<\/div>/i,
  /__NEXT_DATA__/,
  /window\.__NUXT__/,
  /请启用\s*JavaScript/i,
  /requires?\s+JavaScript/i,
  /Loading\.\.\./i,
]

/**
 * Strong block markers only. A bare `captcha` / `geetest` match is a false
 * positive: 豆瓣 inlines `$('#lzform').find('.item-captcha')`, 腾讯地图 loads
 * `ssl.captcha.qq.com/tencent-kepler.js`, B站 lists `static.geetest.com` in a
 * filter array. Those are normal pages that happen to ship a CAPTCHA SDK.
 * A real block shows a challenge *page* or redirects to a verify host.
 */
const BLOCK_MARKERS = [
  /cf-chl/i,
  /challenge-platform/i,
  /urn:challenge/i,
  /verify\.meituan\.com/,
  /punish\?/i,
  /人机验证/,
  /滑动验证/,
  /访问过于频繁/,
]

/** A redirect into a passport/verify host is a wall, wherever the body lands. */
const WALL_HOSTS = [/passport\./i, /\/signin/i, /\/login/i, /\/visitor\//i, /verify\./i]

const LOGIN_MARKERS = [/请登录/, /扫码登录/, /账号登录/, /sign in/i, /log in to continue/i]

function header(name, value) {
  return `<${name}> ${value}`
}

function stripNoise(html) {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

async function probe([label, url]) {
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  const row = { label, url, status: 0, finalUrl: '', bytes: 0, textChars: 0, title: '', verdict: 'unknown', note: '' }
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    })
    row.status = response.status
    row.finalUrl = response.url
    const buffer = await response.arrayBuffer()
    row.bytes = buffer.byteLength
    const html = new TextDecoder('utf-8', { fatal: false }).decode(buffer.slice(0, MAX_BYTES))
    const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    row.title = title === null ? '' : title[1].replace(/\s+/g, ' ').trim().slice(0, 60)
    const visible = stripNoise(html)
    row.textChars = visible.length

    const blocked = BLOCK_MARKERS.some((pattern) => pattern.test(html))
    const challenged = BLOCK_MARKERS.some((pattern) => pattern.test(html)) || /验证中心/.test(row.title)
    const walled = WALL_HOSTS.some((pattern) => pattern.test(row.finalUrl))
    const shell = SHELL_MARKERS.some((pattern) => pattern.test(html))
    const login = LOGIN_MARKERS.some((pattern) => pattern.test(visible))
    const status = row.status

    if (status === 403 || status === 429 || status === 503) {
      row.verdict = 'blocked'
      row.note = `HTTP ${status}`
    } else if (challenged) {
      row.verdict = 'blocked'
      row.note = 'challenge/WAF page'
    } else if (walled) {
      row.verdict = 'login'
      row.note = `redirected to ${new URL(row.finalUrl).host}`
    } else if (blocked) {
      row.verdict = 'blocked'
      row.note = 'WAF marker'
    } else if (row.textChars < 200) {
      row.verdict = 'shell'
      row.note = `only ${row.textChars} chars of visible text`
    } else if (shell && row.textChars < 800) {
      row.verdict = 'shell'
      row.note = 'JS app mount point'
    } else if (login && row.textChars < 1200) {
      row.verdict = 'login'
      row.note = 'login wall'
    } else if (status >= 200 && status < 300) {
      row.verdict = 'static-ok'
      row.note = `${row.textChars} chars`
    } else {
      row.verdict = 'unknown'
      row.note = `HTTP ${status}`
    }
  } catch (error) {
    row.verdict = 'unknown'
    row.note = error?.name === 'AbortError' ? `timeout ${TIMEOUT_MS}ms` : String(error?.message ?? error).slice(0, 80)
  } finally {
    clearTimeout(timer)
    row.ms = Date.now() - started
  }
  return row
}

async function pool(items, size, work) {
  const results = new Array(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await work(items[index])
    }
  })
  await Promise.all(runners)
  return results
}

const argv = process.argv.slice(2)
const onlyIndex = argv.indexOf('--only')
const only = onlyIndex >= 0 ? new Set(String(argv[onlyIndex + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean)) : null
const jsonIndex = argv.indexOf('--json')
const jsonPath = jsonIndex >= 0 ? argv[jsonIndex + 1] : ''

const selected = only === null ? SITES : SITES.filter(([label, url]) => only.has(label) || only.has(url))

const rows = await pool(selected, CONCURRENCY, probe)

const order = { 'static-ok': 0, shell: 1, blocked: 2, login: 3, unknown: 4 }
rows.sort((a, b) => (order[a.verdict] - order[b.verdict]) || a.label.localeCompare(b.label, 'zh-Hans-CN'))

console.log(header('verdict', 'site | status | text chars | note'))
for (const row of rows) {
  console.log(`${row.verdict.padEnd(10)} ${row.label} | ${row.status} | ${row.textChars} | ${row.note}`)
}

const tally = rows.reduce((acc, row) => {
  acc[row.verdict] = (acc[row.verdict] ?? 0) + 1
  return acc
}, {})
console.log(header('tally', JSON.stringify(tally)))

if (jsonPath !== '') {
  writeFileSync(jsonPath, JSON.stringify(rows, null, 2), 'utf8')
  console.log(header('wrote', jsonPath))
}
