# 开发指南（development）

> 本文件是源码地图、依赖策略、构建与测试的**唯一权威位置**。
> 用户可见语义见 [`behavior.md`](behavior.md)；设计依据见 [`design.md`](design.md)；
> 按症状诊断见 [`troubleshooting.md`](troubleshooting.md)。

## 1. 仓库结构

| 路径 | 职责 |
| --- | --- |
| `src/*.ts` | 唯一手写实现源码 |
| `src/tests/*.test.mts` | `node:test` 测试源码 |
| `cordis.patch.yml` | 随包发布的持久 bundle patch（行 id `dsh-project-mcp`） |
| `lib/` | Host 构建产物（`tsc`），**不得手改** |
| `.tsbuild/` | 测试构建产物（`tsc`），**不得手改** |
| `docs/` | 按主题拆分的权威文档 |
| `temp/` | 临时产物，已 gitignore |

`lib/` 与 `.tsbuild/` 只能由构建命令生成。

## 2. 源码地图

| 模块 | 职责 | I/O |
| --- | --- | --- |
| `index.ts` | 插件入口 `apply`：装配命令、订阅 `agent/created` 与 `agent/disposed`、挂载与卸载、写信任存储、持有按 `url` 的进行中启动表、控制台视图缓存（TTL + 主动失效）与后台挂载去重表 | **唯一做会话数据 I/O 与 Cordis 交互的模块**（`profile-modules.ts` / `serve.ts` 是显式例外，见下） |
| `config-guard.ts` | 挂载前的 Config 自校验（`validateMountConfig`）与只记类型名的 `errorName` | 纯函数 |
| `types.ts` | 宿主服务的最小鸭子类型（`HostContext` / `AgentContext` / `CommandsService` / `SystemPromptService` / `LoaderService` / `AgentShape` / `McpClientConfig` / `ServeMetadata`） | 无 |
| `profile-modules.ts` | 从 profile / DSH 安装目录 / 宿主入口三个起点解析并预载 DSH 运行时模块（`resolutionBases()`） | 模块解析 + 文件读 |
| `discovery.ts` | 项目根发现（向上找 `.git`）、`.mcp.json` 读取与解析；顶层无 `mcpServers` 时的**兼容解析**（只收含 `command` / `url` / `type` 的对象值，命中则置 `implicitServers`） | 纯函数 + 注入 I/O |
| `values.ts` | `${VAR}` 展开与不受信 JSON 的形状守卫（`asStringArray` / `asStringRecord` / `expandRecord` / `expandList`） | 纯函数 |
| `translate.ts` | 条目 → `McpClientConfig`、`serverName` 规范化、解析 `serve` 字段 | 纯函数 |
| `health.ts` | `checkHealth` / `waitReady` / `isHttpUrl`：就绪探测与轮询（`fetch`、定时器、时钟全部注入） | 纯函数 + 注入 I/O |
| `serve.ts` | `planServeStart`（`serve` → 启动计划）、`deriveHealthUrl`、`splitServe`（剥离 `serve`）、`ensureServeReady`（编排 + 并发去重）、`isPowerShellCommand` / `spawnOptionsFor`（平台 + 命令 → spawn 选项）、`spawnDetached`（脱离进程启动） | 纯函数 + 注入 I/O；`spawnDetached` 是**真实进程 I/O**，但 `spawn` 与 `platform` 可注入（平台 × 命令各分支都有单测，并做过双向变异测试） |
| `trust.ts` | 信任存储读写、规范化指纹、批准/撤销、存储路径 | 纯函数 + 注入 I/O |
| `global-rows.ts` | 从 Loader 树收集全局 `mcp-client` 行的 `serverName` | 纯函数（只读遍历） |
| `session.ts` | `planSessionMount`：会话 → 挂载决策（纯函数，零 I/O）；兼容命中时把"缺少 `mcpServers` 包裹"写进计划的 `diagnostics` | 纯函数 |
| `session-tag.ts` | `withSessionTag`：给 stdio config 追加 `--project-mcp-session <SessionId>` 标记（返回新对象） | 纯函数 |
| `console-view.ts` | `composeConsoleView`：计划 + 挂载记账 + serve 进行中表 → 控制台视图 | 纯函数 |
| `same-origin.ts` | `requestAllowed`：两座 HTTP 桥**共用**的同源三重围栏（peer 回环 + `Host` 白名单 + `sec-fetch-site`/`Origin`），拒绝理由 `loopback-only` / `same-origin-only` | 纯函数 |
| `console-bridge.ts` | `installConsoleBridge`：`webServer` 前缀路由（status/start/revoke），每个请求先过 `same-origin.ts` 的 `requestAllowed`（**不接收 nonce、不注册 `tapIndex`**）；同一 (动作, 会话, 服务器) 的在途请求只执行一次、重复到达立刻回 `accepted`，每个动作另有等待上限 | 注入 I/O；真实 HTTP I/O |
| `debug-view.ts` | 调试台纯函数投影：`parseMcpToolName` / `groupTools` / `groupIdOf` / `filterTools` / `formFields` / `buildArguments` | 纯函数 |
| `debug-executor.ts` | `DebugExecutor`：`callId` 序列、取消表、结果块投影（`.value` 优先、图片 4 MiB 截断）、`CallIdConflictError`；单次调用形状由 `index.ts` 的 `adaptDebugTools()` 适配宿主批量 `execute` | 纯函数 + 注入时钟 |
| `debug-bridge.ts` | `installDebugBridge`：`webServer` 前缀路由（tools / call / cancel / prompt-sections）+ `projectTools` / `projectGroups` 投影 | 注入 I/O；真实 HTTP I/O |
| `client.js` | Client 半边（plain-JS bundle）：输入区按钮 + 内联锚定弹层；`conversation.view` 的「工具调试」Tab（工具树 / 调用 / 结果 / 提示词面）。只渲染 Host 算好的视图；状态取数走**有界轮询**（单飞 + 超时 + 指数退避 + 可见性暂停，见 §10.3） | 浏览器侧；不做会话数据折叠 |

**依赖方向**（单向，无环）：

```
index.ts ──> session.ts ──> discovery.ts, translate.ts, trust.ts, global-rows.ts
   │                              │
   │                              ├──> serve.ts ──> health.ts, values.ts, config-guard.ts
   │                              └──> values.ts, types.ts
   ├──> console-view.ts, console-bridge.ts ──> same-origin.ts
   ├──> debug-bridge.ts ──> debug-executor.ts, debug-view.ts, same-origin.ts
   ├──> config-guard.ts ──> types.ts
   ├──> session-tag.ts ──> types.ts
   ├──> serve.ts（ensureServeReady / spawnDetached / splitServe）
   └──> profile-modules.ts
```

调试台三件套的分层与其它模块一致：`debug-view.ts` 零 I/O（分组、表单投影、参数拼装），
`debug-executor.ts` 只注入时钟（取消表与结果投影），`debug-bridge.ts` 是唯一真实 HTTP I/O。
**不要**把 schema→表单的规则搬进 `client.js`：那会让"表单字段和真实 schema 不符"变成
两处实现的分叉，而调试台最不该骗人的正是这一点。

**列出与执行必须同 scope**（2026-10-26 修复）：宿主 `tools` 服务分层注册，挂在 `agent.ctx`
的会话级 MCP 工具在全局视角不可见也不可执行。`/api/tools` 与 `/api/call` 都把 `session`
解析成 agent（`skillScopeOf`，与技能页共用）传入 `schemas(scope)` / `execute({ agent })`。
改动任何一边时保持两边同视角，否则会退回"列表里有、点了报 UNKNOWN_TOOL"或"会话级工具
整体隐形"这两个失败形态。

**两座桥现已统一为同一围栏**（`docs/behavior.md` §7A.5 记了完整教训）：`src/same-origin.ts` 的
`requestAllowed` 是**唯一实现**，`console-bridge.ts` 与 `debug-bridge.ts` 都调它，谁都不再自带一份
准入逻辑。历史是两段：2026-10-24 调试台照抄 nonce 方案（`tapIndex` 注 `<meta>` + 校验自定义头），
真机上一个工具都拿不到——`tapIndex` 在真实组合里没有生效，每个请求 403；2026-10-28 控制台按钮在
**桌面版**（Electron）上踩同一个坑——桌面页文档由 shell 直读打包 dist、不经 Host 的 `renderIndex()`，
`tapIndex` **永不执行**，nonce 恒缺席，按钮按"本项目没有 MCP"静默隐藏（Web 版正常）。
改这块之前先读那节：**不要**把 nonce 加回来，也**不要**在任何一座桥里复制一份围栏逻辑。

另一条同类陷阱：`apply` 里取 `tools` 服务**不能缓存到闭包里**。Cordis 服务可能晚于本插件
就绪，缓存下来的 `undefined` 会让秒级重试永远短路、调试路由一辈子装不上；`tryInstallDebugBridge`
每次被调用都重新 `ctx.get('tools')`。

**Client 半边（`client.js`）的槽位契约**（与 `@deepseek-ai/dsh-client-ui-slots` 的真实契约逐条对应，2026-10-19 以源码核实）：

