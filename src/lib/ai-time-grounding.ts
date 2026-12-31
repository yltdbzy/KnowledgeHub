import { tokenize } from '@/lib/retrieval';

export type TimeQuestionKind = 'none' | 'when' | 'status';

export interface TimeGroundingAnalysis {
  questionKind: TimeQuestionKind;
  asksPlan: boolean;
  targetTerms: string[];
  /** 与目标“实际开始”动作直接关联的日期（如“从 X 开始学习 Java”） */
  linkedDates: string[];
  /** 与目标“计划”动作直接关联的日期（如“计划从 X 开始学习 Java”） */
  plannedDates: string[];
  /** 有明确证据证明目标动作已经开始（排除考虑/计划/讨论等非实际动作） */
  actualStart: boolean;
  /** 有明确证据证明目标动作正在进行（如“目前正在学习 Java”） */
  ongoing: boolean;
  /** 只有存在明确未来意向线索（准备/将在/将要等）时才为 true，不依据日期推断 */
  futurePlan: boolean;
  /** 只有计划证据、没有实际开始证据 */
  planOnly: boolean;
  /** 找到目标事件（或目标动作）相关资料 */
  hasTargetEvidence: boolean;
}

const TIME_ASK_PATTERN = /什么时候|何时|几号|哪天|哪一天/;
const START_STATUS_PATTERN =
  /(?:是不是|是否)[^。？?！!\n]{0,12}(?:已经开始|已经|开始)|已经[^。？?！!\n]{0,16}(?:吗|没有|没|了没)|开始了(?:吗|没有|没)/;
const PLAN_ASK_PATTERN = /计划|打算|准备/;

// 从问句中剥离提问模板/虚词，剩下的内容词作为“目标事件”词项
const QUESTION_TEMPLATE =
  /(?:什么时候|何时|几号|哪天|哪一天|是不是|是否|有没有|已经|开始|计划|打算|准备|决定|具体|大概|大约|到底|究竟|请问|作者|我们|他们|她们|想学|结合|安排|该|从|我|他|她|什么|的|了|吗|呢|吧|时候|时间|日期)/g;
const TARGET_GENERIC = new Set([
  '参加', '进行', '完成', '开始', '时候', '时间', '日期', '具体', '作者', '计划', '打算', '准备', '决定', '希望', '想要', '目前', '现在',
]);

const DATE_CORE_SOURCE =
  '\\d{4}\\s*年(?:\\s*\\d{1,2}\\s*月)?(?:\\s*\\d{1,2}\\s*[日号])?|\\d{1,2}\\s*月\\s*\\d{1,2}\\s*[日号]';
const EXPLICIT_DATE_PATTERN = new RegExp(DATE_CORE_SOURCE, 'g');

// 语境/动作线索（按“前缀是否出现”判断，必须与目标动作绑定）
const CONSIDER_CUE = /考虑|思考|琢磨/;
const DISCUSSION_CUE = /讨论|提及|谈到|聊到|说起|咨询|询问/;
const PLAN_CUE = /计划|打算|准备|决定|希望|想要|将在|将从|将于|将要|会从|会在|预计|争取/;
const FUTURE_PLAN_CUE = /准备|将在|将从|将于|将要|会从|会在|预计|争取/;
const THIRD_PARTY_CUE = /听说|据说|据报道|别人|其他人|他人|有人/;
const ONGOING_CUE = /正在|目前在|目前正在|现在正在|当前正在/;
const ALREADY_CUE = /已经|已/;
// 否定语境只匹配紧邻“开始/正在”的否定词：前缀里的“没有其他问题，我已经开始学习”不算否定
const NEGATED_START_CUE =
  /(?:尚未|还没(?:有)?|从未|未曾|并未|并没有|没有|不曾|未|没)\s*(?:开始|正在)/;

// 在分句内部再按连接词切出局部动作片段，避免“讨论/提及”等语境吞掉同句中的真实动作
const CONJUNCTION_SPLIT = /(?:并且|并|同时|但是|但|然而|然后|接着|随后|之后|后来|另外|此外|而且|而)/g;

function normalizeSourceText(sourceText: string): string {
  return sourceText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s*\[\d+\]\s*标题\s*[:：]\s*/, '')
        .replace(/^\s*(?:作者|摘要|正文)\s*[:：]\s*/, ''),
    )
    .join('\n');
}

