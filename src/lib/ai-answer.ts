import { tokenize } from '@/lib/retrieval';

/**
 * 模型回答里的引用编号校验。
 *
 * 规则层处理：格式归一（全角/成组/`[编号：n]`）→ 清理占位符 `[编号]` → 删除越界编号
 * → 删除“自认无依据句”里的引用 → 标点与空白清理。
 *
 * 注意：编号合法只代表格式与范围能对上来源编号，不代表来源内容真的支持该结论；
 * 本函数不做语义级引用验证。
 *
 * 统计口径：
 * - valid：最终输出文本里保留的合法 [n] 个数（拆分产生的每个编号各计 1）；
 * - removed：被删掉的引用标记个数（越界数字、[编号] 占位符、无依据句中的引用、
 *   成组中被删的越界成员，各计 1）；
 * - 仅做格式归一且最终保留的（［2］、[编号：1]、[1、2]）不计 removed，只计入 valid。
 */
export interface CitationCheck {
  text: string;
  removed: number;
  valid: number;
}

// “自认无依据”的句子：句中出现这些表述时，该句内的引用全部清理
const ADMISSION_SENTENCE =
  /资料(?:中|里)?(?:没有|未|并未|没)(?:(?:直接)?(?:提及|提到|涉及|给出|提供|说明|解释)|相关(?:的)?(?:内容|信息))|资料不足|无法(?:从|由)资料(?:确认|判断|得出)|根据上下文[^。！？；!?;\n]{0,12}?(?:推断|推测|猜测)/;

// 拒答式的开头：用于避免把“已经拒答/资料不足”误报成“模型没有标注引用编号”
const INSUFFICIENT_START =
  /^(?:很抱歉[，,]?\s*|抱歉[，,]?\s*|对不起[，,]?\s*)?(?:根据(?:现有|提供的)?资料[，,]?\s*)?(?:资料(?:中|里)?(?:没有|未|并未)(?:直接)?(?:提供|给出|提及|提到|涉及|说明|解释)|资料(?:中|里)?只(?:提到|出现|写了|有)|资料不足|无法(?:从|由)资料(?:确认|判断|得出))/;

// 外部实时信息能力不足的拒答：如“抱歉，我无法提供实时天气信息。”
const CAPABILITY_REFUSAL =
  /(?:无法|不能|没办法)(?:为你|为您)?(?:提供|获取|查询|回答|得知|确认|给出).{0,16}(?:实时|当前|最新|今天|现在|此刻|外部|联网|天气|气温|新闻|股价|汇率|比分|航班|热搜)/;

export type RefusalKind = 'none' | 'insufficient' | 'capability';

/** 区分三种状态：资料不足拒答 / 外部实时信息能力不足拒答 / 非拒答 */
export function classifyRefusal(text: string): RefusalKind {
  const trimmed = text.trim();
  if (INSUFFICIENT_START.test(trimmed)) return 'insufficient';
  if (CAPABILITY_REFUSAL.test(trimmed)) return 'capability';
  return 'none';
}

export function isInsufficientAnswer(text: string): boolean {
  return classifyRefusal(text) === 'insufficient';
}

/**
 * 结合提问意图确定 notice 分类：外部实时问题（如天气）如果模型最终拒答，
 * 统一按 capability 处理（知识库无法提供实时外部信息），普通资料不足仍为 insufficient。
 */
export function resolveRefusalKind(
  text: string,
  options: { externalRealtime?: boolean } = {},
): RefusalKind {
  const kind = classifyRefusal(text);
  if (options.externalRealtime && kind !== 'none') return 'capability';
  return kind;
}

export interface AnswerNoticeInput {
  /** 检索到的资料篇数（与来源卡片、引用编号上限同口径，传 sources.length） */
  sourceCount: number;
  model: string;
  /** 直接使用 sanitizeCitations().removed，不另行计算 */
  removed: number;
  /** 直接使用 sanitizeCitations().valid，不另行计算 */
  valid: number;
  /** 最终回答是否属于资料不足拒答 */
  insufficient: boolean;
  /** 最终回答是否属于外部实时信息能力不足的拒答（可选，默认 false） */
  capabilityRefusal?: boolean;
  /** 是否由后置证据检查整段替换为拒答 */
  replaced: boolean;
}

export function buildAnswerNotice(input: AnswerNoticeInput): string {
  if (input.replaced) return '模型回答包含资料中没有提供的定义或解释，已替换为资料不足说明。';

  const parts = [`回答基于检索到的 ${input.sourceCount} 篇资料，由 ${input.model} 生成，请以原文为准。`];
  if (input.removed > 0) parts.push(`已清理 ${input.removed} 处无效引用编号。`);
  if (input.insufficient) {
    parts.push('资料中没有提供该问题所需的信息，模型已拒答。');
  } else if (input.capabilityRefusal) {
    parts.push('该问题需要外部实时信息，模型无法提供，已拒答。');
  } else if (input.valid === 0 && input.removed === 0) {
    parts.push('模型没有标注引用编号，请对照下方来源自行核对。');
  }
  return parts.join('');
}

