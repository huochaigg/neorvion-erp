# 前端全局主题系统

本文记录 Neorvion Monorepo 的共享主题能力。它属于横向基础设施，不属于 ERP / Knowledge / Copilot 任一业务版本。

## 1. 架构

主题数据、状态、渲染、微前端通信、设置 UI 分层如下：

```
apps/shell (HOST)
  ThemeManager ──persist── localStorage: neorvion:theme:v1:shell
       │
       ├── CSS Variables（:root）
       ├── Ant Design ThemeConfig
       ├── Wujie props.getThemeSnapshot()
       └── bus.$emit('shell:theme-changed')

apps/{erp,knowledge,copilot,iam}
  EMBEDDED: 只消费快照与事件，不写独立缓存，不展示设置入口
  STANDALONE: 独立 ThemeManager + neorvion:theme:v1:{app}:standalone
```

共享包：`packages/theme`，包名 `@neorvion/theme`。

## 2. 目录

```
packages/theme/src/
  types.ts                 数据结构
  color/                   HEX 解析、对比度、token 衍生
  presets.ts               六套内置主题
  preference.ts / storage.ts
  runtime.ts               HOST / EMBEDDED / STANDALONE
  manager.ts               主题状态机
  adapters/css-variables.ts
  adapters/antd.ts
  wujie/{events,host,embedded}.ts
  react/                   ThemeProvider、Settings、ColorPicker、Preview
  styles/tokens.css        经典浅色默认变量，降低首屏闪白
```

## 3. 数据结构

`ThemePreference` 是唯一持久化对象，不保存计算后的 CSS 变量。

```ts
{
  schemaVersion: 1,
  followSystem: boolean,
  presetId: 'classic-light' | 'soft-light' | 'soft-dark' | 'graphite' | 'ocean' | 'warm-gray' | 'custom',
  custom?: { background, primary, container?, text?, colorScheme }
}
```

`ThemeSnapshot` 用于跨 Wujie 传递：`preference` + `resolved.seed` + `revision` + `originId` + `source`。

`originId` 在 Shell 重建后会变化。子应用只要来源变了，即使 `revision` 更小也接受，避免旧壳的计数把新壳覆盖掉。

## 4. Design Token

语义变量（同时写到 `:root` 与 Wujie `:host`）：

| 变量 | 含义 |
|---|---|
| `--nv-bg-layout` | 页面背景 |
| `--nv-bg-container` | 容器 / 卡片 |
| `--nv-bg-elevated` | 浮层 |
| `--nv-bg-sidebar` | 侧栏 |
| `--nv-bg-header` | 顶栏 |
| `--nv-text-primary` / `--nv-text-secondary` / `--nv-text-disabled` | 文字 |
| `--nv-border` | 边框 |
| `--nv-primary` | 品牌色 |
| `--nv-bg-hover` / `--nv-bg-selected` | 交互底 |
| `--nv-success` / `--nv-warning` / `--nv-error` / `--nv-info` | 语义色 |

业务组件应使用这些变量，而不是读取 Zustand 或把主题变化当作重挂载 `key`。

## 5. 颜色计算

预设只提供四色种子：`background`、`container`、`text`、`primary` 以及明暗基调。`deriveTokens` 按混合与亮度推导 hover / active / selected / 边框 / 顶栏 / 代码块等。

对比度使用 WCAG 相对亮度。正常文字目标 **4.5:1**；不足时自动改为黑或白。不合理的自定义颜色会提示、修正或拒绝应用。

不要用 `filter: invert()` 做暗色，也不要用大面积 `!important` 覆盖 Ant Design。

## 6. Ant Design 适配

当前 `antd@6.1`。`createAntdThemeConfig` 使用：

- `theme.defaultAlgorithm` / `theme.darkAlgorithm`
- `cssVar: { prefix: 'nv', key: 'nv-theme' }`
- Layout / Menu / Modal / Drawer / Message / Notification / Tooltip / Dropdown / Table token

浮层继续走各应用已有的 `getPopupContainer`（`#root` 或 `$wujie.shadowRoot`），避免 Shadow DOM 里弹层挂到宿主 document。

## 7. Wujie 同步时序