- `conversation.input.left` 是**严格会话槽位**，但 owner 渲染时只传 `{}`（`InputBar.tsx`
  的 `renderSlot('conversation.input.left', {})`）——**标准 props 与 owner props 里都没有
  `sessionId`**。当前会话 id 必须经注册项的 `inject: sessionId => ({ sessionId })` 注入：
  SlotCore 对严格会话槽位以**确定的 `sessionId` 调用 inject**，返回值并入组件 props
  （官方 `ui-plan` / `ui-permission-presets` 同此用法；`ui-slots` 的 `InjectParams` 类型钉死该形状）。
- 弹层由按钮组件**内联渲染**（fixed，锚定按钮上方）：点外部 / Esc / 窗口缩放关闭，动作后保持
  打开看状态更新。刻意**不用** `shell.overlay`——它是 root 作用域（inject 收到的 `sessionId`
  是 `undefined`），上一版跨组件共享开关状态还曾导致弹层无法关闭；也**不** require primitives
  的 `Menu`：那要在 package.json 声明 `dsh.client.external`，而 dsh.client 元数据按包名缓存到
  进程重启才失效，为一个 dismiss 行为不值得再要一次重启。
- 检测中按钮显示"图标 + 转圈"（behavior §7.1）；检测完成且无可用计划才隐藏。
- `package.json` 的 `dsh.client` 形状（platform/immediately/inject）与官方 decoration 模板一致；
  **client 半边首次供应需要一次 DSH 重启**（`clientModules` 的"非 client 包"否定判定按
  Loader specifier 缓存、直到进程重启才失效——删除 → 重装不刷新它，见 §8）。

**职责边界**：`session.ts` / `translate.ts` / `discovery.ts` / `trust.ts` / `global-rows.ts`
/ `session-tag.ts` / `values.ts` / `health.ts` / `serve.ts` 各自只承担一件事、互不依赖（除上面
标出的单向依赖），且全部通过注入 I/O（或干脆无 I/O）保持可彻底单测。`index.ts` 是唯一的装配层，
因此它的测试是"假 ctx + 真实 fs"的集成冒烟，而非穷尽单测。

**"唯一做 I/O"的准确范围**：`index.ts` 是唯一做**会话数据** I/O（`.mcp.json` 与信任存储
的读写）与 Cordis 交互的模块。上表把 `profile-modules.ts` 的 I/O 记为"模块解析 + 文件读"
——它**确实**做真实 I/O（`readFileSync` 读 `package.json`、`createRequire`、动态 `import`），
是这条不变量的**显式例外**：那是 profile 模块解析，与会话数据无关，且刻意独立成模块以便
隔离"从 profile 载入 DSH 运行时模块"这一副作用（模块顶层就会执行，见 §7.4 的 `DSH_HOME`
时序要求）。`serve.ts` 的 `spawnDetached` 是**第二个例外**：它启动一个外部进程，同样不属于
会话数据，且与"怎么启动服务"的全部知识同处一室才不会被误改——`index.ts` 只负责把它接进
`ServeIo`。因此不要把会话数据 I/O 搬出 `index.ts`，也不要把 profile 解析或进程启动搬进来。

## 3. 依赖策略：不把 `@deepseek-ai/*` 写进依赖

**这是本工作区的硬约定**，对齐 `deepseek-harness-hashline` 的 `src/profile-modules.ts`。

DSH 运行时模块（`@deepseek-ai/dsh-*`、`@deepseek-ai/schemastery`）**不写入本包
`dependencies` / `peerDependencies`**，而是运行时从当前 profile 的模块解析上下文加载：

1. 保证与主进程**同一模块实例**——`HarnessError`、schemastery 等类型的 `instanceof` 判定
   依赖同一性；
2. `link:` 与 `file:` 两种安装方式走同一条路径；
3. 避免 peer 声明被宿主 preflight 按 semver 拒绝（0.1.7-rc.1 起精确版本清单会被拒）。

`dependencies` 与 `peerDependencies` 都必须省略。`devDependencies` 只有 `@types/node` 与
`typescript`。

### 3.1 需要的运行时模块与获取方式

| 需求 | 获取方式 |
| --- | --- |
| 挂载 MCP 插件 | **profile 解析** `@deepseek-ai/dsh-mcp-client`（必须真模块，`ctx.plugin()` 需要插件本体） |
| 原子写 + 文件锁 | **profile 解析** `@deepseek-ai/dsh-atomic-write`；失败则降级为"同目录临时文件 + rename" |
| 项目根发现 | **自实现**（向上找 `.git`）；不依赖 `skill-filesystem` 内部函数 |
| 命令注册 | **鸭子类型**（`ctx.get('commands')`） |
| 系统提示注入 | **鸭子类型**（`ctx.get('systemPrompt')`） |
| 遍历 Loader 树 | **鸭子类型**（`ctx.get('loader')`） |

降级原则：运行时模块加载失败时**降级而非启动失败**，并记一条警告。MCP 挂载无法降级——
拿不到 `mcp-client` 时功能整体不可用，此时记错误并**保持静默不挂载**（安全侧：宁可不挂，
不可错挂）。命令仍然注册：查看状态、批准、撤销都不需要 `mcp-client`，缺了它们用户连
"为什么没挂上"都查不到。

### 3.2 Peer 解析契约

DSH 0.1.7-rc 起，宿主的组合批次经模块 hooks 管线并行动态 import 官方插件的 ESM；在同步
求值里 `require(esm)` 会撞 Node 的 `not yet fully loaded`（管线被当前同步栈阻塞，同步重试
永远等不到加载完成）。因此 `profile-modules.ts` 必须：

1. 模块顶层用 `require.resolve` **只解析**（不求值、无竞态）；
2. 读目标包 `package.json` 的 `exports['.']`，取其中的 `import` 条目（退回 `default`，
   再退回 `main`，最后退回 require 条目）；
3. 以文件 URL **异步 import 预载**（模块顶层 `await`）；
4. 预载失败后才走同步 `require` 兜底（脱离 profile 的测试 / CLI 环境），再失败即
   **永久降级**并返回 `null`。

**解析起点不止 profile**（2026-11-28 加入）：DSH 0.2.3-alpha.3 的 profile 用 pnpm
`nodeLinker: hoisted`，只安装用户显式声明的依赖；实测 `@deepseek-ai/dsh-mcp-client` 与
`@deepseek-ai/dsh-atomic-write` 都**不在** profile 的 `node_modules` 里（只有用户装的插件），
只锚 profile 会让 `loadMcpClient()` 恒为 `null`、项目级 MCP 一个都挂不上。因此
`resolutionBases()` 按优先级给出三个起点：profile → `DSH_INSTALL_DIR`（宿主的 `apps/cli`）→
`process.argv[1]`（宿主进程入口）。第一个能解析的起点胜出，解析到的文件 URL 与宿主自己
`import()` 的一致（ESM 缓存同一实例）。

**0.2.1-rc.2 实测的包形状**（`src/tests/profile-export-contract.test.mts` 守护）：

| 包 | 版本 | `exports["."]` | 实际导出 |
| --- | --- | --- | --- |
| `@deepseek-ai/dsh-mcp-client` | 0.2.1-rc.2 | `{"types":"./lib/types/index.d.ts","default":"./lib/index.js"}` | `name` / `inject` / `Config` / `apply` / `createMcpToolDefinition`；**无 `default` 导出** |
| `@deepseek-ai/dsh-atomic-write` | 0.2.1-rc.2 | 同上形状 | `writeFileAtomic` / `withFileLock`；**无 `default` 导出** |

两者都没有 `default`，所以 `export default undefined` 时取到的是**命名空间本身**。
`profile-modules.ts` 里"`mod.default` 优先"的写法对这两个包等价于取命名空间；保留该分支只为
兼容将来可能出现的 default 聚合面。**不要**把这层判断当成已验证的多余逻辑删掉——一旦上游给
某个包加了 `default`，删掉就会拿错对象；对应断言在 `profile-export-contract.test.mts` 里，
变化会以测试失败的形式暴露。

注意 `@deepseek-ai/dsh-llm` 是**相反**的情况（`default` 是 `LlmRuntime` 类，`HarnessError`
在具名导出里），`deepseek-harness-hashline` 踩过这个坑；本插件目前不解析 `dsh-llm`，若将来
需要，别照抄"只取 default"。

**profile 名解析**：`--profile <name>` 优先；无该标志时，Electron 环境（桌面版 Host）固定
为 `desktop`，否则为 `web`。桌面版不能落回 `web` 默认，否则 `createRequire` 会锚到 web
profile，拿不到与桌面运行时同实例的 DSH 模块。

**路径拼接**统一用 `posix.join`（输出跨平台确定，Windows 的 `fs` / `createRequire` 同样
接受正斜杠）；但**向上回溯**必须用平台感知的 `dirname`——`posix.dirname` 对 Windows 盘符
路径会返回 `.`，会让 Windows 上的项目根发现静默止步于 cwd。

### 3.3 `engines.dsh` 准入门禁

`package.json` 声明 `"engines": { "node": …, "dsh": ">=0.4.1-alpha.1 <0.5.0-0" }`。这是 DSH
0.2.1-alpha.3 引入、0.3.0 仍沿用的规则（`packages/boot/app-boot/src/plugin-compatibility.ts`）：

