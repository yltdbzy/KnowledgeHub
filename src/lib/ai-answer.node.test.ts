import { describe, expect, it } from 'vitest';
import {
  buildAnswerNotice,
  classifyRefusal,
  findPossibleMisattributions,
  isInsufficientAnswer,
  resolveRefusalKind,
  sanitizeCitations,
} from './ai-answer';

describe('sanitizeCitations', () => {
  it('保留范围内的编号', () => {
    const result = sanitizeCitations('结论 [1]，依据 [2]。', 3);
    expect(result.valid).toBe(2);
    expect(result.removed).toBe(0);
    expect(result.text).toContain('[1]');
    expect(result.text).toContain('[2]');
  });

  it('删除越界编号并计数', () => {
    const result = sanitizeCitations('结论 [1]，臆造 [7]。', 2);
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(1);
    expect(result.text).not.toContain('[7]');
  });

  it('没有来源时 [1] 也算越界', () => {
    const result = sanitizeCitations('随便引用 [1]。', 0);
    expect(result.valid).toBe(0);
    expect(result.removed).toBe(1);
    expect(result.text).toBe('随便引用。');
  });

  it('清理多余空行与连续空格', () => {
    const result = sanitizeCitations('第一行 [1]  \n\n\n\n第二行', 1);
    expect(result.text).toBe('第一行 [1]\n\n第二行');
  });

  it('[编号] 占位符被清理并计入 removed', () => {
    const result = sanitizeCitations('资料中没有提供相关信息 [编号]。', 3);
    expect(result.text).toBe('资料中没有提供相关信息。');
    expect(result.valid).toBe(0);
    expect(result.removed).toBe(1);
  });

  it('[编号：1] 与 [编号:2] 正确归一化', () => {
    const fullWidthColon = sanitizeCitations('结论 [编号：1]。', 1);
    expect(fullWidthColon.text).toBe('结论 [1]。');
    expect(fullWidthColon.valid).toBe(1);
    expect(fullWidthColon.removed).toBe(0);

    const asciiColon = sanitizeCitations('结论 [编号:2]。', 2);
    expect(asciiColon.text).toBe('结论 [2]。');
    expect(asciiColon.valid).toBe(1);
    expect(asciiColon.removed).toBe(0);
  });

  it('q22：[编号：1] 归一后引用位置正确且指向唯一来源', () => {
    // 基线 q22 原句与来源数：模型答“作者决定寒假学Java [编号：1]。”，返回来源 1 篇
    const sourceCount = 1;
    const result = sanitizeCitations('作者决定寒假学Java [编号：1]。', sourceCount);
    expect(result.text).toBe('作者决定寒假学Java [1]。');
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(0);
    expect(result.text.indexOf('[1]')).toBe('作者决定寒假学Java '.length);
    const cited = Array.from(result.text.matchAll(/\[(\d+)\]/g), (match) => Number(match[1]));
    expect(cited).toEqual([1]);
    expect(cited.every((n) => n >= 1 && n <= sourceCount)).toBe(true);
  });

  it('[1、2] 与 [1,2] 正确拆分为独立引用', () => {
    const enumerationComma = sanitizeCitations('依据 [1、2]。', 3);
    expect(enumerationComma.text).toBe('依据 [1][2]。');
    expect(enumerationComma.valid).toBe(2);
    expect(enumerationComma.removed).toBe(0);

    const asciiComma = sanitizeCitations('依据 [1,2]。', 2);
    expect(asciiComma.text).toBe('依据 [1][2]。');
    expect(asciiComma.valid).toBe(2);
    expect(asciiComma.removed).toBe(0);
  });

  it('成组引用中的越界成员被清理并计数', () => {
    const result = sanitizeCitations('依据 [1、9]。', 2);
    expect(result.text).toBe('依据 [1]。');
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(1);
  });

  it('全角编号 ［2］ 归一化后保留', () => {
    const result = sanitizeCitations('见 ［2］。', 2);
    expect(result.text).toBe('见 [2]。');
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(0);
  });

  it('无依据推断句的引用被清理，邻句正常引用保留（句号边界）', () => {
    const result = sanitizeCitations(
      '资料中没有直接提及 MySQL 和 Linux 的定义，可以推断它们是技术栈 [1]。作者计划学习两门课 [2]。',
      3,
    );
    expect(result.text).not.toContain('[1]');
    expect(result.text).toContain('[2]');
    expect(result.text).toBe(
      '资料中没有直接提及 MySQL 和 Linux 的定义，可以推断它们是技术栈。作者计划学习两门课 [2]。',
    );
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(1);
  });

  it('分号边界：只清理无依据分句所在句，不影响下一句', () => {
    const result = sanitizeCitations('资料没有提到具体原因 [1]；作者计划学习两门课 [2]。', 3);
    expect(result.text).toBe('资料没有提到具体原因；作者计划学习两门课 [2]。');
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(1);
  });

  it('问号边界：只清理无依据句，不影响下一句', () => {
    const result = sanitizeCitations('为什么复读？资料中没有提及原因 [1]。作者计划学习两门课 [2]。', 3);
    expect(result.text).toBe('为什么复读？资料中没有提及原因。作者计划学习两门课 [2]。');
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(1);
  });

  it('换行边界：只清理无依据句，不影响下一行', () => {
    const result = sanitizeCitations('资料没有提及定义 [1]\n作者计划学习两门课 [2]。', 3);
    expect(result.text).toBe('资料没有提及定义\n作者计划学习两门课 [2]。');
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(1);
  });

  it('“资料中没有相关内容/信息”等拒答句里的合法编号也会被清理', () => {
    for (const sentence of [
      '资料中没有相关内容 [1]。',
      '资料中没有相关信息 [1]。',
      '资料里没有相关内容 [1]。',
      '资料里没有相关信息 [1]。',
    ]) {
      const result = sanitizeCitations(sentence, 2);
      expect(result.text, sentence).toBe(sentence.replace(' [1]', ''));
      expect(result.text, sentence).not.toContain('[1]');
      expect(result.valid, sentence).toBe(0);
      expect(result.removed, sentence).toBe(1);
    }
  });

  it('“资料中没有相关内容”拒答句后的相邻正常句子引用不受影响', () => {
    const result = sanitizeCitations(
      '资料中没有相关内容 [1]。作者决定寒假学Java [2]。\n资料里没有相关信息 [1]；作者计划学习两门课 [3]。',
      3,
    );
    expect(result.text).not.toContain('[1]');
    expect(result.text).toBe(
      '资料中没有相关内容。作者决定寒假学Java [2]。\n资料里没有相关信息；作者计划学习两门课 [3]。',
    );
    expect(result.valid).toBe(2);
    expect(result.removed).toBe(2);
  });

  it('正常合法引用不受影响', () => {
    const result = sanitizeCitations('结论 [1]，依据 [2]，补充 [3]。', 3);
    expect(result.text).toBe('结论 [1]，依据 [2]，补充 [3]。');
    expect(result.valid).toBe(3);
    expect(result.removed).toBe(0);
  });

  it('q11 型：[1]、[2] 被清理后不残留悬挂顿号', () => {
    const result = sanitizeCitations('资料中没有提供相关信息 [1]、[2]。', 2);
    expect(result.text).toBe('资料中没有提供相关信息。');
    expect(result.valid).toBe(0);
    expect(result.removed).toBe(2);
  });

  it('引用清理后的标点：句中逗号保留，句末悬挂逗号/顿号清理，正常列举不受影响', () => {
    const keptComma = sanitizeCitations('资料中没有提及原因 [1]，无法确认 [2]。', 2);
    expect(keptComma.text).toBe('资料中没有提及原因，无法确认。');
    expect(keptComma.valid).toBe(0);
    expect(keptComma.removed).toBe(2);

    const normalList = sanitizeCitations('苹果、香蕉和橙子。', 2);
    expect(normalList.text).toBe('苹果、香蕉和橙子。');
    expect(normalList.valid).toBe(0);
    expect(normalList.removed).toBe(0);

    const repeated = sanitizeCitations('资料中没有提供相关信息 [1]、、[2]。', 2);
    expect(repeated.text).toBe('资料中没有提供相关信息。');
    expect(repeated.valid).toBe(0);
    expect(repeated.removed).toBe(2);
  });

  it('英文句点边界：只清理无依据句，不影响下一句', () => {
    const result = sanitizeCitations('资料中没有提及原因 [1]. 作者计划学习两门课 [2].', 2);
    expect(result.text).toBe('资料中没有提及原因. 作者计划学习两门课 [2].');
    expect(result.valid).toBe(1);
    expect(result.removed).toBe(1);
  });
});