function extractDates(text: string): string[] {
  const matches = text.match(EXPLICIT_DATE_PATTERN) ?? [];
  return Array.from(new Set(matches.map((match) => match.replace(/\s+/g, ' ').trim()).filter(Boolean)));
}

function extractTargetTerms(question: string): string[] {
  const cleaned = question
    .replace(QUESTION_TEMPLATE, ' ')
    .replace(/[？?。！!，,、；;：:]/g, ' ');
  return Array.from(new Set(tokenize(cleaned).filter((token) => !TARGET_GENERIC.has(token))));
}

/** 目标词匹配：允许“学习”与“学 Java”这类常见简写，但对象词（如 Java/Python）必须按原词命中 */
function clauseMatchesTarget(clause: string, targetTerms: string[]): boolean {
  const tokens = new Set(tokenize(clause));
  return targetTerms.every((term) => tokens.has(term) || (term === '学习' && /学/.test(clause)));
}

/** 找到目标动作在分句中的锚点位置，用于只检查动作前的局部语境 */
function findActionAnchor(clause: string, targetTerms: string[]): number {
  if (targetTerms.includes('学习')) {
    const matched = /学习|学/.exec(clause);
    if (matched) return matched.index;
  }
  const lower = clause.toLowerCase();
  let best = -1;
  for (const term of targetTerms) {
    const index = lower.indexOf(term.toLowerCase());
    if (index >= 0 && (best < 0 || index < best)) best = index;
  }
  return best;
}

/**
 * 时间证据关联分析（纯函数）：
 * 1) 识别问题目标（问时间 / 问是否已开始 / 普通问题）与目标事件词项；
 * 2) 按句读 + 连接词把来源切成局部动作片段，在目标动作前检查语境（考虑/讨论/计划/实际开始/正在进行）；
 * 3) 只有与目标“实际开始”动作直接绑定的日期才进入 linkedDates；计划日期进入 plannedDates；
 * 4) 不依赖当前系统时间；futurePlan 仅由明确未来意向线索（准备/将在/将要等）触发，不依据日期。
 */
export function analyzeTimeGrounding(question: string, sourceText: string): TimeGroundingAnalysis {
  const q = (question ?? '').trim();
  const isStatus = START_STATUS_PATTERN.test(q);
  const isWhen = !isStatus && TIME_ASK_PATTERN.test(q);
  const questionKind: TimeQuestionKind = isStatus ? 'status' : isWhen ? 'when' : 'none';
  const targetTerms = extractTargetTerms(q);
  const analysis: TimeGroundingAnalysis = {
    questionKind,
    asksPlan: PLAN_ASK_PATTERN.test(q),
    targetTerms,
    linkedDates: [],
    plannedDates: [],
    actualStart: false,
    ongoing: false,
    futurePlan: false,
    planOnly: false,
    hasTargetEvidence: false,
  };
  if (questionKind === 'none') return analysis;

  const chunks = normalizeSourceText(sourceText ?? '')
    .split(/[。！？；!?\n，,]+/)
    .flatMap((chunk) => chunk.split(CONJUNCTION_SPLIT))
    .map((chunk) => chunk.trim())
    .filter(Boolean);

  const linked = new Set<string>();
  const planned = new Set<string>();
  let hasPlanEvidence = false;
  let hasFuturePlanEvidence = false;

  for (const clause of chunks) {
    if (!targetTerms.length) break;
    if (THIRD_PARTY_CUE.test(clause)) continue;
    if (!clauseMatchesTarget(clause, targetTerms)) continue;
    analysis.hasTargetEvidence = true;

    const anchor = findActionAnchor(clause, targetTerms);
    if (anchor < 0) continue;
    const prefix = clause.slice(0, anchor);
    // 否定语境（没有开始/尚未开始/还没开始/从未开始/并没有开始/未曾开始/没有正在）不触发实际开始、进行中或日期关联
    if (NEGATED_START_CUE.test(prefix)) continue;
    const dates = extractDates(prefix);

    // 语境词只影响目标动作前的局部判断，不与“目标词 + 日期共现”混为一谈
    if (CONSIDER_CUE.test(prefix)) continue;
    if (DISCUSSION_CUE.test(prefix)) continue;

    if (PLAN_CUE.test(prefix)) {
      hasPlanEvidence = true;
      if (FUTURE_PLAN_CUE.test(prefix)) hasFuturePlanEvidence = true;
      dates.forEach((date) => planned.add(date));
      continue;
    }

    const ongoing = ONGOING_CUE.test(prefix);
    const started = ongoing || /开始/.test(prefix) || ALREADY_CUE.test(prefix);
    if (!started) continue;

    analysis.actualStart = true;
    if (ongoing) analysis.ongoing = true;
    dates.forEach((date) => linked.add(date));
  }

  analysis.linkedDates = Array.from(linked);
  analysis.plannedDates = Array.from(planned);
  analysis.planOnly = hasPlanEvidence && !analysis.actualStart;
  analysis.futurePlan = hasFuturePlanEvidence;
  return analysis;
}

