# waifu2x 图像增强（内置插件）

把漫画页面放大并降噪锐化，让小图在高分屏上更清晰。阅读器的设置里可以开关它、调倍率与降噪强度。

- **插件 id**：`waifu2x`
- **类型**：漫画插件（`type: comic`）
- **入口**：`index.cjs`（CommonJS 工厂，运行在宿主的 D1 沙箱里）
- **权限**：`image.decode` `image.encode` `fs.read:self` `fs.write:self` `hash.read`

## 现在能做什么

| 设置项 | 说明 | 默认 |
|---|---|---|
| 启用图像增强 | 关闭时阅读器显示原图 | 关 |
| 增强倍率 | `1x` 只降噪锐化 / `2x` 放大一倍 | `2x` |
| 降噪强度 | 0 = 不动，1 = 轻度，2 = 较强 | 1 |

**增强模式说明**：本版本提供的是**算法增强**（双三次放大 + 降噪 + 锐化，零依赖纯计算）。
界面会显示当前生效的后端：

- 没有放模型 → 显示「算法增强」；
- `models/` 下放了模型清单 → 显示「AI 增强」标记（表示已具备 AI 增强的条件）。

> ⚠️ 即便检测到模型，本版本的宿主**尚未启用** AI 推理后端。此时真正算图仍走算法路径；
> 如果强行请求 AI 后端，宿主会返回明确错误「AI 增强后端尚未启用（本版本仅提供算法增强）」，
> 而不是拿算法结果冒充 AI 结果。

## 命令（宿主调用）

| 命令 | 入参 | 返回 |
|---|---|---|
| `waifu2x.status` | — | `{ backend: 'algorithm' \| 'ai', modelsDetected: boolean, version: string }` |
| `waifu2x.process` | `{ data: Uint8Array, scale?: 1\|2, denoise?: 0\|1\|2, backend?: 'algorithm'\|'ai' }` | `{ url: string, width: number, height: number, backend: 'algorithm', cached: boolean, degraded: boolean }` |
| `waifu2x.clearCache` | — | `{ removed: number }`（D1 沙箱无目录遍历能力，恒为 0） |

`url` 形如 `lpplugin://waifu2x/cache/<原图MD5>-<倍率>-<降噪>.jpg`，渲染层直接塞 `<img src>`。

### 关于 `degraded`

算法增强是纯 JS 像素运算，跑在**主进程**里，一次增强期间所有 IPC 都得排队。
所以宿主设了输出像素上限（`MAX_ENHANCE_PIXELS = 12,000,000`，实测约 50ms / 百万输出像素）：

- 2x 后不超过 1200 万像素的页面 → 正常放大，`degraded: false`
  （1200×1800 的 2x = 864 万，实测约 440ms，在线上）；
- 超过（例如 1600×2000 的 2x 是 1280 万）→ **自动按 1x 处理**，`degraded: true`。

`degraded: true` 时界面应说明「这张图太大，已按 1x 处理」，否则就成了"选了 2x 却不生效"。
命中缓存时 `degraded` 也会保持在缓存元信息里，两次打开看到的状态一致。

## 缓存

- 位置：`<插件目录>/cache/`（内置插件首次启动会播种到 `<数据目录>/plugins/waifu2x/`）。
- 键：`原图 MD5 + 倍率 + 降噪强度`，因此**同一页第二次打开不会再算一遍**。
- 每张图旁边有一个同名 `.json` 存宽高：命中缓存时不再需要解码原图就能告诉渲染层排版尺寸。
- 缓存写到一半崩溃（有图无元信息）时按未命中处理并重写，自愈。
- **不会修改用户的原图**：所有结果都落在插件自己的 `cache/` 下。

## 如何放 AI 模型（可选，当前仅用于界面标注）

```
<数据目录>/plugins/waifu2x/
  models/
    models.json        ← 模型清单（必需，用于探测"模型已就位"）
    *.param / *.bin    ← waifu2x-ncnn 的模型文件（本版本不加载）
```

要求：

1. 在插件目录下建 `models/` 目录；
2. 放一份 `models.json`（内容形如 `{ "models": ["noise1_scale2.0x"] }`，本版本只做存在性探测）；
3. 重启应用（或「设置 → 插件 → 重新加载」），`waifu2x.status` 会返回 `modelsDetected: true`。

之所以用「探测一个约定文件」而不是遍历目录：D1 插件只被授予 `fs.read:self` / `fs.write:self`，
没有目录遍历能力（`readdir`），这是沙箱白名单的刻意取舍 —— 多给一个 API 就多一处攻击面。

## 排障

- 设置页 → 插件 → waifu2x → 日志：`console.log/warn/error` 与宿主拦截到的错误都在里面（最多 200 条）。
- 阅读器显示原图且没有增强：看日志里有没有 `命令 waifu2x.process 失败`。
  常见原因是插件被禁用（`code: 'disabled'`）或画质设置里没打开增强开关。
