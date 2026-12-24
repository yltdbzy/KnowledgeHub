---
# ── 以下 3 项模型手写 ──
name: 墨靛书房
source_draft: 1
fonts:
  heading: "Source Han Serif CN"
  body: "JiangChengHei"

# ── 以下整块 = apply_design_tokens.py --emit-designmd-tokens 的 stdout，原样粘贴，禁手抄 ──
tokens:
  radius: "0.125rem"
  background: "220 27% 98%"
  foreground: "219 51% 12%"
  card: "0 0% 100%"
  card-foreground: "219 51% 12%"
  primary: "214 52% 25%"
  primary-foreground: "0 0% 100%"
  secondary: "214 30% 93%"
  secondary-foreground: "214 52% 25%"
  muted: "216 33% 95%"
  muted-foreground: "215 14% 38%"
  accent: "43 89% 38%"
  accent-foreground: "219 51% 12%"
  destructive: "0 72% 44%"
  destructive-foreground: "0 0% 100%"
  border: "215 26% 86%"
  input: "215 26% 86%"
  ring: "214 52% 25%"
  popover: "0 0% 100%"
  popover-foreground: "219 51% 12%"
custom_tokens:
  sig-gold: "42.7 88.7% 38.2%"
  sig-rule: "216.5 27.1% 83.3%"
  sig-ink: "218.7 50.8% 12%"
  sig-ease: "cubic-bezier(.23, 1, .32, 1)"
section_blueprint:
  hero: "overflow-hidden border-b border-border px-6 pb-14 pt-12 md:px-14 md:pb-24 md:pt-20"
  latest: "px-6 py-14 md:px-14 md:py-24"
  popular: "border-y border-border bg-card px-6 py-16 md:px-14 md:py-24"
  catalog: "px-6 py-14 md:px-14 md:py-20"
  tags: "border-t border-border px-6 py-12 md:px-14 md:py-16"
---

## Overview

墨靛书房：把个人知识库做成一间**档案室**，而不是一块仪表盘。纸白底、靛蓝墨、暖金一处点睛，全部圆角收到 `0.125rem`——边角是裁切过的纸，不是塑料圆角。左侧固定 72 宽的侧栏永远在场，主区像一卷可以往下读的册页，而不是一堆可拖动的卡片。

signature：**每条笔记以竖排卷号起首**（`N°1284`），虚线引线把卷号牵到作者与日期，编目号与阅读量用等宽数字左缘对齐成柱。它承担三件事：给每篇文章一个可引用的地址感、让列表在没有缩略图时依然有秩序、把"阅读量"从装饰性 badge 变成档案里的计量格。任何新增的列表（搜索结果、收藏、我的文章、后台文章表）都复用这套卷号 + 引线结构，不允许退化成普通文字行。

## Colors

- **60% 纸面**：`background` 铺满页面，`card`（纯白）只用于需要"浮起来"的容器——侧栏、热门区、弹窗、编辑器面板。`muted` 用于图片底衬与表头。
- **30% 墨色内容**：正文 `foreground`，次要信息（作者、日期、计数）用 `muted-foreground`，分隔与边框用 `border`。所有正文与背景的对比度按 ≥4.5:1 取，`muted-foreground` 已经是"能读清的最浅一档"，不要再往上调亮。
- **10% 强调**：`primary`（靛蓝）只给**主操作**与**当前态**——每个 section 只允许一个 `bg-primary` 实心按钮；`accent`（暖金）比 `primary` 更稀缺，只做"排序序号、当前导航左边线、要点圆点、章节小标线"这类标记，永不作大面积填充。`sig-gold` 是它的描边版本，只用于 `sig-mark` 的第二层框与 chip hover。
- 暗色不启用：本设计只有纸白一套，切暗色会破坏纸张语义，因此不提供 dark 变体，代码里也不要写暗色分支。

## Typography