describe('isInsufficientAnswer', () => {
  it('识别拒答式回答', () => {
    expect(isInsufficientAnswer('资料中没有提供相关信息。')).toBe(true);
    expect(isInsufficientAnswer('资料中没有提供关于EDA的定义或其在芯片设计中的作用的具体信息。')).toBe(true);
    expect(isInsufficientAnswer('资料中没有提供作者复读的具体原因。')).toBe(true);
    expect(isInsufficientAnswer('抱歉，资料中没有提供相关信息。')).toBe(true);
    expect(isInsufficientAnswer('资料中只提到作者感觉EDA和物理两个考试都特别难考。')).toBe(true);
  });

  it('正常回答中即使后半句补充资料不足，也不当作整段拒答', () => {
    expect(isInsufficientAnswer('作者决定寒假学Java [1]。')).toBe(false);
    expect(
      isInsufficientAnswer(
        '作者计划在寒假学习Java。资料中没有提供具体的寒假开始时间，因此无法确定作者应该从什么时候开始学习Java。',
      ),
    ).toBe(false);
  });
});

describe('classifyRefusal', () => {
  it('区分资料不足拒答 / 外部实时能力不足拒答 / 非拒答', () => {
    expect(classifyRefusal('资料中没有提供相关信息。')).toBe('insufficient');
    expect(classifyRefusal('抱歉，我无法提供实时天气信息。')).toBe('capability');
    expect(classifyRefusal('我无法获取最新的天气信息。')).toBe('capability');
    expect(classifyRefusal('作者决定寒假学Java [1]。')).toBe('none');
  });

  it('外部实时拒答不算资料不足拒答', () => {
    expect(isInsufficientAnswer('抱歉，我无法提供实时天气信息。')).toBe(false);
  });
});

