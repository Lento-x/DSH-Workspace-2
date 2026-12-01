# MarkFlow v1.2

一个模仿 **Typora** 的所见即所得（WYSIWYG）Markdown 阅读 / 编辑器，专门克服 Typora 的两个老毛病：

- **文件超过 1MB 就卡顿** —— MarkFlow 用虚拟化渲染，无论文件多大，屏幕上只存在约 40 个区块节点。
- **禁止打开 2MB 以上的文件** —— MarkFlow **没有任何文件大小上限**，10MB、20MB 照常打开（见 GitHub 上 Typora 的相关 issue）。

> 纯本地、离线、无云端。解析与编辑不依赖前端框架；Electron、KaTeX 与 Mermaid 均随桌面应用本地运行。

## 快速开始

```bash
cd markflow
npm install        # 安装 Electron / KaTeX（若 Electron 二进制被拦截，见下）
npm start          # 启动桌面应用
```

如果 npm 的 allowScripts 策略拦截了 Electron 的 postinstall（二进制未下载），手动执行：

```bash
node node_modules/electron/install.js
```

若启动时报 `TypeError: Cannot read properties of undefined (reading 'commandLine')`、`BrowserWindow is not a constructor`，或 `electron --version` 打印的是 Node 版本号，说明环境变量 `ELECTRON_RUN_AS_NODE=1` 生效了（某些工具链 / CI 会设置它，使 Electron 退化为纯 Node）：

```bash
# Linux / macOS
env -u ELECTRON_RUN_AS_NODE npm start
# Windows (cmd)
set "ELECTRON_RUN_AS_NODE=" && npm start
```

## 脚本

| 命令 | 作用 |
|---|---|
| `npm start` | 启动桌面应用 |
| `npm test` | 核心引擎测试（175 项断言，含大文件性能、往返一致性、高度索引与扩展门控） |
| `npm run bench` | 生成 1/5/10/20MB 基准文件并测量 lex/往返/单块编辑耗时 |
| `npm run smoke` | 真实 Electron 窗口端到端验证 + 截图（test/shots/） |
| `npm run pack` | 打包 Windows 便携版到 release/MarkFlow-win32-x64/ |

## 所见即所得

- 点击普通区块 → 保留原字体、字号与排版直接编辑；移开光标 / Ctrl+Enter → 提交修改并回写 Markdown。代码、数学源码与原始 HTML 仍提供等宽源码编辑。
- 标题、粗体、斜体、下划线、删除线、高亮、行内代码、链接、图片、代码块（语法高亮 + 复制按钮）、表格、引用、有序/无序/任务列表（复选框可点击切换）、分隔线、数学公式（KaTeX）、Front matter、Mermaid 图表。
- 光标所在格式会同步点亮工具栏；标题左侧显示 H1–H6 级别，当前行内格式淡显可编辑的源码定界符。链接地址可直接选中、复制和修改，引用标记可调整层级或取消引用，Ctrl/Cmd + 点击链接可打开当前地址。
- 源码模式（Ctrl+/）与实时模式一键切换；9 种主题（字体 / 框线 / 背景 / 风格各异，见「主题」）。
- 大纲侧栏、逐处查找（Ctrl+F，跨块定位并选中、连续输入不丢失焦点）、字号/宽度设置、导出 HTML / PDF / 打印。
- 新建文档可直接输入；下拉菜单支持方向键、Home/End、Esc 与焦点返回；拖放文件时有明确视觉反馈。

## 数据安全

- 新建、打开、拖放、打开演示或重新加载前，若有未保存修改，会明确要求选择保存、放弃或取消。
- 撤销/重做按完整区块范围恢复，编辑拆成多个区块后也不会留下残余内容；撤销到保存点会恢复“已保存”状态。
- 保存使用版本号跟踪，保存期间继续输入不会被误标为已保存；关闭或切换文档前会再次检查。
- 桌面版保存前检查文件修改时间，检测到外部修改时先提示，只有明确选择“覆盖保存”才会替换磁盘版本。
- 桌面版导出沿用当前主题；包含公式时内嵌 KaTeX CSS 和字体，HTML/PDF 不依赖 CDN。