- 清单有 `engines.dsh` 时**它单独决定**结果，`@deepseek-ai/dsh-*` 的 `peerDependencies` 被完全忽略；
- 判定用 `semver.satisfies(version, range, { includePrerelease: true })`，否则 `0.2.1-rc.2` 会被误拒；
- `engines` 不是对象、或 `engines.dsh` 不是字符串 → 该包被**拒绝加载**；
- `engines.dsh` 里写 `workspace:` 协议一律视为不兼容（只有 peer 里允许）。

取值规则（每次适配 DSH 都适用）：

- **下界 = 本次实际适配并验证过的 release tag**（当前 `0.4.1-alpha.1`）。每次适配新的 DSH 版本后
  **必须同一次抬高**：安装、bundle 载入、行准入与插件市场都只读这一个清单字段，
  npm / GitHub / tarball / `link:` / 手写 patch 行没有例外；保留旧下界等于让旧版 DSH 继续安装新版插件。
- **上界写下一个主版本的 `-0` 哨兵**：`<0.5.0` 会放行 `0.5.0-alpha.1`，`<0.5.0-0` 才能排除整条 0.5.0 预发布线。
- 下界是闭区间起点，`0.4.1-alpha.1` 本身判兼容，**不能**当负向样本。

改动清单后用宿主真实的 `evaluatePluginCompatibility` 验证，不要自己复刻 semver 逻辑：

```powershell
# 在插件工作区根执行（Node 22 用 DSH 检出目录的 npx tsx）；正向必须退出 0
$env:DSH_CHECKOUT = '<deepseek-harness 检出根目录>'
node scripts/check-engines-dsh.mjs deepseek-harness-project-mcp

# 负向必须退出 1（证明门禁真的生效）
node scripts/check-engines-dsh.mjs --runtime 0.4.0-alpha.1 deepseek-harness-project-mcp
node scripts/check-engines-dsh.mjs --runtime 0.5.0-alpha.1 deepseek-harness-project-mcp   # 验上界
```

负向版本**不要**用 `0.4.1-alpha.1`：它是范围下界本身，必然通过。

### 3.4 DSH 0.4.0-alpha.1 适配记录（2026-12-24）

- **门禁**：`engines.dsh` 抬到 `>=0.4.0-alpha.1 <0.5.0-0`；正向 `0.4.0-alpha.1` 通过，负向 `0.3.0-rc.1` / `0.5.0-alpha.1` 拒绝。
- **契约核对**：本包不使用 0.4.0 移除/改名的 `agentCarrier`、`parentAgentOptionsForDelegation`、`agent/request-error`、workflow/Ralph 工具、`@deepseek-ai/dsh-agent-tool-presentation`、`Workspace.path` 或 `session/page`；`ctx.on('agent/created' | 'agent/disposed')` 均只传两个参数，不涉及 EventOptions 对象化；实际使用的 `agents.get`、`loader`、`tools`、`skills`、`webServer` 等宿主面仍在。
- **未改代码**：挂载/审批/调试台链路不需要迁移；本次改动是门禁与文档。
- **验证**：`npm run typecheck`、`npm test`（323 例：315 pass / 8 skip / 0 fail）、`npm pack --dry-run` 与 `dsh --profile web --dump-config` 见工作区 `docs/upgrade-dsh-040.md`。
- **未验证**：重启 `dsh web` 后的真实 GUI（按钮、弹层、工具调试 Tab）与 `.mcp.json` 挂载链路；Host 半边要用户重启后才载入新版本。

### 3.5 DSH 0.4.1-alpha.1 适配记录（2026-12-30）

- **门禁**：`engines.dsh` 抬到 `>=0.4.1-alpha.1 <0.5.0-0`（版本升至 `0.1.4`）；正向 `0.4.1-alpha.1` 通过，负向 `0.4.0-alpha.1` / `0.5.0-alpha.1` 拒绝。
- **客户端布局修复**：DSH `0.4.0-alpha.2`（`conversation-scroll-marks`）移除 `data-conversation-composer-overlay` 属性。`client.js` 同步移除该属性并去掉 `.twb` 的 `height:100%`，改用 `isolation:isolate;z-index:1;flex:1 1 0;min-height:0;margin-block:1px calc(-1 * var(--dsh-composer-height,152px));width:100%;box-sizing:border-box;overflow:hidden`，避免工具调试 Tab 止于输入框上方或被宽度拖拽条拦截点击。
- **Cordis API 对齐**：`src/index.ts` 与 `src/types.ts` 改为优先调用 `agent.ctx.use()`（DSH 0.4.1 新增，取代已弃用的 `ctx.plugin()`），保留 `plugin` 回退兼容测试替身。
- **其余契约核对**：`std:timer`、`CordisError -> FiberError`、`ctx.bail` 返回 `false`、`file-creation-mode`、`workspace-files`、`session-search`、`inbox-admitting-projection` 等均无命中。
- **验证**：`npm run typecheck`、`npm test`（含新增浮层布局与 `ctx.use()` 回归）、`npm pack --dry-run` 见工作区 `docs/upgrade-dsh-041.md`。

## 4. 不可破坏的约束

1. **不得**把 `@deepseek-ai/*` 写入 `dependencies` / `peerDependencies`。
2. **相对导入一律写 `.js` 扩展名**（如 `from './discovery.js'`），即使源文件是 `.ts`；
   测试文件同理（`from '../trust.js'`）。
3. `serverName` 必须匹配 `/^[A-Za-z0-9_-]{1,32}$/`；命令名必须匹配
   `/^[a-z][a-z0-9_-]*$/u`。
4. 信任文件权限 `0600`；写失败**不吞**（静默失败会让"已批准"成为假象）。
5. 展开后的环境变量值**永不**进入日志、错误消息、会话记录或任何持久化产物；只记变量名。
6. 所有诊断只由服务器名、变量名与自造的 `reason` 文本拼成，不回显 `.mcp.json` 内容。
7. 会话创建路径上的任何函数**都不抛异常**（抛异常会中断会话创建）。
8. 挂载必须设 `failOnStartupError: false` 且**不 await 连接**。
9. **`agent/created` 的监听器不得把可能长期挂起的 promise 返回给宿主**：Cordis 的 serial
   派发会 `await` 监听器返回值，宿主又在会话创建流程里 await 该派发。任何"等外部服务就绪"
   的工作都必须转到后台任务（见 §10.1）。
10. **控制台 HTTP 面必须是有界的**：客户端轮询要有单飞、单次超时、退避与可见性暂停；
   服务端每个请求不得做无缓存的重 I/O；动作请求不得等到挂载完成（见 §10.2–§10.4）。
11. 挂载与提示段的 disposer 必须**双份登记**：注册落在 `agent.ctx`（作用域正确），
   disposer 同时按 agent 键控地留在插件自己的 `ctx.effect` 里。`agent.ctx` 上的注册有
   两个 owner，插件卸载（禁用、HMR 重载）**不会**回收它们。
12. `lib/` 与 `.tsbuild/` 不得手改。
13. `ctx.get('loader')` 必须传 **Loader 本体**而非 `loader.root`：`entries()` 在 Loader 上，
   传 root 会让全局名单静默变成空集、撞名守卫完全失效。
14. 信任键（`projectRoot` + `fingerprint`）必须与 `isApproved` 的查询键**逐字一致**；
   批准时复用计划携带的值，不自行推导（如用进程 cwd）。
15. 文档与源码中不写本机绝对路径。
16. 提交标题以中文开头。

## 5. `inject` 声明与缺服务的 profile

`src/index.ts` 导出：

```ts
export const inject = ['loader'] as const
```

显式声明而不是在 `apply` 里碰运气：缺少任一服务时 Cordis 让插件保持**未激活**并等待，
而不是让 `apply` 在半个装配状态下抛错。这是缺服务时的正确行为（不激活而非抛错）。

**后果**：`sdk-minimal` profile 的 bundle **不提供 `commands`**（它不叠加 `dsh-base`，
自己的 patch 是完整树，且没有 commands 行）。该 profile 上本插件会保持 PENDING——
连 `/mcp-project` 命令也不出现。`web` / `desktop` / `headless` 等叠加 `dsh-base` 的
profile 都提供这三个服务。

声明之后仍保留服务缺失分支的诊断：服务可能在 `apply` 之后被卸载，而 `commands` 缺失会让
命令面无声消失、`loader` 缺失会让撞名守卫静默退化为空集，这两种退化都必须留下可查日志。

## 6. 构建与测试

```powershell
npm install
npm run build        # tsc -p tsconfig.json && tsc -p tsconfig.tests.json
npm run typecheck    # tsc -p tsconfig.json --noEmit
npm test             # npm run build && node --test ".tsbuild/tests/*.test.mjs"
npm pack --dry-run   # 核对打包内容
```

单独跑一个测试文件：

```powershell
npm run build && node --test ".tsbuild/tests/session.test.mjs"
```

`tsconfig.json`：`target ES2024`、`module ESNext`、`moduleResolution Bundler`、
`rootDir src`、`outDir lib`、`strict`、`verbatimModuleSyntax`、`noEmitOnError`、
`include: ["src/*.ts"]`。