describe('resolveRefusalKind', () => {
  it('外部实时问题拒答统一归为 capability', () => {
    expect(resolveRefusalKind('资料中没有提供相关信息。', { externalRealtime: true })).toBe('capability');
    expect(resolveRefusalKind('抱歉，我无法提供实时天气信息。', { externalRealtime: true })).toBe('capability');
  });

  it('普通资料不足仍为 insufficient，正常回答为 none', () => {
    expect(resolveRefusalKind('资料中没有提供相关信息。')).toBe('insufficient');
    expect(resolveRefusalKind('资料中没有提供相关信息。', { externalRealtime: false })).toBe('insufficient');
    expect(resolveRefusalKind('作者决定寒假学习Java [1]。', { externalRealtime: true })).toBe('none');
  });
});

describe('buildAnswerNotice', () => {
  const base = { sourceCount: 2, model: 'glm-4-flash', removed: 0, valid: 0, insufficient: false, replaced: false };

  it('后置检查整段替换：只返回替换说明', () => {
    const notice = buildAnswerNotice({ ...base, removed: 3, valid: 0, insufficient: true, replaced: true });
    expect(notice).toBe('模型回答包含资料中没有提供的定义或解释，已替换为资料不足说明。');
  });

  it('正常合法引用：只保留基础文案', () => {
    const notice = buildAnswerNotice({ ...base, valid: 1 });
    expect(notice).toBe('回答基于检索到的 2 篇资料，由 glm-4-flash 生成，请以原文为准。');
  });

  it('非拒答且未标注引用：提示没有标注引用编号', () => {
    const notice = buildAnswerNotice({ ...base });
    expect(notice).toBe(
      '回答基于检索到的 2 篇资料，由 glm-4-flash 生成，请以原文为准。模型没有标注引用编号，请对照下方来源自行核对。',
    );
  });

  it('引用被清理后 valid=0：不再提示“模型没有标注引用编号”', () => {
    const notice = buildAnswerNotice({ ...base, removed: 1, valid: 0 });
    expect(notice).toBe(
      '回答基于检索到的 2 篇资料，由 glm-4-flash 生成，请以原文为准。已清理 1 处无效引用编号。',
    );
    expect(notice).not.toContain('模型没有标注引用编号');
  });

  it('拒答且无引用：不提示“模型没有标注引用编号”', () => {
    const notice = buildAnswerNotice({ ...base, insufficient: true });
    expect(notice).toBe(
      '回答基于检索到的 2 篇资料，由 glm-4-flash 生成，请以原文为准。资料中没有提供该问题所需的信息，模型已拒答。',
    );
    expect(notice).not.toContain('模型没有标注引用编号');
  });

  it('拒答且引用被清理：同时显示清理数量与拒答说明，不显示无引用提示', () => {
    const notice = buildAnswerNotice({ ...base, removed: 1, valid: 0, insufficient: true });
    expect(notice).toBe(
      '回答基于检索到的 2 篇资料，由 glm-4-flash 生成，请以原文为准。已清理 1 处无效引用编号。资料中没有提供该问题所需的信息，模型已拒答。',
    );
    expect(notice).not.toContain('模型没有标注引用编号');
  });

  it('外部实时信息拒答：使用独立文案，不提示“模型没有标注引用编号”', () => {
    const notice = buildAnswerNotice({ ...base, capabilityRefusal: true });
    expect(notice).toBe(
      '回答基于检索到的 2 篇资料，由 glm-4-flash 生成，请以原文为准。该问题需要外部实时信息，模型无法提供，已拒答。',
    );
    expect(notice).not.toContain('模型没有标注引用编号');
    expect(notice).not.toContain('资料中没有提供该问题所需的信息');
  });

  it('外部实时信息拒答且引用被清理：不误报无引用提示', () => {
    const notice = buildAnswerNotice({ ...base, removed: 1, valid: 0, capabilityRefusal: true });
    expect(notice).toBe(
      '回答基于检索到的 2 篇资料，由 glm-4-flash 生成，请以原文为准。已清理 1 处无效引用编号。该问题需要外部实时信息，模型无法提供，已拒答。',
    );
    expect(notice).not.toContain('模型没有标注引用编号');
  });
});

