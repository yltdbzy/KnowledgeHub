/**
 * 回答前证据判断 + 回答后定义句检查（纯函数：不联网、不调用模型、不读写数据库）。
 *
 * 规则：
 * - 定义/解释类问题先确认“本次实际传给模型的资料”里确有该概念的定义或解释，否则直接拒答；
 * - 模型回答里若出现“资料里没有定义证据”的定义句，整段替换为拒答；
 * - 证据范围仅限本次检索返回并传给模型的 context（buildModelSourceText 的产物），不读取其它文章。
 *
 * 局限：来源定义句与答案定义句都只识别“概念名位于句首”的句式（允许概念后紧跟括号补充）；
 * 带前置连接词（如“此外，MySQL 是一种……”）或跨句定义当前不识别，属有意保守取舍。
 */
import { stripMarkdown } from '@/lib/retrieval';

export interface ModelSourceDoc {
  title: string;
  author_name?: string | null;
  summary?: string | null;
  content?: string | null;
}

/** 与 askKnowledge 传给模型的 context 完全一致的资料文本（单一来源，避免两处格式漂移） */
export function buildModelSourceText(docs: ModelSourceDoc[]): string {
  return docs
    .map(
      (doc, index) =>
        `[${index + 1}] 标题：${doc.title}\n作者：${doc.author_name || '佚名'}\n摘要：${doc.summary ?? ''}\n正文：${stripMarkdown(doc.content ?? '').slice(0, 1200)}`,
    )
    .join('\n\n');
}

/** 去掉 context 的结构前缀（[n] 标题：/作者：/摘要：/正文：），保留字段内容；纯文本输入不受影响 */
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

// 中英文句末符号都切句；英文句点仅在空白/结尾处切分，避免切坏小数与网址
const SENTENCE_SPLIT = /[。！？；!?;\n]+|\.(?=\s|$)/;