`tsconfig.tests.json` 继承前者，`outDir .tsbuild`、`noCheck: true`、`declaration: false`、
`include: ["src/*.ts", "src/tests/*.mts"]`。`noCheck` 意味着测试文件的模块解析错误只在
**运行期**暴露——构建 exit 0 不代表测试能加载。

### 6.1 打包

`package.json` 的 `files` 字段决定 npm tarball 内容：

```
lib, cordis.patch.yml, README.md, README.en.md, LICENSE, docs, !docs/plans,
src, !src/tests, tsconfig.json, tsconfig.tests.json
```

没有 `files` 时 `npm pack` 会把 `.superpowers/`、`src/tests`、`docs/plans/` 与
`package-lock.json` 全部打包（实测 65 个文件）。加了之后是 **61** 个（`npm pack --dry-run`
实测），且上述内容均不在其中。注意 `tsconfig.json` 与 `tsconfig.tests.json` **在**
`files` 里、也**确实**在 tarball 里——它们是有意发布的，不要把它们列进"不应含"清单。
改动 `files` 后必须重跑 `npm pack --dry-run` 核对。

## 7. 测试策略

### 7.1 分层

| 层 | 覆盖 | 命令 |
| --- | --- | --- |
| 纯函数单测 | `discovery` / `translate` / `values` / `health` / `serve` / `trust` / `global-rows` / `session` / `config-guard` / `session-tag` / `console-view` / `debug-view` / `debug-executor` / `same-origin`（经两座桥的路由用例覆盖） | `npm test` |
| 装配集成 | `plugin-smoke`（假 ctx，验证注册与清理可逆）、`mount`（真实 fs + 假 agent ctx，验证挂载路径与控制台路由围栏）、`mount-guard`（真实 fs + 假 mcp-client，验证非法 config 被拦在 `ctx.plugin()` 之前）、`serve-mount`（真实 fs + 假 agent ctx + **真实 spawn**，验证拉起链路）、`debug-mount`（假 ctx，验证两座桥的装配条件与重试）、`console-async`（真实 fs + 假 ctx，验证视图缓存、后台挂载与 `accepted` 语义）、`console-bridge`（假 req/res，验证路由动作语义与有界性） | `npm test` |
| 模块解析 | `profile-modules`（`--profile` 解析、`DSH_HOME` 落点）、`profile-config-contract`（对**已安装的 profile 模块**断言 `Config['~standard']` 契约）、`profile-export-contract`（对**已安装的 profile 模块**断言 `mcp-client` / `atomic-write` 的导出形状） | `npm test` |
| 类型 | `tsc --noEmit` | `npm run typecheck` |
| 打包 | tarball 内容 | `npm pack --dry-run` |

### 7.2 测试文件与用例数（当前 323）