- **标题 `Source Han Serif CN`**（400 / 600，BOS：`SourceHanSerifCN-Regular.ttf` / `SourceHanSerifCN-SemiBold.ttf`）：品牌名、`h1`–`h3`、卷号、统计数字。宋体的横细竖粗是这套设计的"墨"，标题一律 `text-wrap: balance`。
- **正文 `JiangChengHei`**（400 / 500，BOS：`JiangChengHei_Regular.ttf` / `JiangChengHei_Medium.ttf`）：所有正文、标签、按钮、表单。`line-height: 1.75`，`line-break: strict`，`font-synthesis: none`——中文标点不能靠浏览器合成字重去凑。
- **字阶只用 5 级**：hero `clamp(2.1rem,4.2vw,4.1rem)` → section 标题 `clamp(1.5rem,2.4vw,2rem)` → 卡片标题 `text-lg md:text-xl` → 正文 `text-base` → 元信息 `text-xs`（12px 为下限，不再往下）。移动端 hero 自动收到 2.1rem，标题层级任何断点下都必须保持"页面标题 > section 标题 > 条目标题 > 正文"。
- 数字一律 `tabular-nums`（卷号、阅读量、赞数、分页页码），这是引线能对齐成柱的前提。

## Layout

- **固定侧栏 + 主区滚动**：桌面 `aside` 固定 `w-72`，主区 `md:pl-72`；移动端侧栏转成顶部 sticky 横滑导航（`md:hidden`），不挤压内容。断点只有 `md`。
- 间距节奏 6/12/24 起手：section 竖直内边距 `py-14 md:py-24`（紧凑区 `py-12 md:py-16`），横向 `px-6 md:px-14`。卡片之间用 `border-b` 与 `divide-y` 分隔，不用阴影和间隙块——纸张靠线与留白分区。
- 列表统一 12 栏思维：左侧固定卷号列（移动 2.5rem / 桌面 3.25rem），中间弹性正文，右侧计数列。任何新列表照这个三列走。
- 内容宽度：正文段落 `max-w-[36em]`，文章详情 `max-w-3xl`，不做全宽长行。

## Components

- **主按钮**：`sig-btn sig-btn-primary`（`bg-primary` + `text-primary-foreground`，hover 压暗并上移 1px）。每个 section 只有一个。
- **次按钮**：`sig-btn sig-btn-ghost`（`bg-card` + `border-border`，hover 边框与文字转 `primary`），用于"浏览全部""搜索文章"等并列入口。
- **侧栏导航** `sig-nav`：默认 `text-muted-foreground`，hover 底 `muted`，当前项 `bg-secondary` + `text-primary` + 左侧 `sig-gold` 2px 边线。
- **卡片/面板**：`bg-card` + `border border-border` + `md` 圆角以内，无阴影；需要浮层（弹窗、下拉、编辑器）才允许 `shadow-sm`。
- **输入框**：`bg-background` + `border-input`，focus 转 `ring`，高度 40/44，标签在输入框上方 12px。
- **chip/标签**：`sig-chip`——12px、`border-border`、hover 才转 `sig-gold` 边；计数用 `tabular-nums` 跟在文字后。
- **表单错误**：`text-destructive` 12–14px，紧贴字段下方，不用红色底块。

## Do's and Don'ts

- **Do** 每个列表都用卷号 + 虚线引线 + 等宽数字三件套；**Don't** 把文章列表做成圆角卡片瀑布流。
- **Do** 让宋体只出现在标题与数字上；**Don't** 正文、按钮、表单里出现宋体。
- **Don't** 用渐变、发光、玻璃拟态、彩色阴影——这套系统的层次只靠纸白/纯白/描边三档。
- **Don't** 使用 `text-white` 或直接色值类（`bg-blue-500`），只消费语义 token；金色出现的地方必须能说出它标的是什么。
- **Don't** 加暗色模式、加第四种字体、加圆角超过 `0.5rem` 的容器。
- **Do** 动效克制：入场只做 clip-path 横扫（`ink-sweep`）与 16px 上浮（`rise-in`），缓动统一 `sig-ease`，一次性播放并停在终态；**Don't** 让同屏出现多个循环动画。
