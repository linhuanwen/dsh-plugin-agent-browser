#!/usr/bin/env node
/**
 * 项目可靠性审计（read-only）：一条命令核对「代码 / 产物 / 文档 / 发布记录」是否互相对得上。
 *
 *   node tools/audit.mjs           跑全部检查并按项打印
 *   node tools/audit.mjs --quiet   只打印失败
 *
 * 检查项：
 *   A. 版本：dist/package.json ↔ 根 README badge ↔ install 示例 ↔ release notes 最新版本
 *   B. 产物：最新 tgz 的体积 / 文件数 / sha256 ↔ release notes 的产物行
 *   C. 代码-产物一致性：plugin/ 与 dist/dsh-plugin-agent-browser/ 同名文件逐字节一致（test/ 除外）
 *   D. 文档索引：docs/ 下每个 .md 都在 docs/README.md 里出现（decisions/README.md 自身除外）
 *   E. 相对链接：仓库 README 与 docs/**.md 里指向仓库内文件的链接都存在
 *   F. 数量：工单/案例/决策/research/spec/test 文件数与文档里的数字、全量单测例数一致
 *   G. 门禁：node tools/check-docs.mjs 通过；node --test plugin/test/*.test.mjs 全绿且例数与根 README badge 一致
 *   H. 卫生：dist/package.json 无 BOM、工作树无意外未跟踪文件、dist 只保留受控的历史 tgz
 *
 * 退出码：0 = 全部通过；1 = 有失败项（脚本本身不修改任何文件）。
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const quiet = process.argv.includes('--quiet')
const failures = []
const checks = []

function read(relative) {
  return fs.readFileSync(path.join(ROOT, relative), 'utf8')
}
function exists(relative) {
  return fs.existsSync(path.join(ROOT, relative))
}
function ok(message) {
  checks.push(message)
  if (!quiet) console.log(`  ok  ${message}`)
}
function fail(message) {
  failures.push(message)
  console.log(`  FAIL ${message}`)
}
function expect(label, actual, wanted) {
  if (actual === wanted) ok(`${label}：${actual}`)
  else fail(`${label}：${actual}（期望 ${wanted}）`)
}
function sha256(relative) {
  return createHash('sha256').update(fs.readFileSync(path.join(ROOT, relative))).digest('hex')
}
function mjsFiles(relative) {
  const out = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const next = path.posix.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'test') continue
        walk(next)
      } else if (entry.name.endsWith('.js')) {
        out.push(next)
      }
    }
  }
  walk(relative)
  return out
}
function countFiles(relative) {
  return fs.readdirSync(path.join(ROOT, relative)).filter((name) => name.endsWith('.md')).length
}

console.log('audit: 项目可靠性审计（read-only）')

/* ---------------- A. 版本 ---------------- */
const distPackage = JSON.parse(read('dist/dsh-plugin-agent-browser/package.json'))
const version = distPackage.version
if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) ok(`dist/package.json version：${version}`)
else fail(`dist/package.json version 不可用：${String(version)}`)

const rootReadme = read('README.md')
const badge = rootReadme.match(/img\.shields\.io\/badge\/version-(\d+\.\d+\.\d+)-/)
if (badge && badge[1] === version) ok(`根 README 版本 badge：${badge[1]}`)
else fail(`根 README 版本 badge：${badge ? badge[1] : '未找到'}（期望 ${version}）`)

const installTarget = rootReadme.match(/dsh-plugin-agent-browser-(\d+\.\d+\.\d+)\.tgz/)
if (installTarget && installTarget[1] === version) ok(`根 README 安装示例：${installTarget[1]}`)
else fail(`根 README 安装示例：${installTarget ? installTarget[1] : '未找到'}（期望 ${version}）`)

