// DSH 运行时模块的 profile 解析加载（移植自 deepseek-harness-hashline 的
// profile-modules，对齐 deepseek-harness-zh_pro 的 loadSchemastery 模式）：
// 从当前 profile 的模块解析上下文加载 DSH 提供的运行时模块，避免本包显式
// 依赖（@deepseek-ai/* 一律不写入 dependencies/peerDependencies），同时与
// 主进程拿到同一模块实例。加载失败降级返回 null，不抛异常。
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

interface ModuleState {
  cache: unknown
  failed: boolean
}

const mcpClientState: ModuleState = { cache: undefined, failed: false }
const atomicWriteState: ModuleState = { cache: undefined, failed: false }

/** 桌面版 Host（Electron RunAsNode）argv 不带 --profile，profile 固定为 desktop
 * （apps/desktop/src/paths.ts）；此时不能落回 web 默认，否则 createRequire 会
 * 锚到 web profile，拿不到与桌面运行时（asar 内）同实例的 DSH 模块。 */
export function profileNameFrom(argv: readonly string[], electronVersion: string | undefined): string {
  const flag = argv.indexOf('--profile')
  if (flag !== -1 && flag + 1 < argv.length && !argv[flag + 1].startsWith('-')) {
    return argv[flag + 1]
  }
  if (electronVersion !== undefined) return 'desktop'
  return 'web'
}

export function profileName(): string {
  return profileNameFrom(process.argv, process.versions.electron)
}

// 与 hashline 蓝本的差异：这里用 posix.join 固定 POSIX 分隔符拼接，而不是平台
// path.join——profile 路径的输出需跨平台确定（测试断言 `/tmp/.../profiles/web`
// 逐字固定）；Windows 的 fs/createRequire 同样接受正斜杠，行为不受影响。
export function profileDir(): string {
  const home = process.env.DSH_HOME || posix.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
  return posix.join(home, 'profiles', profileName())
}

// DSH 0.1.7-rc 的组合批次经模块 hooks 管线并行动态 import 官方插件的 ESM；
// 同步 require(esm)（包括目标包 CJS 入口内部的 require）会撞 Node 的
// 「not yet fully loaded」：管线被当前同步栈阻塞，重试永远等不到加载完成。
// 因此用 require.resolve 系只做解析（不求值、无竞态），并优先取 exports 的
// import 条目做异步 import：整条依赖链都排进同一条管线串行交付，天然无竞态；
// 顶层 await 保证调用方模块求值前就绪。
function profileEntryPath(requireFromProfile: NodeRequire, name: string): string {
  const requireEntry: string = requireFromProfile.resolve(name)
  try {
    const manifestPath: string = requireFromProfile.resolve(`${name}/package.json`)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      exports?: Record<string, unknown>
      main?: unknown
    }
    const selfExport: unknown = manifest?.exports?.['.']
    const entry = typeof selfExport === 'string'
      ? selfExport
      : typeof selfExport === 'object' && selfExport !== null
        ? (selfExport as { import?: unknown; default?: unknown }).import ?? (selfExport as { default?: unknown }).default
        : undefined
    if (typeof entry === 'string') return resolve(dirname(manifestPath), entry)
    if (typeof manifest?.main === 'string') return resolve(dirname(manifestPath), manifest.main)
  } catch {
    // exports 不可读时退回 require 条目。
  }
  return requireEntry
}

async function importFromProfile(name: string, state: ModuleState): Promise<void> {
  for (const base of resolutionBases()) {
    try {
      const entry = profileEntryPath(createRequire(base), name)
      const mod = (await import(pathToFileURL(entry).href)) as { default?: unknown } | null | undefined
      // DSH 0.2.1-rc.2 实测：这两个包都**没有** default 导出，聚合面就是整个
      // 命名空间（mcp-client 导出 name/inject/Config/apply；atomic-write 导出
      // writeFileAtomic/withFileLock，见各自 package.json 的 exports["."]）。
      // 因此这里取到的是命名空间本身；保留 default 优先的写法只为兼容将来
      // 可能出现的 default 聚合面，取到的成员名不变。
      state.cache = mod !== null && mod !== undefined && mod.default !== undefined ? mod.default : mod
      return
    } catch {
      // 换下一个解析起点。
    }
  }
  state.cache = undefined
}

// 串行预载：失败保持 cache undefined，由 loadFromProfile 的同步兜底兜住。
await importFromProfile('@deepseek-ai/dsh-mcp-client', mcpClientState)
await importFromProfile('@deepseek-ai/dsh-atomic-write', atomicWriteState)

function loadFromProfile(name: string, state: ModuleState): unknown {
  if (state.cache !== undefined) return state.cache
  if (state.failed) return null
  // 同步兜底：仅预载失败后（如脱离 profile 的测试/CLI 环境）首次调用时尝试；
  // 引擎环境再次拒绝即永久标记，避免每次调用都抛错。
  for (const base of resolutionBases()) {
    try {
      const mod = createRequire(base)(name)
      state.cache = mod !== null && mod !== undefined && mod.default !== undefined ? mod.default : mod
      return state.cache
    } catch {
      // 换下一个解析起点。
    }
  }
  state.failed = true
  return null
}

/**
 * 运行时模块的解析起点，按优先级排列。
 *
 * 为什么不能只锚 profile：profile 用 pnpm `nodeLinker: hoisted`，只安装用户显式
 * 声明的依赖；2026-11-28 在 DSH 0.2.3-alpha.3 实测 `@deepseek-ai/dsh-mcp-client`
 * 与 `@deepseek-ai/dsh-atomic-write` 都不在 profile 的 node_modules 里（只有用户
 * 装的插件），只锚 profile 会让 `loadMcpClient()` 恒为 null、项目级 MCP 一个都挂不上。
 * 宿主的安装目录与进程入口一定解析得到它们，因此依次兜底；第一个能解析的起点胜出，
 * 解析到的文件 URL 与宿主自己 import 的一致（ESM 缓存同一实例）。
 */
export function resolutionBases(): string[] {
  const bases: string[] = [join(profileDir(), 'package.json')]
  const installDir = process.env.DSH_INSTALL_DIR
  if (typeof installDir === 'string' && installDir !== '') bases.push(join(installDir, 'package.json'))
  const entry = process.argv[1]
  if (typeof entry === 'string' && entry !== '') bases.push(resolve(entry))
  return [...new Set(bases)]
}

export function loadMcpClient(): unknown {
  return loadFromProfile('@deepseek-ai/dsh-mcp-client', mcpClientState)
}

export function loadAtomicWrite(): unknown {
  return loadFromProfile('@deepseek-ai/dsh-atomic-write', atomicWriteState)
}