function splitSentences(text: string): string[] {
  return text
    .split(SENTENCE_SPLIT)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function stripTrailingPunctuation(text: string): string {
  return text.replace(/[。.!！?？;；,，]+$/g, '').trim();
}

const BAD_PREDICATE_START =
  /^(?:作者|他们|她们|我们|他|她|它|我|你|这|那|的|在|由|为了|因为|很|不|没|也|还|就|都|只|曾|以前|过去|计划|打算|决定|想|希望|认为|觉得)/;
const BAD_PREDICATE_CUE =
  /值得|应该|需要|计划|打算|决定|希望|想学|接触|学过|以前|过去|内容|方向|目标|选择|安排|喜欢|重要|推荐|建议|注意|详见|链接|视频|笔记|领域|热门|主流|常用|流行/;
const DEFINITION_SUFFIX =
  /(?:系统|软件|语言|数据库|操作系统|缩写|简称|全称|概念|术语|协议|框架|模型|算法|标准|平台|设备|学科|工具|方法|技术|程序|服务|组件|接口|格式|体系|理论|自动化|引擎|容器|应用|芯片|电路|网络|硬件|库)$/;
const LATIN_NAME = /^[A-Za-z][A-Za-z0-9 .()+/#-]{1,39}$/;

// `指` 排除 “指向/指出/指导/指数/指标/指南/指挥” 等非定义用法
const COPULA_PATTERN =
  /^(是指|指的是|定义为|全称为|全称是|全称|简称|称为|又称|属于|是|指(?!向|出|导|数|标|南|挥)|即)\s*(.+)$/;
const LEADING_DEFINITION_VERB =
  /^(是指|指的是|指(?!向|出|导|数|标|南|挥)|定义为|称为|又称|全称(?:是|为)?|简称)\s*(.+)$/;

const STRONG_COPULAS = new Set(['是指', '指的是', '指', '即', '定义为']);
const NAME_COPULAS = new Set(['简称', '全称', '全称是', '全称为']);
const TERM_COPULAS = new Set(['称为', '又称']);

function matchCopula(text: string): { copula: string; predicate: string } | null {
  const matched = text.match(COPULA_PATTERN);
  if (!matched) return null;
  return { copula: matched[1], predicate: matched[2].trim() };
}

function stripParentheticals(text: string): string {
  return text.replace(/[（(][^）)]{0,80}[）)]/g, '').trim();
}

function normalizePredicateText(predicate: string): string {
  const firstClause = predicate.split(/[，,;；]/)[0]?.trim() ?? '';
  return stripTrailingPunctuation(stripParentheticals(firstClause)).trim();
}

/**
 * 统一的谓语定义性判断：所有谓语都必须满足明确的定义/解释条件。
 * - `属于` 只表归类/关联，一律不算定义证据；
 * - `是 / 是指 / 指的是 / 指 / 即 / 定义为 / 称为 / 又称` 必须带定义性名词结构（后缀）且排除归属/评价/计划词；
 * - `简称 / 全称` 必须给出明确名称（中文定义性后缀或英文名称）。
 */
function copulaPredicateIsDefinitional(copula: string, predicate: string): boolean {
  if (copula === '属于') return false;
  const target = normalizePredicateText(predicate);
  if (!target || target.length < 2) return false;
  if (BAD_PREDICATE_START.test(target) || BAD_PREDICATE_CUE.test(target)) return false;

  if (copula === '是') return DEFINITION_SUFFIX.test(target);
  if (STRONG_COPULAS.has(copula)) return DEFINITION_SUFFIX.test(target) || LATIN_NAME.test(target);
  if (TERM_COPULAS.has(copula)) return DEFINITION_SUFFIX.test(target) || LATIN_NAME.test(target);
  if (NAME_COPULAS.has(copula)) return DEFINITION_SUFFIX.test(target) || LATIN_NAME.test(target);
  return false;
}

/** 冒号后的解释是否为定义（X：一种…… / X：指…… / X：……的定义性解释；普通分类、计划、评价不算） */
function explanationIsDefinitional(explanation: string): boolean {
  const text = stripTrailingPunctuation(explanation).trim();
  if (!text || text.length < 2) return false;
  if (BAD_PREDICATE_START.test(text) || BAD_PREDICATE_CUE.test(text)) return false;

  const clauses = text
    .split(/[，,;；]/)
    .map((clause) => clause.trim())
    .filter(Boolean);
  const firstClause = stripTrailingPunctuation(stripParentheticals(clauses[0] ?? ''));
  if (!firstClause || firstClause.length < 2) return false;
  if (BAD_PREDICATE_START.test(firstClause) || BAD_PREDICATE_CUE.test(firstClause)) return false;

  const leading = text.match(LEADING_DEFINITION_VERB);
  if (leading) return copulaPredicateIsDefinitional(leading[1], leading[2]);

  if (DEFINITION_SUFFIX.test(firstClause)) return true;
  for (const clause of clauses) {
    const copula = matchCopula(clause);
    if (copula && copulaPredicateIsDefinitional(copula.copula, copula.predicate)) return true;
  }
  return false;
}

/** 句子是否以 concept 开头并给出其定义（支持“X 是/是指/指/… ”与“X：……”两种定义格式） */
function sentenceDefinesConcept(rawSentence: string, concept: string): boolean {
  const sentence = rawSentence
    .trim()
    .replace(/^["'“”‘’「」『』]+/, '')
    .trim();
  if (!sentence || !concept) return false;

  const lowerSentence = sentence.toLowerCase();
  const lowerConcept = concept.toLowerCase();
  if (!lowerSentence.startsWith(lowerConcept)) return false;
  const nextChar = sentence.charAt(concept.length);
  if (/[A-Za-z0-9_]/.test(nextChar) && /[A-Za-z0-9_]$/.test(concept)) return false;

  let rest = sentence.slice(concept.length).trim();
  rest = rest.replace(/^[（(][^）)]{0,60}[）)]\s*/, '').trim();
  rest = rest.replace(/^[，,]\s*/, '');
  if (!rest) return false;

  if (/^[:：]/.test(rest)) return explanationIsDefinitional(rest.slice(1));

  const copula = matchCopula(rest);
  if (!copula) return false;
  return copulaPredicateIsDefinitional(copula.copula, copula.predicate);
}

export interface DefinitionQuestion {
  isDefinition: boolean;
  concepts: string[];
}

const CONCEPT_REJECT = /的|是|什么|怎么|为什么|哪|谁|作者|文章|资料|原因|时候|时间|多少|几|吗|呢|吧|啊/;

function cleanConcept(raw: string): string | null {
  const concept = raw
    .replace(/^[\s「『“"'《【[（(]+/, '')
    .replace(/[\s」』”"'》】\]）)]+$/, '')
    .trim();
  if (!concept || concept.length > 24) return null;
  if (CONCEPT_REJECT.test(concept)) return null;
  return concept;
}

/**
 * 识别“定义/解释某个概念”的问法并抽出概念词。
 * 只处理明确的定义问句；抽不出干净概念词时返回 isDefinition=false（保守放行，交给模型/后置检查）。
 */
export function detectDefinitionQuestion(question: string): DefinitionQuestion {
  const text = (question ?? '').trim();
  if (!text) return { isDefinition: false, concepts: [] };
  const firstClause = text.split(/[？?。！!\n]/)[0].trim();

  const raw =
    firstClause.match(/^(?:请问)?(?:什么是|什么叫)\s*(.+)$/)?.[1] ??
    firstClause.match(/^(.+?)(?:分别)?是什么意思$/)?.[1] ??
    firstClause.match(/^(.+?)(?:分别)?是什么$/)?.[1] ??
    firstClause.match(/^(.+?)的定义(?:是什么)?$/)?.[1] ??
    firstClause.match(/^解释(?:一下)?\s*(.+)$/)?.[1] ??
    null;
  if (!raw) return { isDefinition: false, concepts: [] };

  const parts = raw.split(/\s*(?:和|与|及|以及|、|跟)\s*/).map((part) => cleanConcept(part));
  if (!parts.length || parts.some((part) => !part)) return { isDefinition: false, concepts: [] };
  return { isDefinition: true, concepts: Array.from(new Set(parts as string[])) };
}

/** 判断本次资料中是否明确给出了这些概念的定义或解释 */
export function hasDefinitionEvidence(
  concepts: string[],
  sourceText: string,
): { ok: boolean; missing: string[] } {
  const sentences = splitSentences(normalizeSourceText(sourceText));
  const missing: string[] = [];
  for (const concept of concepts) {
    const found = sentences.some((sentence) => sentenceDefinesConcept(sentence, concept));
    if (!found) missing.push(concept);
  }
  return { ok: missing.length === 0, missing };
}

export interface UnsupportedDefinition {
  sentence: string;
  subject: string;
}

const SUBJECT_PATTERN =
  /^([A-Za-z][A-Za-z0-9.+#_-]{0,23}|[\u4e00-\u9fa5][\u4e00-\u9fa5A-Za-z0-9.+#_-]{0,11})(?=\s*(?:[（(][^）)]{0,40}[）)])?\s*(?:[:：]|是指|指的是|定义为|全称为|全称是|全称|简称|称为|又称|属于|是|指(?!向|出|导|数|标|南|挥)|即))/;
const PRONOUN_SUBJECT = /^(?:它|他|她|它们|他们|她们|我们|这|那|该|其|此|本文|文章|资料|作者|上述|上面|这种|这个|那个|这样|这些|那些)$/;

function extractDefinitionSubject(sentence: string): string | null {
  const text = sentence
    .trim()
    .replace(/^["'“”‘’「」『』]+/, '')
    .trim();
  const matched = text.match(SUBJECT_PATTERN);
  if (!matched) return null;
  const subject = matched[1].trim();
  if (PRONOUN_SUBJECT.test(subject)) return null;
  return subject;
}

/**
 * 在模型回答里找出“定义句式、但本次资料中没有对应定义证据”的句子。
 * 只匹配句首定义句（“X 是一种…… / X 是指…… / X 是……的缩写 / X：……”），
 * 像“羽毛球是他与同学相处的一座桥梁”“作者是……”这类归属/评价句不会被命中。
 */
export function findUnsupportedDefinitionSentences(
  answer: string,
  sourceText: string,
): UnsupportedDefinition[] {
  const sentences = splitSentences(answer.replace(/\r\n?/g, '\n'));
  const normalizedSource = normalizeSourceText(sourceText);
  const unsupported: UnsupportedDefinition[] = [];
  for (const sentence of sentences) {
    const subject = extractDefinitionSubject(sentence);
    if (!subject) continue;
    if (!sentenceDefinesConcept(sentence, subject)) continue;
    if (!hasDefinitionEvidence([subject], normalizedSource).ok) {
      unsupported.push({ sentence, subject });
    }
  }
  return unsupported;
}