| 文件 | 用例 | 覆盖 |
| --- | --- | --- |
| `profile-modules.test.mts` | 5 | `--profile` 标志、Electron 默认 `desktop`、非 Electron 默认 `web`、伪值忽略、`DSH_HOME/profiles/<name>` 落点 |
| `profile-export-contract.test.mts` | 2 | 对**已安装的 profile 模块**断言 0.2.1-rc.2 实测的导出形状：`mcp-client` 的 `name`/`inject`（含 `tools`）/`Config`/`apply` 与"无 `default` 导出"；`atomic-write` 的 `writeFileAtomic`/`withFileLock` 与"无 `default` 导出"。锚点按 `DSH_CHECKOUT` → 当前 profile 顺序解析，都不可用时跳过（纯 CI 预期） |
| `config-guard.test.mts` | 20 | 合法放行且**返回原 config（不是 schema 规范化后的 `value`）**、`value` 缺失时同样返回原配置、非法 `serverName` / 缺失 `command` 的诊断只含字段路径、无 `path` 时的通用摘要、`env` 键名可入诊断、不可信 path 段整条作废（含 `=`、超长、换行、非原始值、symbol）、数组下标合法、段数上限截断、**根级 union 无 `path` 时下钻 union 成员取字段**、成员抛错/返回 thenable 不影响主判定、非 union 不下钻、空 `issues` 视为失败、异步校验拦下、校验抛错只记类型名、非对象结果拦下、schema 缺失放行、`validate` 以 `~standard` 对象为接收者调用、`errorName` 只回类型名 |
| `mount-guard.test.mts` | 4 | **schema 不通过时非法 config 被拦在 `ctx.plugin()` 之前且日志不含敏感值**、**多条非法配置全部拦下**、**被拦下的项不进挂载记账**、**命令层 trust 路径共用同一守卫** |
| `profile-config-contract.test.mts` | 6 | 对**已安装的 profile 模块**断言：`Config` 是带 `~standard` 的 schemastery union、`validate` 同步、合法返回补齐默认值的 `value`、**非法时 `issue.message` 回显整个 config（泄密源）**、`validateMountConfig` 在真实 schema 上放行合法/拦下非法且不泄漏 |
| `discovery.test.mts` | 19 | 向上找最近的 `.git`、无 `.git` 回退 cwd、`absent` / 非法 JSON / 顶层非对象 / `mcpServers` 非对象、缺 `mcpServers` 按空、原文透传用于指纹、**尺寸超限归一为 `invalid`（带尺寸与上限）而不是 `absent`**、**非哨兵异常仍返回 `absent`**；**兼容分支七态**：缺包裹时按顶层键解析并置 `implicitServers`、条目内容原样保留、元数据键（`$schema`）与非服务器对象（没有 `command`/`url`/`type`）不得混入、一个都不像时退回 `ok` + 空表且**不**置位、`mcpServers` 为空对象时不落兼容分支（回归） |
| `translate.test.mts` | 29 | `normalizeServerName` 六态、`expandVariables` 六态（含原型链）、`translateServer` 的 stdio / http / 别名 / sse / ws / 无 type 有 url / 非对象 / 缺 command / 变量缺失 / env 展开 / 规范名、**`env` 与 `headers` 的 `__proto__` 键保留三态（含展开后落在该键上）**、**`command` / `url` 展开为空串时跳过** |
| `trust.test.mts` | 32 | 指纹稳定性与敏感性（空白、键序、新增条目、`__proto__`、超深嵌套）、读写往返、失败关闭四态、`isApproved` 四态、`approve` / `revoke` 不改入参 |
| `global-rows.test.mts` | 9 | 收集 `mcp-client` 行、忽略非 mcp-client / 缺 `serverName` / 非字符串、`loader` 缺失或形状不符或 `entries()` 抛错时降级空集、嵌套子树 |
| `session.test.mts` | 20 | 无 cwd、子代理判据（`origin` 单条）、**分叉会话（有 `parentSession`、无 `origin`）应当挂载 / 未批准时进入 untrusted**、**两者同时存在时仍跳过**、无文件静默跳过、未信任、已信任、指纹失配、撞名跳过、损坏文件、结构错误、全候选被跳过时不要求批准、规范化去重、未知传输、变量缺失诊断、**缺 `mcpServers` 包裹 + 已批准 → 照常挂载并留下"缺少包裹"的诊断（含可直接照抄的写法、不回显条目内容）**、**缺包裹 + 未批准 → 进入 `untrusted` 且待批准项含该服务器** |
| `plugin-smoke.test.mts` | 2 | `apply` 注册与注销、`agent/created` 监听可逆 |
| `console-view.test.mts` | 6 | `composeConsoleView` 的 `skip` → `null`、`invalid` 只有 `fileNote`、`untrusted` 逐条 `unauthorized`、`mount` 的 `failed` > `mounted` > `starting` > `not-mounted` 优先级、部分批准时未批准条目单独成行、`actionCount` 口径（未授权 + 失败 + 未挂载） |
| `mount.test.mts` | 32 | **控制台路由准入：同源浏览器形态放行、非回环 peer / 非本机 `Host` / 跨站 `sec-fetch-site` / 异源 `Origin` 一律 403**、**两座桥都不注册 `tapIndex`（桌面版修复的回归守护：桌面文档由 Electron shell 直读打包 dist，`tapIndex` 永不执行）**、未批准不挂载（安全断言）、挂载带 `failOnStartupError: false`、loader 传本体、重复 trust 幂等、插件卸载回收、agent 销毁清理、loader 缺失诊断、`inject` 声明、**批准后提示段被撤下**、**撤销后提示段刷新为待批准**、**文件消失后提示段撤下**、**会话 B 不谎报已挂载**、**trust 回报实际挂载结果**、**挂载失败日志只记错误类型、不回显展开后的 env 值**、**fiber 启动失败后该名不再出现在"已挂载"里（并留下"已从挂载记账移除"诊断）**、**迟到的 fiber 拒绝不摘掉同名新条目（按身份摘除）**、**过大的 `.mcp.json` 报"过大"而非"没有 `.mcp.json"`，且不进入挂载路径**、**端到端：`env` 的 `__proto__` 键穿过守卫到达 `ctx.plugin()`**、**端到端：`headers` 的 `__proto__` 键穿过守卫到达 `ctx.plugin()`**、**同一 sessionId 的第二个 agent 对象不重复挂载**、**第二个对象发起的 untrust 能卸载第一个对象挂的 fiber**、**第二个对象销毁时回收第一个对象的 fiber**、**第二个对象不重复注入提示段**、**不同 sessionId 各自挂载**、**`agent.id` 缺失或非字符串时不挂载且有诊断（六种非法值）**、**id 不可用时"已挂载"如实为空**、**stdio 命令行带 `--project-mcp-session <sessionId>` 且追加在原有 args 之后**、**两个会话的标记不同**、**http 不追加标记**、**标记只含 SessionId，不带展开后的 env 值** |
| `session-tag.test.mts` | 10 | 标记追加在原有 args 之后、参数名带 `project-mcp` 前缀、不修改入参（含冻结对象）、连续标记两次结果相同（不累积）、`args` 缺失时标记成为唯一参数、`args` 非数组时按缺失处理、`args` 里的非字符串项被剔除、`streamable-http` 原样返回且不凭空多出 `args`、标记只含 SessionId 不带 env 值、保留 config 的其他字段 |
| `serve.test.mts` | 55 | **`planServeStart`**：默认值补齐、`command` / `args` / `env` / `health` 的变量展开、缺 `command`、非字符串 `command`、展开成空串、畸形 `args` / `env`、非对象 `serve`、`health` scheme 白名单（`file:` / `data:` / `ftp:` / 无 `//` 全拒）、`url` 推导失败、非字符串 `health`、`readyTimeoutMs` 非法退回默认（九种非法值）与超上限收敛；**`deriveHealthUrl`**：用 origin 而非替换路径、非 http(s) 与非法 URL 返回 `undefined`；**`isHttpUrl`**：只放行 http(s) 且不被 `http:x` 骗过；**`checkHealth`**：2xx、非 2xx（带状态码）、`ok` 缺失时按状态码、网络错误归一 `network`（不回显消息）、abort 归一 `timeout`、非法 scheme 不发起请求；**`waitReady`**：首次成功不 sleep、轮询到就绪、超时、每轮重读时钟、非法 scheme 不轮询；**`splitServe`**：剥离且不改入参、stdio 原样返回、无 `serve` 返回 `undefined`；**`ensureServeReady`**：健康成功不 spawn、失败 + 有 `serve` spawn 一次且参数一致、失败 + 无 `serve` 不 spawn 记 warn、超时记 warn 不抛、spawn 抛错记 warn、**并发同 url 只 spawn 一次**、不同 url 各启动一次、完成后条目删除、stdio 零额外动作、**展开后的 env 值不入日志**、非法 scheme 不 spawn、推导不出 health 时完全不探测 |
| `serve-mount.test.mts` | 11 | **真实 spawn 拉起服务且 `serve.env` 真的到了子进程**（子进程写标记文件）、**真实 HTTP 健康端点成功时不 spawn**、失败 + 无 `serve` 记 warn 仍挂载、**并发挂载同一 url 只 spawn 一次**（子进程向同一文件追加，数行数）、**`serve` 元数据被剥离绝不交给 `ctx.plugin()`**、**展开后的 `serve.env` 值不出现在任何日志**、**回归：stdio 条目零额外动作**、**回归：stdio 仍追加会话标记**、`serve` 畸形（缺 `command` / `health` scheme 非法）跳过 `serve` 仍挂载、`readyTimeoutMs` 非法退回默认并留诊断 |
| `debug-view.test.mts` | 9 | `parseMcpToolName` 的合法与六种畸形形态（含大小写敏感）、`groupTools` 的组顺序（MCP 服务器名字典序 → 内置 → 其他）与组内排序、**同一工具面正反输入得到逐字相同的分组**（不允许顺序抖动）、`groupIdOf` 与 `groupTools` 一致、`filterTools` 的名/描述/大小写/空关键词（返回同一引用）、`formFields` 的七种 schema 投影与四种畸形 schema、`buildArguments` 的类型转换/空串省略/必填报错/非法值不写入参数 |
| `debug-executor.test.mts` | 12 | `projectValueBlocks` 的文本/图片/mimeType 回退/未支持块/元素级畸形/超大图片截断、`contentText` 只拼文本、成功调用**优先 `.value` 原始块**（模型面 `content` 不同）、`.value` 无块时回退模型面文本、失败调用的三种错误消息来源、自动 `callId` 跳过在途序号、**同一 `callId` 在途时被拒绝且不影响在途那条**、`cancel` 中止在途调用与未知 id 返回 false、**`execute` 抛错后仍从取消表摘除**、**scope 透传（有 scope 传 `agent`、无 scope 不塞该字段）** |
| `debug-bridge.test.mts` | 21 | 路由前缀、**同源围栏放行浏览器同源请求（不带 nonce 也放行——真机修复的回归守护）** 含 `sec-fetch-site=none`/带同源 `Origin`/无 Origin/`localhost`/IPv6 回环五种合法形态、**非回环 peer / 非本机 Host / 缺 Host / 跨站 / 异源 Origin / 畸形 Origin 一律 403 且不执行工具**、拒绝理由区分 `loopback-only` 与 `same-origin-only`、`GET /api/tools` 的投影与分组形状、**`GET /api/tools` 带 `session` 时把 agent 当 scope 传给 `getAll`（会话级 `mcp__*` 出现；无 session / 解析不到时不造 scope）**、**`POST /api/call` 的 body 带 `session` 时把 agent 传给 `execute`（与列出同视角）**、`GET /api/prompt-sections` 的四态（正常/服务缺席/抛错/畸形）、`POST /api/call` 的成功与三种 400、`callId` 冲突 409、**执行器抛错降级为 500 + 错误类型名且响应体不含底层 message**、`POST /api/cancel` 的三态、未知路径与方法 404、disposer 注销、`projectTools` / `projectGroups` 纯投影；**技能**：`GET /api/skills` 的正常/服务缺席/抛错/畸形四态、**摘要不下发本机 `path`**、`GET /api/skill` 的正文/未知 404/缺 name 400/服务缺席也不崩、`projectSkills` 的默认 invocation 与丢 path、**带 `session` 时把 agent 当 `scope` 传给 `skills.list`/`skills.get`**、解析不到 agent 时退回全局视角（不凭空造 scope） |
| `debug-mount.test.mts` | 3 | `apply` 在 tools + webServer 都在场时挂上两座桥、**两座桥都不注册 `tapIndex` 页面注入**（桌面版回归守护：桌面文档由 Electron shell 直读打包 dist，注入永不执行，一旦有人加回来立刻变红）、卸载后路由全部撤销且无注入残留、**tools 缺席时不挂调试台但 MCP 控制台照挂**、**webServer 晚到时由重试补挂且只挂一次** |
| `console-bridge.test.mts` | 8 | **路由层不缓存视图**（分层守护：缓存必须在装配层，`viewFor` 每次都被调用）、动作结果原样透传（`{ok:true,accepted:true}` 走 200，失败仍 200 + `reason`）、**同一 (动作, 会话, 服务器) 的去重**（动作只执行一次、后到者立刻回 `accepted`、两个请求各写自己的 `res`）、去重键不误伤（不同 server / session / start 与 revoke 各自执行）、**动作超过上限按 `timeout` 结算且迟到结算不二次写响应**、拒绝归一为错误类型名且不透出错误消息、**客户端已断开（`destroyed` / `writableEnded`）时不写不抛**、disposer 注销路由 |
| `console-async.test.mts` | 8 | **`agent/created` 对 mount 计划返回 `undefined`**（挂载留在后台，回归"会话创建被 serve 等待阻塞"）、**HTTP 条目健康检查挂住时 `agent/created` 仍立即返回**（用可控 `fetch` 证明）、**`POST start` 在批准写入后立刻回 `accepted`**（响应写出时健康检查仍未结算，且批准记录已落盘）、**同一 (会话, 服务器) 并发 start 只执行一次挂载**、**TTL 内两次 `GET status` 只合成一次视图**（以 `loader.entries()` 调用次数为观测面）、`start` 批准写入失效缓存（挂载仍挂起时状态已是 `starting`）、`revoke` 写入失效缓存（立即回 `unauthorized`）、**会话不可寻址时不缓存 `null`** |

### 7.3 Review Focus 的守护位置

规格未逐一钉死的输入/失败模式，各自有测试守护：