```mermaid
sequenceDiagram
  participant Shell
  participant Manager as ThemeManager(HOST)
  participant Host as WujieHost
  participant Child as 子应用
  Shell->>Manager: apply / preview
  Manager->>Shell: CSS Variables + ConfigProvider
  Manager->>Host: props.getThemeSnapshot
  Manager->>Child: bus shell:theme-changed
  Host->>Child: startApp / activated
  Child->>Host: getThemeSnapshot()
  Child->>Child: applySnapshot(revision, originId)
```

处理点：

1. 子应用尚未加载：启动后读取 getter，不依赖已经错过的事件。
2. 预加载后主题变化：当前未使用 `preloadApp`；若以后开启，仍靠 getter + 事件。
3. KeepAlive 再激活：`WujieHost.activated` 再次 `emit shell:theme-changed`。
4. 监听器先注册再读快照，避免竞态。
5. 同 `originId` 且 `revision` 更小或相等的事件丢弃。
6. 嵌入模式不写 `standalone` 缓存，独立模式不覆盖宿主。
7. 禁止轮询，禁止假设 Zustand 能跨 Wujie JS 环境共享。

## 8. 独立运行 vs 嵌入运行

| | HOST | EMBEDDED | STANDALONE |
|---|---|---|---|
| 谁改主题 | Shell | 禁止 | 子应用自己 |
| 设置入口 | 顶栏调色盘 | 隐藏 | 复用同一 `ThemeSettings` |
| 持久化 | `neorvion:theme:v1:shell` | 无 | `neorvion:theme:v1:{app}:standalone` |
| 跟随 | 自己是权威 | 完全跟随 Shell | 自己的 preference |

主题是个人浏览器外观偏好，默认不随租户切换。账号级 / 跨设备同步预留，本次不做后端。

## 9. localStorage

```json
{
  "schemaVersion": 1,
  "followSystem": false,
  "presetId": "soft-dark",
  "custom": null
}
```

读写失败时回退默认经典浅色，应用继续运行。跨标签页通过 `storage` 事件同步，且按 key 区分全局与独立作用域。

## 10. 新增一套主题

1. 在 `packages/theme/src/presets.ts` 增加种子。
2. 补 `presets.test.ts` 期望值。
3. 确认 `deriveTokens` 后正文对比度 ≥ 4.5。
4. 在主题设置卡片中会自动出现，无需改各业务应用。

## 11. 新增子应用接入

```tsx
import { bootstrapTheme, NeorvionThemeRoot, ThemeSettingsTrigger } from '@neorvion/theme';

bootstrapTheme({ mode: 'auto', appName: 'scm' });

<NeorvionThemeRoot appName="scm" getPopupContainer={getPopupContainer}>
  {children}
</NeorvionThemeRoot>
```

Shell 侧：

1. `ShellToErpProps.getThemeSnapshot` 指向 `getShellThemeSnapshot`
2. 保持 `WujieHost` 的 `afterMount` / `activated` 广播（已内置）
3. 独立运行顶栏放 `<ThemeSettingsTrigger />`，嵌入时组件自动隐藏

客服应用尚未创建，接入时按上表即可，不要在业务仓再写一套主题。

## 12. 业务组件如何用主题

优先 CSS 变量：

```css
.panel {
  background: var(--nv-bg-container);
  color: var(--nv-text-primary);
  border: 1px solid var(--nv-border);
}
```

只有图表、Chrome Tabs `darkMode` 等无法纯 CSS 的地方才 `useTheme()`。不要把 `resolved.revision` 当 React `key`。

保留 Logo、商品图、业务状态色、图表系列识别色和打印样式。业务语义色需在深浅主题下仍可读。

## 13. 自定义颜色边界

- 必须是合法 HEX。
- 正文相对页面背景、容器背景尽量 AA 4.5:1。
- 对比不足会改文字为黑/白并给出 warning。
- 仍无法保证可读时拒绝应用。
- 基础设置：背景 + 品牌色；高级设置：容器、文字、明暗基调。

## 14. 已知限制与后续

- 无 Playwright / E2E 基建，跨应用视觉回归需浏览器手工验证。
- `ThemeSettings` 读取当前偏好时必须 `useState(() => manager.getAppliedPreference())`。直接传入类方法会被 React 当成惰性初始化器调用并丢失 `this`，独立布局会白屏。
- Copilot 仍有部分 Tailwind 任意值未完全替换，关键聊天表面已改为变量。
- 登录页品牌渐变保留企业识别色，不跟随自定义主色。
- 未做账号级同步、服务端主题 API、Redis。
- 未实现 `preloadApp`；KeepAlive 依赖事件重放而不是轮询。