## 扩展开关（CommonMark / GFM）

设置 → 扩展 中可逐项开关渲染扩展：

- **GFM 四项独立开关**：表格、任务列表、删除线 \`~~\`、裸 URL 自动链接。
- **其它扩展独立开关**：==高亮==、脚注 \`[^1]\`、数学公式（KaTeX）、Front matter（YAML）、渲染原始 HTML。
- 预设按钮：**CommonMark**（仅核心）/ **GFM** / **全部**，一键组合上述开关。

关闭某扩展后，该语法按 **CommonMark** 以纯文本渲染（表格变为普通段落，\`[ ]\` / \`~~\` / 裸 URL 保持字面；Front matter / 原始 HTML 关闭时显示为字面文本）。

无论扩展如何开关，CommonMark 核心（标题、强调、代码块/行内代码、引用、列表、链接、图片、分隔线、setext、硬换行、\`<自动链接>\`）始终正确渲染；核心测试含 27 项「扩展关闭仍符合 CommonMark」断言。

大文件压力测试（生成 5MB）不在主界面，位于 **文件 → Open 5 MB Stress Demo**（或 \`npm run bench\` / \`npm run smoke\`）。

## 主题（Themes）

设置 → 主题 提供 9 种主题，每种同时改变**字体、框与线、背景、整体风格**，而非仅配色：

| 主题 | 字体 | 框与线 | 背景 / 风格 |
|---|---|---|---|
| 浅色 Light | 无衬线 | 圆角 8 / 细实线 / 标题下划线 | 白底，简洁 |
| 深色 Dark | 无衬线 | 圆角 8 / 细实线 | 深灰底 |
| 护眼 Sepia | 无衬线暖色 | 圆角 8 | 米黄纸感 |
| 学术纸面 Paper | 衬线（Georgia/宋体） | 圆角 2 / 发丝线 / 无标题线 | 奶油纸底、宽行距 |
| 终端 Terminal | 全等宽 | 方角 0 / 虚线标题线 | 黑底绿字 + 扫描线纹理 |
| 报纸 Newsprint | 衬线 | 方角 0 / 粗 2px / 双线标题线 | 新闻纸底、重墨线 |
| 柔彩 Pastel | 圆体无衬线 | 圆角 16 / 软 2px / 无标题线 | 紫→蓝→绿渐变 |
| Nord 冷灰 | 无衬线 | 圆角 6 | 北极冷灰 |
| 高对比 Ink | 无衬线加粗 | 方角 0 / 粗 2px / 粗标题线 | 纯白纯黑、下划线链接 |

主题由 CSS 变量驱动（--prose-font / --radius / --border-w / --heading-rule / --bg-image 等），切换即时生效并持久化；工具栏主题按钮打开色板选择面板，所有主题单击直达，无需逐个循环。

## Typora 主题导入

读取本地 Typora 主题目录（%APPDATA%/Typora/themes，缺失时用内置副本 assets/typora-themes/），把其 CSS 作为新主题加入设置 → 主题 → 「Typora 导入」分组（github / newsprint / night / pixyll / whitey）。

支持的 Typora 格式与渲染类型：

- \`:root\` 变量（--bg-color / --text-color / --side-bar-bg-color / --primary-color 等）映射到本软件界面配色；
- 主题被**编译为本软件原生主题变量**（配色 / 字体 / 标题字号与下划线 / 表格线 / 代码与源码 token 色 / mermaid 主题），与内置主题共用同一渲染管线——无注入样式表、无覆盖胶水，导入主题即本软件的一等主题；
- \`@import\` 子主题递归解析：night/codeblock.dark.css（CodeMirror \`.cm-s-inner .cm-*\` 代码配色）、night/sourcemode.dark.css（源码模式 \`.cm-s-typora-default .cm-*\`）、night/mermaid.dark.css（\`--mermaid-theme\` 与 \`[lang=mermaid]\`）；
- \`@include-when-export\` 自动剥离；\`@font-face\` 保留（字体缺失时回退）。

为承载这些主题，本软件补齐了对应渲染类型：代码高亮输出 CodeMirror token 类、源码模式输出 markdown token 类、\`\`\`mermaid 块渲染为 SVG 图表（mermaid 引擎）。

## 界面语言

全界面中文：菜单、对话框、工具栏提示、设置、大纲、状态栏、复制按钮、前置元数据等均已汉化。

## 为什么大文件不卡（设计要点）

1. **虚拟化渲染**：文档被切成区块，只有与视口相交的区块（+少量 overscan）才进入 DOM。50MB 与 5KB 的存活节点数相同（约 40）。这正是 Typora 的瓶颈所在——它把整篇文档渲染成一棵树，布局与内存随文件线性增长。
2. **Fenwick 树高度图**：O(log n) 的高度更新、前缀和与偏移→区块定位，避免每帧 O(n) 重算。
3. **偏移式行索引**：原文只存一份，行按偏移寻址，不物化成字符串数组，多兆文件峰值内存约减半。
4. **增量编辑**：未改动区块仍指向原文偏移；被编辑区块才物化自身 raw 并执行 MF.relex。普通单区块替换只更新对应高度与可见 DOM；只有增删区块时才重建范围索引。保存时才拼接全文。
5. **协作式分块 lex**：超过阈值时 MF.lexChunked 每 2 万行让出事件循环，打开几十 MB 也不冻结 UI，并显示进度。
6. **无大小上限**：读取路径没有任何 maxSize 检查；写入为原子写（临时文件 + rename），崩溃不会损坏文档。

## 快捷键

文件：Ctrl+N 新建 · Ctrl+O 打开 · Ctrl+S 保存 · Ctrl+Shift+S 另存为 · Ctrl+, 偏好设置 · Ctrl+P 打印。
编辑：Ctrl+F 查找 · F3 / Ctrl+G 下一个 · Shift+F3 / Ctrl+Shift+G 上一个 · Ctrl+Z/Y 撤销/重做 · Ctrl+Home/End 跳顶/底 · Esc 关闭查找/设置。
视图：Ctrl+/ 源码/实时 · Ctrl+\\ 或 Ctrl+Shift+1 大纲 · Ctrl+Shift+L 主题。
格式（对齐 Typora 已实现功能）：Ctrl+B 粗体 · Ctrl+I 斜体 · Ctrl+U 下划线 · Ctrl+Shift+\` 行内代码 · Alt+Shift+5 删除线 · Ctrl+K 链接 · Ctrl+Shift+I 图片 · Ctrl+1…6 标题一…六 · Ctrl+T 表格 · Ctrl+Shift+K 代码块 · Ctrl+Shift+M 数学块 · Ctrl+Shift+Q 引用 · Ctrl+Shift+] 无序列表 · Ctrl+Shift+[ 有序列表。
缩放：Ctrl+滚轮 放大/缩小正文 · Ctrl+= 或 Ctrl+Shift+= 放大 · Ctrl+- 或 Ctrl+Shift+- 缩小 · Ctrl+0 或 Ctrl+Shift+0 重置。
编辑框内：Tab / Ctrl+[ 缩进 · Shift+Tab / Ctrl+] 减少缩进 · Enter 续列表 · Ctrl+Enter 提交 · Esc 取消。

## 安全

.md 一旦下载即为不可信输入：原始 HTML 中的可脚本化元素被转义，事件处理器与 javascript: URL 被剥离；远程窗口打开被拦截并转交系统浏览器。

## 目录结构

```
js/        lexer · inline · highlighter · render · virtualizer · serializer · editor · platform · app
electron/  main · preload · handlers
css/       app.css（布局 + 控件 + 九种主题）
test/      test-core · bench-large · smoke · shots/ · fixtures/
samples/   demo.md
```

## 许可

MIT