| 风险 | 守护用例 |
| --- | --- |
| `.mcp.json` 合法 JSON 但结构错误（顶层数组、`mcpServers` 是字符串、条目 `null`） | `discovery.test.mts` 的三条 invalid 用例 + `session.test.mts`「结构错误的 .mcp.json 不抛异常」 |
| `${VAR}` 引用未定义变量，且不泄漏值 | `translate.test.mts`「变量缺失时跳过且只报变量名」+ `session.test.mts`「诊断不含变量值」 |
| 同名服务器同时存在于全局行与 `.mcp.json` | `session.test.mts`「与全局行撞名的服务器被跳过」+ `mount.test.mts`「loader 传的是 Loader 本体」 |
| 信任文件损坏或未知版本 | `trust.test.mts` 四条失败关闭用例 |
| 批准后文件被修改（含 `git pull` 拉入新条目） | `trust.test.mts`「对新增条目敏感」+ `session.test.mts`「指纹不匹配时回到未信任」 |
| 上游给 `Config` 加了必填字段 → 插件产出的配置不再满足 schema | `profile-config-contract.test.mts`（对真实 schema 断言）+ `mount-guard.test.mts`（非法 config 被拦在 `ctx.plugin()` 之前，日志不含展开后的 env 值） |
| `serve` 元数据被误交给 `ctx.plugin()`（它不是 `mcp-client` 的字段） | `serve-mount.test.mts`「`serve` 元数据被剥离」+ `serve.test.mts` 的三条 `splitServe` 用例 |
| 拉起服务时把展开后的 `serve.env` 值写进日志 | `serve.test.mts`「展开后的 env 值不出现在任何日志」+ `serve-mount.test.mts` 的同名端到端用例 |
| 两个会话同时挂载同一 `url` → 拉起两个服务（第二个因端口占用失败） | `serve.test.mts`「并发同 url 只 spawn 一次」+ `serve-mount.test.mts`「并发挂载同一 url 只 spawn 一次」（数子进程写出的行数） |
| `serve.command` 写错 → `spawn` 的 `'error'` 事件带崩宿主 | 由 `spawnDetached` 的 `child.on('error', () => {})` 承担；无自动化守护（需要真实宿主进程），见 §9 |
| `agent/created` 把可能长期挂起的 promise 交回宿主（会话创建被 `serve` 等待阻塞） | `console-async.test.mts` 的「监听器返回 `undefined`」与「健康检查挂住时仍立即返回」两条（可控 `fetch` 证明"没在等它"） |
| 控制台动作把浏览器连接占住（等挂载完成 / 不去重 / 无上限） | `console-bridge.test.mts` 的 `accepted` 透传、并发去重、超时结算三条 + `console-async.test.mts` 的「`start` 立即回 `accepted`」 |
| 视图缓存的失效点被绕过（点完"启动"在 TTL 内仍显示未授权） | `console-async.test.mts` 的 start / revoke 失效两条 + `console-bridge.test.mts` 的「路由层不缓存视图」（分层守护） |

### 7.3.1 为什么自校验必须在 `mountInto` 里

`ctx.plugin()` 内部先跑 `resolveConfig`（`vendor/cordis/src/fiber.ts:641-644`），失败即抛
`ValidationError`，而 **Cordis 自己在 `_reload` 的 catch 里把该异常整条记进日志**
（同文件 `:659-663`）。schemastery 的 union 错误消息是
`` `expected ${toString()} but got ${JSON.stringify(data)}` ``
（`vendor/schemastery/src/index.ts:834`），会把**整个 config**——含展开后的 `env` /
`headers` 凭据——写进日志。因此：

- 只在插件**自己**的日志点改记 `errorName()` 是不够的，堵不住 Cordis 那一处；
- 唯一根治办法是让非法 config **永远到不了** `ctx.plugin()`：`config-guard.ts` 在挂载前
  用同一份 schema 先校验，不通过就跳过并记一条只含服务器名与字段路径的诊断；
- 守卫放在 `mountInto`（而不是事件回调）里，因为挂载有**两个入口**
  （`agent/created` 与 `/mcp-project trust`），放错位置只堵住一半。

### 7.4 测试夹具手法

- **注入 I/O**：`discovery` / `translate` / `trust` / `session` 的读写与 `exists` 全部由参数
  注入，单测不碰真实文件系统。`health.ts` 把 `fetch` / `sleep` / `now` / `timeoutSignal` 全部
  注入（真实实现见 `index.ts` 的 `serveIo`），因此超时、非法 scheme、轮询这些分支都能确定性
  复现且**不花真实时间**——否则"等满 120 秒"这类用例要么慢到不可接受，要么根本无法构造。
- **假 ctx**：`plugin-smoke.test.mts` / `debug-mount.test.mts` / `debug-bridge.test.mts` 用记录式的假宿主服务，断言
  注册、注销与输出文本。
- **真实 fs + 假 agent ctx**：`mount.test.mts` 用 `mkdtempSync` 建临时项目与临时
  `DSH_HOME`，只把宿主服务与 agent ctx 换成可观测的假实现；`DSH_HOME` 必须在 **import
  被测模块之前**设置——`profile-modules.ts` 在模块顶层就解析并缓存 DSH 运行时模块。
- **真实 spawn + 标记文件**：`serve-mount.test.mts` 用 `process.execPath`（当前 Node）跑一段
  内联 `-e` 脚本，把 `serve.env` 里的探针值写进标记文件后立即退出。这样既能断言"进程真的被
  拉起来了"与"`env` 真的到了子进程"，又不留下常驻进程、不依赖任何外部命令。并发去重的用例
  让子进程往**同一个文件**追加一行，**行的数量就是 spawn 的次数**。
- **`fire` 必须 await，但监听器必须同步返回**：`agent/created` 的监听器**不返回**挂载 promise
  （挂载已转后台，见 §10.1），而 Cordis 的 `serial` 派发会 `await` 监听器返回值——所以夹具的
  `fire` 照旧 `await cb(...)`，它同时是这条红线的回归位：监听器一旦把挂载 promise 交回去，
  `fire` 就会等满整个 `readyTimeoutMs`，用例挂到超时变红。断言"已挂载"时必须**主动等后台
  任务落定**（可控 promise 或轮询夹具），不能假定 `fire` 返回时挂载已完成。
- **变异测试**：新增守护后用变异验证鉴别力（改回缺陷实现，确认恰好红掉对应用例）。
  `noEmitOnError` 会让编译失败的变异静默跑旧产物，变异后必须确认构建真的产出了新文件。

## 8 验证分层与未验证项

**已由测试与命令覆盖**：上表 323 个用例、`npm run typecheck`、`npm pack --dry-run` 的
tarball 内容。

**未在真实 DSH 运行时验证**（需要真实 profile 与会话，无法在纯单元测试中覆盖）：

- `agent/created` 在 `clear` / `compact` source 下的幂等性；
- 非阻塞挂载下 `ctx.plugin()` 返回的 fiber 在 agent dispose 时是否被正确清理；
- 从 `agent.ctx` 遍历 Loader 树能否拿到完整条目集（scope 继承是否覆盖 root）；
- 首条消息是否真的赶不上工具注册（后台挂载后，HTTP 条目还可能再晚一轮）；
- 控制台按钮/弹层与「工具调试」Tab 在真实 GUI 会话中的实际渲染与交互；
- `src/index.ts` 的挂载拒绝处理器对**真实 Cordis fiber** 是否会在
  `failOnStartupError: false` 下以**拒绝**结算：夹具给的是 thenable 桩，`mount.test.mts`
  自造的 fiber 由测试决定何时拒绝；真实 fiber 走 `fiber.await()`
  （`vendor/cordis/src/registry.ts:332-334` 的 `wrapped.then = (onFulfilled, onRejected) => fiber.await().then(...)`），
  而 `failOnStartupError: false` 时 mcp-client 自己**不抛**（`packages/mcp/mcp-client/src/index.ts`
  的 `if (outcome.error !== undefined && config.failOnStartupError)`）——因此"启动失败但
  fiber 并不拒绝"时记账不会被摘除，与 `mount.test.mts` 那条守护的假设不同。属未验证。
- **DSH 退出后被 `serve` 拉起的服务是否存活**：脱离手段按平台与命令不同（POSIX 用
  `detached`；Windows 上对 PowerShell 不用，见 `spawnOptionsFor`）。已用独立脚本实测的是
  "父进程退出、控制台拆除之后服务是否还在"：`detached` 路径存活；Windows + PowerShell 路径
  下，由 `Start-Process -WindowStyle Hidden` 创建的服务也存活（直接前台跑的会随控制台消失）。
  但"DSH 进程整体退出"这条只能等真实会话验证——`serve-mount` 的用例里父进程就是测试进程，
  且子进程写完标记即退出，不构成证据。
- **Windows + PowerShell 路径下的 Ctrl+C 时间窗**：控制台拆除会带走挂在其上的进程已实测，
  但 Ctrl+C 这一具体触发方式与其时间窗未单独测量。
- **真实 MudMCP 的首次建索引耗时**：默认 120 秒的依据是实测"可能超过 90 秒"，但那是在
  本机、本仓库条件下的观测；不同项目/机器上的合适上限可能需要调整（可配）。
- **已证实（2026-10-29 现场）**：`agent/created` 的 serial 派发**确实**会 await 监听器返回值
  （契约 `runtime-types.ts:257` 的 "AgentLoop holds queued input until all listeners finish"、
  派发点 `packages/core/agent/src/index.ts:550` 的 `await this.ctx.serial(...)`）。把挂载
  promise 返回给宿主，等于把**会话创建**按在 `serve` 的就绪等待上（最长 `readyTimeoutMs`），
  多开子代理时表现为整段对话卡住。该等待已移出创建路径（§10.1），因此本项不再是"未验证"。
- **后台挂载的落定时机**：装配层的单测用可控 promise 证明"创建返回时挂载未完成"，但
  "真实会话里从创建返回到工具出现之间隔多久"没有测量（与 `serve` 启动速度强相关）。