describe('findPossibleMisattributions', () => {
  const SOURCES = [
    '我的自传 我叫xxx，是一名大一新生。我喜欢打羽毛球，它让我舒缓压力。',
    '第一次 我一个大二学生只花费一天左右的时间便可以弄出来。',
    '元旦临近，期末压力来袭。今天是2026年12月29号。EDA和物理两个考试特别难考。',
  ];

  it('q19 真实误标：识别资料[3]断言无字面依据，同时不误报资料[1][2]', () => {
    const answer =
      '资料[1]中提到作者是一名大一新生，资料[2]中作者提到自己是大二学生，资料[3]中也提到作者是大一新生，并回顾了自己大一的自传。';
    expect(findPossibleMisattributions(answer, SOURCES)).toEqual([{ sourceIndex: 3, claim: '作者是大一新生' }]);
  });

  it('合法直接归属不标记', () => {
    const answer =
      '资料[1]中提到作者喜欢羽毛球 [1]，资料[2]中作者提到自己是大二学生 [2]，资料[3]中提到考试有EDA和物理 [3]。';
    expect(findPossibleMisattributions(answer, SOURCES)).toEqual([]);
  });

  it('不是“资料[n]提到…”的普通引用句不进入检查', () => {
    expect(findPossibleMisattributions('作者决定寒假学Java [1]。', SOURCES)).toEqual([]);
  });

  it('同义改写零字面交集时会给出保守提示（仅 notice 层，不改正文）', () => {
    expect(findPossibleMisattributions('资料[1]中提到作者靠挥拍类活动放松身心。', SOURCES)).toEqual([
      { sourceIndex: 1, claim: '作者靠挥拍类活动放松身心' },
    ]);
  });

  it('阈值 50%：真实 q19 来源只含“大一”（1/5=20%）仍低于阈值 → 提示', () => {
    const sources = [
      SOURCES[0],
      SOURCES[1],
      '今天是2026年12月29号。今天回顾了一下大一写的自传，发现其实自己做的也还是符合预期的。大一认真学习，大二打比赛。还有EDA和物理两个考试了。',
    ];
    expect(findPossibleMisattributions('资料[3]中也提到作者是大一新生，并计划在寒假学习Java。', sources)).toEqual([
      { sourceIndex: 3, claim: '作者是大一新生' },
    ]);
  });

  it('阈值 50%：换实体但共享通用词（考上清华大学 vs 广东工业大学，2/6=33%）→ 提示', () => {
    const sources = ['我复读了一年，考上了广东工业大学。'];
    expect(findPossibleMisattributions('资料[1]中提到作者考上了清华大学。', sources)).toEqual([
      { sourceIndex: 1, claim: '作者考上了清华大学' },
    ]);
  });
});