function dateList(dates: string[]): string {
  return dates.map((date) => `“${date}”`).join('、');
}

/**
 * 时间/计划类问题的针对性提示（纯函数，保持原函数接口）：
 * - 有与目标动作直接关联的实际开始日期 → 按原文回答该日期；
 * - 只有计划/未来安排日期 → 说明这是计划时间，不得说成已经开始或尚未开始；
 * - 资料只说计划/打算 → 要求区分“计划”与“已经开始”；
 * - 资料没有给出具体时间 → 说明资料未提供具体时间，同时回答明确写到的部分。
 */
export function buildTimeGroundingHint(question: string, sourceText: string): string | null {
  const q = (question ?? '').trim();
  if (!q) return null;
  const analysis = analyzeTimeGrounding(q, sourceText);
  if (analysis.questionKind === 'none') return null;

  if (analysis.questionKind === 'status') {
    if (analysis.actualStart) {
      const ongoingNote = analysis.ongoing ? '或“目前正在学习”' : '';
      const dateNote = analysis.linkedDates.length
        ? `（资料写到的实际开始时间：${dateList(analysis.linkedDates)}）`
        : '';
      return `资料已明确说明实际是否已经开始（如“已经开始”${ongoingNote}）${dateNote}，请按资料原文回答，不要否认或改成其他状态。`;
    }
    if (analysis.futurePlan) {
      const plannedNote = analysis.plannedDates.length ? `（计划时间${dateList(analysis.plannedDates)}）` : '';
      return `资料只记录了未来的计划/安排${plannedNote}，但没有提供实际是否已经开始的证据；回答必须区分“计划”与“已经发生”，不得把计划说成已经开始，也不得仅凭计划时间断言尚未开始，应说明资料只提供了计划、无法确认实际状态。`;
    }
    if (analysis.planOnly) {
      const plannedNote = analysis.plannedDates.length
        ? `（资料记录的计划时间${dateList(analysis.plannedDates)}，但未确认实际执行状态）`
        : '';
      return `资料只提到计划/打算/安排${plannedNote}，没有说明已经开始；回答必须区分“计划”与“已经发生”，不得把计划说成已经开始，不得仅凭计划断言尚未开始，并说明资料未说明实际是否已开始。`;
    }
    return '资料中没有关于该事件的明确开始记录，无法确认是否已经开始；不得回答已经开始，应说明资料未提供相关信息。';
  }

  if (analysis.linkedDates.length) {
    const planNote = analysis.plannedDates.length
      ? `（资料中的计划时间${dateList(analysis.plannedDates)}只能作为计划表述，不得说成已经开始。）`
      : '';
    return `资料明确写到了与目标事件直接相关的具体时间${dateList(analysis.linkedDates)}：请按原文回答这个时间，不得判为资料不足，也不要改成其他日期。${planNote}`;
  }
  if (analysis.plannedDates.length) {
    return `资料明确写到了与目标事件相关的计划/安排时间${dateList(analysis.plannedDates)}：请按原文回答这个时间，不得判为资料不足，同时说明这是资料记录的计划或安排，不得说成已经开始或已经发生。`;
  }
  return '资料没有提供具体开始时间/日期：只能回答资料明确写到的安排或事实，并直接说明资料没有提供具体时间；不得把资料中的时间词改写成其他节假日或具体日期（如把“寒假”写成“元旦/元旦假期”），不得补充资料中不存在的节假日或具体日期，也不要因此把整题拒答。';
}