- **工具调试 Tab 在真实 GUI 会话中的渲染**：`debug-view` / `debug-executor` / `debug-bridge`
  三层都有单测（含装配条件与重试），但"Tab 真的出现在会话视图行里、三栏布局在窄屏下折叠
  正确、图片块真的渲染出来"只能由真实浏览器确认。本环境无浏览器控制，只做了语法与路由级
  验证（`node --check client.js` + 路由单测）。
- **调试台从宿主全局视角执行工具（不带 agent scope）的实际后果**：这是刻意取舍（见
  `behavior.md` §7A.4），但"agent 作用域内的 deny 补丁确实不作用于调试台"未在真实会话中
  实测——单测里的 `tools` 是假实现，不带 scope 语义。

Host 半边换血：**官方插件页删除 → 安装**即可让新构建进入长跑进程（2026-10-18 以带标记的
apply 日志实测，免重启）；`set_plugin` 停用→启用只修结构、复用旧模块命名空间，**不**载入
新构建。Client 半边由宿主自动热更新，但**首次供应**需要一次 DSH 重启（`clientModules` 对
"非 client 包"有进程级负缓存）。

### 8.1 文档与已提交代码的一致性

本文件与 [`behavior.md`](behavior.md) 描述的是 **HEAD 中实际存在的代码**，不是计划或评审
记录里声称的行为。

历史上这里记录过两处"评审记录声称已修复、代码里并不存在"的失配。**它们现在的状态是
"承载机制已整体删除"，不是"修好了"**：

- 提示段（`renderNotice` / `CommandDeps.refreshNotice`）随命令面一起删除：现在的"需要动作"
  信号只由输入区按钮与弹层承载（见 [`behavior.md`](behavior.md) 控制台一节）。
- "已挂载"当年改为读真实挂载记账；命令面删除后该列由控制台视图承担，但口径不变：
  `ProjectInspection.mounted` 仍由 `index.ts` 的 `AgentRegistrations.servers` 提供，
  **不得**退回读计划。

核对方法：

```powershell
# 提示段机制已删除：应无命中
Select-String -Path src\*.ts -Pattern 'renderNotice|refreshNotice'
# "已挂载"不得退回读计划：命中只应出现在挂载决策处，不得用于渲染
Select-String -Path src\*.ts -Pattern 'plan\.configs'
```

守护用例见 §7.2 的 `mount.test.mts` 行（「会话 B 不谎报已挂载」）。

### 8.2 诊断：分辨一个 MCP 子进程属于哪个会话