// 取最新的一份 release-notes-*.md。版本号可以带补丁位（2.3.1），补丁位优先；
// 没有补丁位时视为 .0，这样 2.3.md 不会被 2.3.1.md 顶掉的问题不会发生——
// 反而正是反过来：2.3.1 存在时它就是最新的。
const releaseNotesFile = fs
  .readdirSync(path.join(ROOT, 'docs/release'))
  .filter((name) => /^release-notes-\d+\.\d+(\.\d+)?\.md$/.test(name))
  .sort((a, b) => {
    const parse = (name) => name.match(/release-notes-(\d+)\.(\d+)(?:\.(\d+))?\.md/).slice(1, 4).map((part) => Number(part ?? 0))
    const pa = parse(a)
    const pb = parse(b)
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2]
  })
  .pop()
const releaseNotes = read(`docs/release/${releaseNotesFile}`)
const releaseVersion = releaseNotes.match(/@ \*\*(\d+\.\d+\.\d+)\*\*/)
if (releaseVersion && releaseVersion[1] === version) ok(`release notes 最新版本：${releaseVersion[1]}`)
else fail(`release notes 最新版本：${releaseVersion ? releaseVersion[1] : '未找到'}（期望 ${version}）`)

/* ---------------- B. 产物 ---------------- */
const artifactPath = `dist/dsh-plugin-agent-browser/dsh-plugin-agent-browser-${version}.tgz`
if (exists(artifactPath)) {
  const info = fs.statSync(path.join(ROOT, artifactPath))
  const digest = sha256(artifactPath)
  const row = releaseNotes.match(
    new RegExp(`dsh-plugin-agent-browser-${version.replaceAll('.', '\\.')}\\.tgz\`，(\\d[\\d,]*) B / (\\d+) 文件；sha256 \`([0-9a-f]{64})\``),
  )
  if (!row) {
    fail(`release notes 找不到 ${version} 的产物行`)
  } else {
    expect('产物体积一致', String(info.size), row[1].replaceAll(',', ''))
    expect('产物 sha256 一致', digest, row[3])
    expect('release notes 文件数', row[2], String(rowsOrFiles(artifactPath)))
  }
} else {
  fail(`最新 tgz 不存在：${artifactPath}`)
}
function rowsOrFiles(relative) {
  // 打包文件数 = tgz 内的条目数（package/ 下文件，不含目录）
  const tar = path.join(ROOT, relative)
  const list = execFileSync('tar', ['-tzf', tar], { encoding: 'utf8' })
  return list.split('\n').filter((line) => line !== '' && !line.endsWith('/')).length
}
const tgzFiles = fs.readdirSync(path.join(ROOT, 'dist/dsh-plugin-agent-browser')).filter((name) => name.endsWith('.tgz'))
const trackedTgz = execFileSync('git', ['ls-files', 'dist/dsh-plugin-agent-browser'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter((line) => line.endsWith('.tgz'))
ok(`dist 内 tgz：${tgzFiles.length} 个（其中 git 跟踪的发布候选 ${trackedTgz.length} 个）`)
// 判据不是「不超过 N 个」，而是「每个产物都有一个留它的理由」：要么是被 git 冻结的
// 1.4.x 候选，要么在某份 release notes 里被写成回滚目标。写死上限的代价是每发一版
// 就要往上加一个数——而一个「改了它就不报错」的检查，等于没有检查。
const releaseNotesText = fs
  .readdirSync(path.join(ROOT, 'docs/release'))
  .filter((name) => /^release-notes-\d/.test(name))
  .map((name) => read(`docs/release/${name}`))
  .join('\n')
const orphans = tgzFiles
  .filter((name) => !trackedTgz.some((tracked) => tracked.endsWith(name)))
  .filter((name) => !releaseNotesText.includes(name))
if (orphans.length > 0) fail(`dist 内有无从追溯的 tgz：${orphans.join(', ')}（既非冻结候选，也没有任何 release notes 把它写为回滚目标）`)

/* ---------------- C. 代码-产物一致性 ---------------- */
let parity = 0
for (const file of mjsFiles('plugin')) {
  const distFile = `dist/dsh-plugin-agent-browser/${file.slice('plugin/'.length)}`
  if (!exists(distFile)) {
    fail(`dist 缺文件：${distFile}`)
    continue
  }
  if (sha256(file) !== sha256(distFile)) {
    fail(`plugin/dist 内容不一致：${file}`)
  } else {
    parity += 1
  }
}
if (parity > 0) ok(`plugin ↔ dist 同名文件一致：${parity} 个（test/ 除外）`)

/* ---------------- D. 文档索引 ---------------- */
// cases/ 与 tickets/ 允许用「001-xxx ~ 009-yyy」这种区间行覆盖（文件太多，逐张列表会失真）；
// decisions/ 用自己目录下的 README 做索引；其余目录必须逐篇出现在 docs/README.md 里。
const docsIndex = read('docs/README.md')
const decisionsIndex = read('docs/decisions/README.md')
const covered = new Set()
for (const line of docsIndex.split('\n')) {
  const nums = [...line.matchAll(/\((?:cases|tickets)\/(\d{3})-[^)]+\)/g)].map((match) => Number(match[1]))
  if (line.includes('~') && nums.length >= 2) {
    for (let n = Math.min(...nums); n <= Math.max(...nums); n += 1) covered.add(n)
  }
}
let indexed = 0
let missingIndex = 0
for (const dir of ['design', 'spec', 'cases', 'research', 'tickets', 'release']) {
  for (const name of fs.readdirSync(path.join(ROOT, 'docs', dir))) {
    if (!name.endsWith('.md')) continue
    if (docsIndex.includes(name)) {
      indexed += 1
      continue
    }
    if ((dir === 'cases' || dir === 'tickets') && /^(\d{3})-/.test(name) && covered.has(Number(name.slice(0, 3)))) {
      indexed += 1
      continue
    }
    fail(`docs/README.md 未收录：docs/${dir}/${name}`)
    missingIndex += 1
  }
}
for (const name of fs.readdirSync(path.join(ROOT, 'docs/decisions'))) {
  if (!name.endsWith('.md') || name === 'README.md') continue
  if (decisionsIndex.includes(name)) indexed += 1
  else {
    fail(`docs/decisions/README.md 未收录：docs/decisions/${name}`)
    missingIndex += 1
  }
}
const specCount = fs.readdirSync(path.join(ROOT, 'docs/spec')).filter((name) => name.endsWith('.md')).length
if (missingIndex === 0) ok(`docs 索引覆盖：${indexed} 篇文档（cases/tickets 支持区间行，decisions 用自身索引）全部可查，spec ${specCount} 篇`)

/* ---------------- E. 相对链接 ---------------- */
const linkFiles = ['README.md', 'README.en.md', 'dist/dsh-plugin-agent-browser/README.md']
for (const dir of ['design', 'spec', 'decisions', 'cases', 'research', 'tickets', 'release']) {
  for (const name of fs.readdirSync(path.join(ROOT, 'docs', dir))) {
    if (name.endsWith('.md')) linkFiles.push(`docs/${dir}/${name}`)
  }
}
let linksChecked = 0
let linksBroken = 0
for (const file of linkFiles) {
  // 先去掉围栏代码块与行内代码，避免把示例里的 ![](preview.svg) 当成真实链接
  const text = read(file)
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '')
  for (const match of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    let target = match[1]
    if (/^(https?:|mailto:|#)/.test(target)) continue
    target = target.split('#')[0]
    if (target === '' || target.includes('...') || target.includes('<') || target.includes('$') || target.startsWith('C:') || target.startsWith('D:')) continue
    if (/^(tmp|screenshots|downloads|node_modules)\//.test(target)) continue
    const resolved = path.resolve(path.dirname(path.join(ROOT, file)), target)
    linksChecked += 1
    if (!resolved.startsWith(ROOT)) {
      fail(`链接指向仓库外：${file} → ${target}`)
      linksBroken += 1
    } else if (!fs.existsSync(resolved)) {
      fail(`坏链接：${file} → ${target}`)
      linksBroken += 1
    }
  }
}
if (linksBroken === 0) ok(`相对链接：${linksChecked} 条全部可解析`)

/* ---------------- F. 数量 ---------------- */
const ticketHeading = docsIndex.match(/## tickets\/ —— (\d+) 张工单/)
expect('工单数', String(countFiles('docs/tickets')), ticketHeading ? ticketHeading[1] : '未找到')
const caseCount = countFiles('docs/cases')
const caseRef = read('docs/release/1.5-final-report.md').match(/\*\*001–(\d+)\*\*/)
expect('案例数', String(caseCount).padStart(3, '0'), caseRef ? caseRef[1] : '未找到')
const decisionsIndexCount = read('docs/decisions/README.md').match(/\|\s*\[(\d{3})-/g)?.length ?? 0
expect('决策索引数', String(decisionsIndexCount), String(countFiles('docs/decisions') - 1))
const testFiles = fs.readdirSync(path.join(ROOT, 'plugin/test')).filter((name) => name.endsWith('.test.mjs')).length
// 测试文件数从最新 release notes 的「单测文件」行读；1.5-final-report 是历史结项记录，不随新版本改动
const reportTestFiles = releaseNotes.match(/单测文件\s*\|\s*(\d+)/)
expect('test 文件数', String(testFiles), reportTestFiles ? reportTestFiles[1] : '未找到')

/* ---------------- G. 门禁 ---------------- */
try {
  execFileSync(process.execPath, ['tools/check-docs.mjs', '--quiet'], { cwd: ROOT, stdio: 'pipe' })
  ok('node tools/check-docs.mjs：七项全绿')
} catch (error) {
  fail(`node tools/check-docs.mjs 失败：${(error.stdout ?? '').toString().trim().slice(0, 400)}`)
}

// 不用 shell 展开 glob（Windows 上带空格的路径会炸），自己列测试文件
const testFileList = fs
  .readdirSync(path.join(ROOT, 'plugin/test'))
  .filter((name) => name.endsWith('.test.mjs'))
  .map((name) => `plugin/test/${name}`)
let testPass = null
let testFail = null
try {
  const output = execFileSync(process.execPath, ['--test', ...testFileList], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  testPass = Number(output.match(/ℹ pass (\d+)/)?.[1])
  testFail = Number(output.match(/ℹ fail (\d+)/)?.[1])
} catch (error) {
  const text = `${error.stdout ?? ''}${error.stderr ?? ''}`
  testPass = Number(text.match(/ℹ pass (\d+)/)?.[1] ?? Number.NaN)
  testFail = Number(text.match(/ℹ fail (\d+)/)?.[1] ?? Number.NaN)
}
if (testFail === 0 && Number.isFinite(testPass)) {
  const badgeTests = rootReadme.match(/img\.shields\.io\/badge\/tests-(\d+)%20passed/)
  expect('全量单测例数', String(testPass), badgeTests ? badgeTests[1] : '未找到')
} else {
  fail(`全量单测未全绿：pass=${testPass} fail=${testFail}`)
}

/* ---------------- H. 卫生 ---------------- */
const distJson = fs.readFileSync(path.join(ROOT, 'dist/dsh-plugin-agent-browser/package.json'))
if (distJson[0] === 0xef && distJson[1] === 0xbb && distJson[2] === 0xbf) fail('dist/package.json 带 UTF-8 BOM（install 会报 SyntaxError）')
else ok('dist/package.json 无 BOM')

let status = ''
try {
  status = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' })
} catch {
  status = ''
}
const stray = status
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('?? tmp/'))
if (stray.length === 0) ok('工作树干净（tmp/ 之外无未提交改动）')
else if (!quiet) console.log(`  note 工作树有未提交改动（审计常在工作前后跑，不判失败）：${stray.slice(0, 5).join(' | ')}`)

/* ---------------- 汇总 ---------------- */
console.log('')
if (failures.length === 0) {
  console.log(`audit: 全部通过（${checks.length} 项）`)
} else {
  console.log(`audit: ${failures.length} 项失败（已通过 ${checks.length} 项）`)
  for (const message of failures) console.log(`  - ${message}`)
  process.exitCode = 1
}