export interface PossibleMisattribution {
  sourceIndex: number;
  claim: string;
}

// 断言 token 与来源 token 的“字面重合比例”低于该阈值时，认为可能缺少依据（仅用于 notice 提示）
export const ATTRIBUTION_SUPPORT_RATIO_THRESHOLD = 0.5;

const ATTRIBUTION_STOP = new Set(['作者', '自己', '资料', '文章', '内容']);
const ATTRIBUTION_PATTERN =
  /资料\s*\[(\d{1,3})\]\s*(?:中|里)?\s*(?:作者)?\s*(?:也|还)?\s*(?:提到|提及|写道|写着|显示|说明|指出|称|说|记录|介绍)(?:了|过)?\s*/g;

/**
 * 窄范围引用归属提示（只用于 notice 提醒，不改正文、不删除引用）：
 * 仅检查“资料[n] 中提到/显示/说明…… + 断言”的显式归属句；断言（截到下一个逗号/分号）
 * 与来源[n] 的字面 token 重合比例低于 50% 时，视为“可能的引用归属依据不足”。
 */
export function findPossibleMisattributions(
  answer: string,
  sourceTexts: string[],
): PossibleMisattribution[] {
  const results: PossibleMisattribution[] = [];
  const sentences = answer
    .split(/[。！？；!?\n]+|\.(?=\s|$)/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  const tokenizedSources = sourceTexts.map((text) => new Set(tokenize(text)));

  for (const sentence of sentences) {
    const matches = Array.from(sentence.matchAll(ATTRIBUTION_PATTERN));
    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index];
      const sourceIndex = Number(match[1]);
      if (!Number.isInteger(sourceIndex) || sourceIndex < 1 || sourceIndex > sourceTexts.length) continue;

      const start = (match.index ?? 0) + match[0].length;
      const end =
        index + 1 < matches.length ? (matches[index + 1].index ?? sentence.length) : sentence.length;
      let claim = (sentence.slice(start, end).split(/[，,；;。！？\n]/)[0] ?? '').trim();
      claim = claim.replace(/\[\d{1,3}\]/g, '').trim();
      if (claim.length < 2) continue;

      const tokens = tokenize(claim).filter((token) => !ATTRIBUTION_STOP.has(token));
      if (!tokens.length) continue;
      const sourceTokens = tokenizedSources[sourceIndex - 1];
      const sharedCount = tokens.filter((token) => sourceTokens.has(token)).length;
      const supportRatio = sharedCount / tokens.length;
      if (supportRatio < ATTRIBUTION_SUPPORT_RATIO_THRESHOLD) {
        results.push({ sourceIndex, claim });
      }
    }
  }
  return results;
}

export function sanitizeCitations(answer: string, sourceCount: number): CitationCheck {
  let removed = 0;

  // 1) 格式归一：全角括号 → 半角；[编号：n] → [n]；成组 [1、2]/[1,2] → [1][2]
  let text = answer
    .replace(/［\s*(编号(?:[:：]\d{1,3})?|\d{1,3}(?:\s*[、,，]\s*\d{1,3})*)\s*］/g, '[$1]')
    .replace(/\[\s*编号\s*[:：]\s*(\d{1,3})\s*\]/g, '[$1]')
    .replace(/\[\s*(\d{1,3}(?:\s*[、,，]\s*\d{1,3})+)\s*\]/g, (_match, group: string) =>
      group
        .split(/\s*[、,，]\s*/)
        .map((n) => `[${n}]`)
        .join(''),
    );

  // 2) [编号] 占位符直接清理
  text = text.replace(/\[\s*编号\s*\]/g, () => {
    removed += 1;
    return '';
  });

  // 3) 越界编号清理
  text = text.replace(/\[(\d{1,3})\]/g, (match, raw: string) => {
    const n = Number(raw);
    if (n >= 1 && n <= sourceCount) return match;
    removed += 1;
    return '';
  });

  // 4) 无依据句里的引用清理：按中英文句末标点/分号/换行切句，只处理命中的句子
  text = text
    .split(/([。！？；!?;\n]|\.(?=\s|$))/)
    .map((part) => {
      if (!ADMISSION_SENTENCE.test(part)) return part;
      return part.replace(/\[\d{1,3}\]/g, () => {
        removed += 1;
        return '';
      });
    })
    .join('');

  // 5) 标点与空白清理（含清理引用后残留的悬挂顿号/逗号，如“[1]、[2]。”被删后留下的“、。”）
  text = text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/ +([，。；：！？、）》])/g, '$1')
    .replace(/ +(?=\.(?:\s|$))/g, '')
    .replace(/([、,，])\s*(?:[、,，]\s*)+/g, '$1')
    .replace(/[、,，]\s*(?=[。！？；：!?;:]|\.(?:\s|$))/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const valid = (text.match(/\[(\d{1,3})\]/g) ?? []).length;
  return { text, removed, valid };
}