每个 stdio 服务器在命令行末尾带 `--project-mcp-session <SessionId>`（见
[`behavior.md` §10](behavior.md#10-挂载语义) 与 `session-tag.ts`）。同一份 `.mcp.json` 在
多个会话下的 `command` / `args` / `cwd` **逐字相同**，因此这段标记是唯一可区分归属的字段。

```powershell
# 按标记筛选出本插件启动的全部子进程，并列出各自的会话 id
Get-CimInstance Win32_Process -Filter "Name = 'node.exe' OR Name = 'dotnet.exe'" |
  Where-Object { $_.CommandLine -match '--project-mcp-session' } |
  Select-Object ProcessId, ParentProcessId, CommandLine

# 只看标记本身（会话 id 列表）
Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -match '--project-mcp-session\s+(\S+)' } |
  ForEach-Object { [regex]::Match($_.CommandLine, '--project-mcp-session\s+(\S+)').Groups[1].Value }
```

判定规则：

| 观察 | 含义 |
| --- | --- |
| 同一 `SessionId` 出现**两个**进程，且 `ParentProcessId` 相同、启动时间相近 | 重复挂载（会话被 `agent/created` 报告两次却记了两笔账）——记账键必须按 `agent.id` |
| 进程数 == 不同 `SessionId` 数 | 正常：每会话一份连接与子进程 |
| 有进程但**没有** `--project-mcp-session` | 该进程不是本插件启动的（全局 MCP 行、用户自己起的服务器），或进程起于标记功能之前 |
| 进程的 `cwd` 与会话工作区不符 | 与本插件无关；本插件把 `cwd` 设为会话工作区（`translate.ts` 的 `options.cwd`） |

进程命令行对本机所有用户可见，因此标记**只含 SessionId**：不得把 `.mcp.json` 的内容或
展开后的环境变量值（红线 3）放进任何命令行参数。`mount.test.mts` 的"标记只含 SessionId"
用例守护这一条。

Host 半边没有热通道：标记要进入长跑进程，需要使用者重启一次 DSH。**在重启之前**看到的
命令行没有标记是正常的，不代表功能没实现。

### 8.3 诊断：`serve` 为什么没把服务拉起来

`serve` 的每一步失败都只记日志（会话创建路径不抛异常），因此**排查入口是 DSH 日志**，
不是 `/mcp-project`——后者只回答"现在什么是活的"，而"服务没被拉起"时条目仍会挂载（工具
暂时不可用），列表上看不出异常。

| 日志文本（含） | 含义 | 下一步 |
| --- | --- | --- |
| `serve 配置已被忽略` + 字段名 | `serve` 字段畸形（缺 `command`、`args` / `env` 形状不对、`health` scheme 非法、`url` 推导不出 `health`） | 按日志里的字段名修 `.mcp.json`；改完**必须重新批准**（指纹变了） |
| `serve 配置已被修正` + `readyTimeoutMs` | `readyTimeoutMs` 不是有限正数，或超过 30 分钟上限，已退回默认 120000 / 收敛 | 想用别的值就写一个合法数字；否则无需处理 |
| `…且该条目没有 serve 配置，无法自动拉起服务` | 健康检查失败，且该条目没写 `serve` | 要么手动启服务，要么补上 `serve` |
| `拉起…的服务失败（错误类型：…）` | `spawn` 抛错（命令不存在、权限不足等） | 核对 `command` 是不是绝对路径、能不能在 PATH 上找到；`Error` 的 `code` 不在日志里（红线 3），必要时手动跑一次同样的命令 |
| `已拉起…的服务，但等待就绪超过 N 毫秒仍未就绪；仍交给 mcp-client 自行重试` | 服务启动了但健康端点没在 `readyTimeoutMs` 内变成 2xx | 确认 `health` 路径对；服务若是首次建索引，调大 `readyTimeoutMs` |
| `确保…的服务就绪时出错（错误类型：…）` | `ensureServeReady` 内部意外抛错（契约漂移的兜底） | 属缺陷，记录错误类型与复现步骤 |
| `后台挂载项目级 MCP 服务器失败（错误类型：…）` | 后台挂载任务意外抛出（`startMountInBackground` 的 catch） | 属缺陷，记录错误类型与复现步骤 |

**注意日志里不会有**：`serve.env` 展开后的值、`.mcp.json` 的内容、健康端点的响应体。
因此"服务到底收到了什么环境变量"只能靠**服务自己**的输出（把日志写进文件）确认，本插件
不代传。

诊断命令：

```powershell
# 本插件拉起的服务（`serve` 启动的进程命令行里是 command + args，没有会话标记）
# 判定依据是"父进程已退出"——脱离进程的父进程会变成已退出的那个 PID
Get-CimInstance Win32_Process |
  Where-Object { $_.Name -eq 'dotnet.exe' -and $_.CommandLine -match 'MudBlazor\.Mcp' } |
  Select-Object ProcessId, ParentProcessId, CreationDate, CommandLine

# 健康端点是否就绪（把端口换成 .mcp.json 里的那个）
try { (Invoke-WebRequest -Uri 'http://127.0.0.1:19701/health/ready' -TimeoutSec 2).StatusCode } catch { $_.Exception.Message }
```

**"等了很久"怎么判断**：默认 `readyTimeoutMs` 是 120 秒，服务没起得来时这条目的工具最多
晚 2 分钟出现——这对**后台挂载**是预期行为，会话本身早已创建（§10.1）。要区分"在等"与
"卡死"，看服务进程是否真的在跑（上面第一条命令）以及它的日志：进程在跑且 CPU 在动 =
在建索引，等就是了；进程不在 = `spawn` 失败或服务立刻退出了，看服务自己的输出。

## 9. 已知局限（实现层面）

| 局限 | 位置 | 说明 |
| --- | --- | --- |
| `disabled: true` 的全局行仍被计入名单 | `global-rows.ts` | 见 [`behavior.md` 第 8.3 节](behavior.md#83-已知局限-被禁用的全局行仍占名) |
| 模块名精确匹配 | `global-rows.ts` | 行名写成子路径或相对路径时漏检 |
| `readProjectMcpFile` 把任何读错误当作 `absent` | `discovery.ts` | 无法区分 `ENOENT` 与 `EACCES`；方向是 fail-safe |
| 每会话独立连接 | `index.ts` | N 个会话 = N 份连接与子进程 |
| 挂载只发生在会话创建时或本会话批准时 | `index.ts` | 别的会话批准后，本会话的计划已是"已批准"但不会自动挂载；控制台把它列在 `本会话未挂载` 下，点 [启动] 即挂上。这是**如实呈现**，不是口径错误 |
| 首条消息可能赶不上工具 | `index.ts` | 非阻塞挂载的固有代价。后台挂载后 HTTP 条目还可能再晚一轮（`启动中` → `已挂载`） |
| 控制台视图最多滞后一个 TTL | `index.ts` | 缓存在批准、撤销、挂载落定、会话销毁时主动失效，但"文件在外部被改"这类变化只能等 TTL 过期后的那次重算 |
| `findProjectRoot` 不规范化路径 | `discovery.ts` | 同一目录的反斜杠与正斜杠写法在信任存储里是两个键 |
| 信任写入在锁外读、锁内写 | `index.ts` | 并发批准不同项目理论上会丢更新 |
| `serve` 不检查端口归属、不重试 | `serve.ts` | 端口被别的进程占用时只记日志，由 `mcp-client` 自己连；不猜测、不抢占 |
| `serve` 拉起的进程无法回收 | `serve.ts` | 生命周期归服务自己（设计决策）；插件卸载、DSH 退出都不会 kill 它。服务写错时会留下一个常驻进程，只能手动结束 |
| `spawnDetached` 的 `'error'` 事件被吞掉 | `serve.ts` | 异步事件，而该函数是同步的、没有 logger；写错的 `command` 只在后续"等待就绪超时"里间接可见 |
| 健康检查只认 2xx | `health.ts` | 3xx（含重定向）算未就绪；`redirect: 'error'` 刻意不跟随——跟随会打到没打算探测的地址 |
| 顶层兼容的提示日志要等第一台批准后才出现 | `session.ts` + `index.ts` | "缺少 `mcpServers` 包裹"写在计划的 `diagnostics` 里，而装配层只对 `mount` 计划写日志；未批准时计划是 `untrusted`（不携带 `diagnostics`），此时弹层里的 `未授权` 行是更早的线索 |

## 10. 实现约束：会话创建路径、后台挂载与控制台轮询

> 这一节钉死 2026-10-29 那次修复的三条实现约束。改动 `index.ts` 的 `agent/created`、
> `console-bridge.ts` 的等待上限、或 `client.js` 的取数节奏之前先读这里。

### 10.1 为什么不在 `agent/created` 里 await

`agent/created` 是 **serial 派发且被 await**：Cordis 的 `serial` 会 `await cb(...)`，宿主又在
会话创建流程里 `await this.ctx.serial(...)`（派发点与契约见 §8 的"已证实"条目）。因此
**监听器的返回值就是会话创建的等待时间**。

旧实现把 `mountInto(...)` 的 promise 当成监听器返回值：
`return mountInto(...)`。而 `mountInto` 对 HTTP 条目会 `await ensureServeReady(...)`，那一步
在服务未就绪时最多等满 `readyTimeoutMs`（默认 120 秒）。于是：

- **会话创建、恢复、清空/压缩、子代理派生全部排在这个等待后面**；
- 一个项目里只要有一条"服务没起好"的 HTTP 条目，多开子代理时整段对话就卡住；
- 同一时间按钮的 `status` 轮询也被拖慢，挂起请求把页面同源连接占满（见 §10.3），
  于是"子代理会话内容也加载不出来"。

现在 `agent/created` 的监听器**同步返回 `undefined`**（`try/catch` 里也一样），挂载交给
`startMountInBackground`：

| 关注点 | 旧 | 新 |
| --- | --- | --- |
| 监听器返回值 | `mountInto` 的 promise | `undefined`（同步） |
| 谁等 `serve` 就绪 | 宿主（= 会话创建） | 后台任务 |
| 代价落在 | 会话创建最多卡 `readyTimeoutMs` | 该条目的工具晚一点出现（`启动中`） |
| 去重 | 同名已在记账里则跳过 | 额外按 `(会话, 服务器)` 的 `startInFlight` 去重 |
| 失败 | 监听器 catch | 后台任务的 `.catch` 记 warn，绝不冒泡成未处理拒绝 |

取舍是刻意的：**等待要么落在会话创建上、要么落在工具出现上**。会话创建是整条 UI 与所有
子代理的共同路径，工具出现只影响一个条目。

**后台任务的两道闸门**：挂载转到后台后，会话可能先被销毁、插件可能先被卸载。因此后台任务
在**每个 await 点之后**都要复查：

1. 该会话的记账是否还在（`agent/disposed` 已清掉 / 插件已卸载）——不在就停手，**不**往
   已销毁的 scope 注册 fiber；
2. 插件自身是否已卸载——卸载后不得让挂载"重新出现"（否则活会话会拿到一个来源已经消失的
   fiber，且没有任何路径能回收它）。

这两条缺一，修复就会从"卡住会话"变成"往死掉的会话写东西"。


### 10.2 控制台视图缓存（服务端）

`viewFor(sessionId)` 的每次调用原本要**同步**做完：`findProjectRoot`（逐级 `existsSync`）、
读 `.mcp.json`（`inspectAgent` 一次、`collectMountable` 的探针再读一次）、读信任文件、
遍历整棵 Loader 树、再跑两遍 `planSessionMount`。它在宿主主线程上，且会被按会话数乘起来——
这正是"整个 GUI 变慢"的一半成因。

现在的实现（`src/index.ts` 的 `apply` 里）：

| 项 | 值/位置 | 说明 |
| --- | --- | --- |
| TTL 常量 | `VIEW_CACHE_TTL_MS = 1000` | 短于客户端基础间隔（1500ms），正常轮询命中缓存 |
| 缓存键 | `agent.id`（会话 id） | 与挂载记账同键，会话销毁时一起清 |
| 条目上限 | `VIEW_CACHE_MAX = 256` | 防长期运行下按会话无限增长；淘汰最早的条目 |
| 主动失效 | `invalidateConsoleView(sessionId? \| 无参)` | 见下面的失效点清单 |
| 不缓存的路径 | 会话不可寻址（agent 不存在 / `view === null`） | 那多半是"会话还在创建中"，缓存会让按钮晚一个 TTL 才出现 |

**失效必须与状态变化同点**：任何"让视图该变"的动作改完状态后立即调用
`invalidateConsoleView`。只依赖 TTL 会让用户看到"点了没反应"。当前的失效点：

| 失效点 | 传参 |
| --- | --- |
| POST start 批准写入之后、动作下发之前 | 该会话 id |
| 后台挂载落定（`finally`，成功或失败都算） | 该会话 id |
| POST revoke 写入信任记录之后 | 该会话 id |
| `agent/disposed` 清理登记项时 | 该会话 id |
| 插件卸载（清理全部 agent 维度注册时） | 无参（清空） |


### 10.3 客户端轮询边界

常量在 `client.js` 的 `useView` 里（本仓库唯一的 Client 半边，plain JS、无构建）：

| 常量 | 值 | 作用 |
| --- | --- | --- |
| `POLL_BASE_MS` | 1500 | 正常节奏 |
| `POLL_TIMEOUT_MS` | 4000 | 单次请求上限（`AbortController`），超时视同一次失败 |
| `POLL_MAX_MS` | 30000 | 指数退避上限（连续失败 3 → 6 → 12 → 24 → 30 秒；任一成功复位到 1500ms） |

必须同时具备的行为（缺一条就会重现 2026-10-29 的连接占满）：

1. **单飞**：有在途 `status` 请求时不发新的，结算后再排下一次；
2. **超时**：到点 abort，`loading` 归 false，**保留上一次已渲染的视图**（不清空）；
3. **退避**：连续失败按 2 倍递增到上限，任一次成功立刻复位；
4. **可见性**：`document.visibilityState === 'hidden'` 时暂停，回到前台立刻补一次；
5. **卸载清理**：abort 在途请求、清定时器与 `visibilitychange` 监听，不在已卸载组件上
   setState。

### 10.4 `POST /start` 的 `accepted` 语义

`console-bridge.ts` 与装配层两侧共同保证"动作请求不等于挂载请求"：

- **动作只写授权**：`start` 先 `await writeStoreAtomic(approve(...))`（必须 await：真实 profile
  下它走 `await withFileLock(...)`，不 await 会读到旧存储），然后**重算计划**取该服务器的
  config，转交后台挂载，**立即**返回 `{ ok: true, accepted: true }`；
- **在途去重**：`(动作, 会话, 服务器)` 相同且未结算时，后到的请求直接回同样的
  `{ ok: true, accepted: true }`，不排队、不重复挂载；
- **动作等待上限**：`console-bridge.ts` 的 `ACTION_TIMEOUT_MS = 15000` 兜"信任写入卡在文件
  锁上"这类异常，到点按 `{ ok: false, reason: 'timeout' }` 结算，绝不让一条浏览器连接永久
  悬着。它与挂载无关——挂载已经在后台，不在响应路径上；
- **写响应必须先判连接**：两座桥的 `sendJson` 都先看 `writableEnded || destroyed`，并整体
  try/catch。客户端可能已经断开（关标签、页面卸载、请求被 abort），对已结束的 `res` 再写会抛
  `ERR_STREAM_WRITE_AFTER_END`，而异步回调里的抛出就是未处理拒绝——辅助面不能因此影响宿主；
- **响应体口径不变**：只有固定 `reason` 文本与视图字段，不含 `.mcp.json` 内容、不含展开后的
  环境变量值（红线 3 延伸到 HTTP 面）。

Client 侧对应地**不能**把 `ok: true` 当成"已挂载"：它触发一次刷新即可，真实状态由随后的
轮询给出（`启动中` → `已挂载` / `失败`）。
