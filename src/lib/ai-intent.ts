/**
 * 提问意图识别（纯函数：不联网、不调用模型、不读写存储）。
 *
 * 分类：
 * - knowledge：带知识库语境的问题（文章标题《…》、作者、笔记、文中等），一律放行；
 * - creative：创作类请求（写诗、写小说等），本轮唯一会拦截的类型；
 * - external_realtime：天气、实时新闻/行情等外部实时信息，只分类、本轮不拦截；
 * - other：其余请求（如推荐教材等通用问题），本轮不拦截。
 *
 * 说明：本轮只拦截创作类请求；external_realtime / other 仍走原有检索流程，
 * 不代表这些“资料外”问题已被解决。
 */
export type AskIntentKind = 'knowledge' | 'creative' | 'external_realtime' | 'other';

export interface AskIntent {
  kind: AskIntentKind;
  blocked: boolean;
  notice?: string;
}

export const CREATIVE_REQUEST_NOTICE =
  '这是一个创作类请求。知识库问答只根据已发布文章回答，不负责写诗、写故事等创作；请换一个与文章内容相关的问题。';

// 知识库语境：带文章标题或“作者/文章/笔记/文中”等指向的，一律视作知识库问题放行
const KNOWLEDGE_ANCHORS: RegExp[] = [
  /《[^》]+》/,
  /文章|文中|正文|原文|作者|笔记|知识库|摘要|标题|这篇|那篇|段落/,
];

// 外部实时信息：天气类本身即实时；新闻/行情/比分等需叠加时间线索
const WEATHER_TOPIC = /天气|气温|降雨|下雨|下雪|台风|空气质量|雾霾/;
const REALTIME_TOPIC = /股价|汇率|油价|金价|比分|赛况|航班|热搜|新闻|疫情/;
const TIME_CUE = /今天|今日|现在|目前|最新|实时|刚才|此刻|今晚|明天/;

// 创作请求：请求语气 + 创作动词 + 创作成品词（或“动词 + 数量词 + 成品词”的明确祈使）
const REQUEST_CUE = /帮我|帮忙|请|给我|替我|为我|麻烦|能不能|可不可以|可以/;
const CREATIVE_VERB_SRC = '写|作|创作|编写|编|生成|拟';
const CREATIVE_ARTIFACT_SRC =
  '诗歌|诗|绝句|歌词|小说|故事|作文|散文|段子|笑话|对联|祝福语|演讲稿|广告词|文案|剧本|rap';
const CREATIVE_VERB = new RegExp(CREATIVE_VERB_SRC);
const CREATIVE_ARTIFACT = new RegExp(CREATIVE_ARTIFACT_SRC, 'i');
const IMPERATIVE_CREATION = new RegExp(
  `(?:${CREATIVE_VERB_SRC})(?:一首|一篇|一个|一段|一副|一句|首|篇|个|段|副|句)[^。！？?!]{0,16}?(?:${CREATIVE_ARTIFACT_SRC})`,
  'i',
);

// 学习型问法（问写法/含义，而不是让模型产出成品）
const STUDY_QUESTION = /怎么|如何|有哪些|技巧|方法|步骤|含义|是什么意思|什么是/;

function hasKnowledgeAnchor(question: string): boolean {
  return KNOWLEDGE_ANCHORS.some((pattern) => pattern.test(question));
}

function isExternalRealtime(question: string): boolean {
  if (WEATHER_TOPIC.test(question)) return true;
  return REALTIME_TOPIC.test(question) && TIME_CUE.test(question);
}

function isCreativeRequest(question: string): boolean {
  if (STUDY_QUESTION.test(question)) return false;
  if (!CREATIVE_VERB.test(question) || !CREATIVE_ARTIFACT.test(question)) return false;
  return REQUEST_CUE.test(question) || IMPERATIVE_CREATION.test(question);
}

export function detectAskIntent(question: string): AskIntent {
  const text = (question ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return { kind: 'other', blocked: false };

  if (hasKnowledgeAnchor(text)) return { kind: 'knowledge', blocked: false };
  if (isCreativeRequest(text)) return { kind: 'creative', blocked: true, notice: CREATIVE_REQUEST_NOTICE };
  if (isExternalRealtime(text)) return { kind: 'external_realtime', blocked: false };
  return { kind: 'other', blocked: false };
}
