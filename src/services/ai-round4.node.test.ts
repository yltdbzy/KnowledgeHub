import { describe, expect, it } from 'vitest';
import { buildTimeGroundingHint } from '@/services/ai';
import { analyzeTimeGrounding } from '@/lib/ai-time-grounding';

const Q_WHEN_JAVA = '作者什么时候开始学习 Java？';
const Q_STATUS_JAVA = '作者是否已经开始学习 Java？';

describe('round4 时间证据关联判断（离线）', () => {
  it('测试1：无关日期不得误用（参加活动日期 ≠ Java 学习开始日期）', () => {
    const source = '作者在2025年12月20日参加活动，计划寒假学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.questionKind).toBe('when');
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);
    expect(analysis.hasTargetEvidence).toBe(true);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('2025年12月20日');
  });

  it('测试2：与目标事件明确关联的日期应正常回答', () => {
    const source = '作者从2026年1月5日开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual(['2026年1月5日']);
    expect(analysis.plannedDates).toEqual([]);
    expect(analysis.actualStart).toBe(true);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('“2026年1月5日”');
    expect(hint).toContain('不得判为资料不足');
    expect(hint).not.toContain('资料没有提供具体开始时间/日期');
  });

  it('测试3：日期属于其他事件时不得使用', () => {
    const source = '作者2026年1月5日参加比赛，计划寒假学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('2026年1月5日');
  });

  it('测试4：明确实际开始（已经开始）允许回答已经开始', () => {
    const source = '作者已经开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.questionKind).toBe('status');
    expect(analysis.actualStart).toBe(true);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('资料已明确说明实际是否已经开始');
  });

  it('测试5：没有“已经”二字的实际开始表达（从1月5日开始学习）也识别为实际开始', () => {
    const source = '作者从1月5日开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(true);
    expect(analysis.linkedDates).toEqual(['1月5日']);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('资料已明确说明实际是否已经开始');
    expect(hint).not.toContain('资料只提到计划/打算/安排');
  });

  it('测试6：只有计划时不能回答已经开始', () => {
    const source = '作者计划寒假学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.planOnly).toBe(true);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('没有说明已经开始');
    expect(hint).toContain('不得把计划说成已经开始');
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试7：未来计划（准备从2027年1月5日开始）不得当成已经开始', () => {
    const source = '作者准备从2027年1月5日开始学习 Java。';
    const analysis = analyzeTimeGrounding('作者已经开始学习 Java 了吗？', source);
    expect(analysis.questionKind).toBe('status');
    expect(analysis.actualStart).toBe(false);
    expect(analysis.futurePlan).toBe(true);
    expect(analysis.plannedDates).toEqual(['2027年1月5日']);

    const hint = buildTimeGroundingHint('作者已经开始学习 Java 了吗？', source)!;
    expect(hint).toContain('未来的计划/安排');
    expect(hint).toContain('尚未开始');
    expect(hint).toContain('不得把计划说成已经开始');
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试8：目前正在学习识别为已经开始', () => {
    const source = '作者目前正在学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(true);
    expect(analysis.ongoing).toBe(true);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('资料已明确说明实际是否已经开始');
    expect(hint).toContain('目前正在学习');
  });

  it('测试9：明确计划日期（计划从2027年1月5日开始）允许回答计划时间但不能说已开始', () => {
    const source = '作者计划从2027年1月5日开始学习 Java。';
    const question = '作者计划什么时候开始学习 Java？';
    const analysis = analyzeTimeGrounding(question, source);
    expect(analysis.questionKind).toBe('when');
    expect(analysis.asksPlan).toBe(true);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual(['2027年1月5日']);
    expect(analysis.actualStart).toBe(false);
    // 最终轮 P0-4：不把“计划词 + 日期”自动标记为未来计划（原断言 futurePlan=true 随语义修正为 false）
    expect(analysis.futurePlan).toBe(false);

    const hint = buildTimeGroundingHint(question, source)!;
    expect(hint).toContain('“2027年1月5日”');
    expect(hint).toContain('不得判为资料不足');
    expect(hint).toContain('计划或安排');
    expect(hint).toContain('不得说成已经开始');
  });

  it('测试10：普通问题（作者决定寒假学习什么？）不受时间约束影响', () => {
    const source = '作者决定寒假学习 Java。';
    const question = '作者决定寒假学习什么？';
    const analysis = analyzeTimeGrounding(question, source);
    expect(analysis.questionKind).toBe('none');
    expect(buildTimeGroundingHint(question, source)).toBeNull();
  });

  it('测试11：多个其他事件日期不能串用为 Java 学习日期', () => {
    const source = '作者1月5日参加考试，2月10日参加比赛，计划寒假学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('1月5日');
    expect(hint).not.toContain('2月10日');
  });

  it('测试12：学习开始日期与其他日期并存时只取与学习关联的日期', () => {
    const source = '作者1月5日参加考试，从1月8日开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual(['1月8日']);
    expect(analysis.actualStart).toBe(true);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('“1月8日”');
    expect(hint).toContain('不得判为资料不足');
    expect(hint).not.toContain('1月5日');
  });

  it('测试13（第五轮反例1）：日期仅与目标事件共现（讨论学习）不作为开始时间', () => {
    const source = '作者1月5日讨论了学习 Java，之后计划开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);
    expect(analysis.actualStart).toBe(false);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('1月5日');
    expect(hint).not.toContain('资料明确写到了');
  });

  it('测试14（第五轮反例2）：其他事件日期与讨论日期均不得作为学习开始时间', () => {
    const source = '作者1月5日参加考试，2月10日讨论 Java，计划寒假学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);
    expect(analysis.actualStart).toBe(false);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('1月5日');
    expect(hint).not.toContain('2月10日');
  });

  it('测试15（第五轮问题2）：计划时间不得当成实际开始，也不得仅凭计划断言尚未开始', () => {
    const source = '作者准备从2027年1月5日开始学习 Java。';
    const analysis = analyzeTimeGrounding('作者是否已经开始学习 Java？', source);
    expect(analysis.questionKind).toBe('status');
    expect(analysis.plannedDates).toEqual(['2027年1月5日']);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.futurePlan).toBe(true);

    const hint = buildTimeGroundingHint('作者是否已经开始学习 Java？', source)!;
    expect(hint).toContain('计划时间“2027年1月5日”');
    expect(hint).toContain('没有提供实际是否已经开始的证据');
    expect(hint).toContain('不得仅凭计划时间断言尚未开始');
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');
    expect(hint).not.toContain('并说明尚未开始');
  });

  it('测试16：开始考虑学习 Java 不等于实际开始，日期不进入 linkedDates', () => {
    const source = '作者在2026年1月5日开始考虑学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('2026年1月5日');

    const status = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(status.actualStart).toBe(false);
    expect(status.ongoing).toBe(false);
    expect(buildTimeGroundingHint(Q_STATUS_JAVA, source)).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试17：已经考虑学习 Java 不算实际开始', () => {
    const source = '作者已经考虑学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);
    expect(analysis.planOnly).toBe(false);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('无法确认是否已经开始');
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试18：目前正在考虑学习 Java 不算目标动作进行中', () => {
    const source = '作者目前正在考虑学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');
    expect(hint).not.toContain('目前正在学习');
  });

  it('测试19：开始计划学习 Java 不算实际开始', () => {
    const source = '作者开始计划学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);
    expect(analysis.planOnly).toBe(true);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('不得把计划说成已经开始');
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试20：已经开始学习 Java 正确识别为实际开始', () => {
    const source = '作者已经开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(true);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('资料已明确说明实际是否已经开始');
  });

  it('测试21：目前正在学习 Java 正确识别为正在进行', () => {
    const source = '作者目前正在学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(true);
    expect(analysis.ongoing).toBe(true);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('资料已明确说明实际是否已经开始');
    expect(hint).toContain('目前正在学习');
  });

  it('测试22：讨论与真实动作并存时仍识别真实开始日期（不被整句跳过）', () => {
    const source = '作者讨论了学习 Java，并从2026年1月5日开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual(['2026年1月5日']);
    expect(analysis.actualStart).toBe(true);
    expect(analysis.plannedDates).toEqual([]);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('2026年1月5日');
    expect(hint).toContain('不得判为资料不足');
    expect(hint).not.toContain('资料没有提供具体开始时间/日期');
  });

  it('测试23：提及 Java 计划但开始学习 Python，不把 Python 的日期归给 Java', () => {
    const source = '作者提及 Java 学习计划，但从2026年1月8日开始学习 Python。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);
    expect(analysis.actualStart).toBe(false);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('2026年1月8日');
    expect(hint).not.toContain('1月8日');
  });

  it('测试24：听说别人开始学习 Java，不算作者实际开始', () => {
    const source = '作者听说别人从2026年1月5日开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('2026年1月5日');
    expect(buildTimeGroundingHint(Q_STATUS_JAVA, source)).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试25：考试日期与学习开始日期并存时仅识别1月8日', () => {
    const source = '作者1月5日参加考试，从1月8日开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual(['1月8日']);
    expect(analysis.actualStart).toBe(true);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('1月8日');
    expect(hint).toContain('不得判为资料不足');
    expect(hint).not.toContain('1月5日');
  });

  it('测试26：考试日期与计划学习日期并存时只识别2月10日为计划日期', () => {
    const source = '作者1月5日参加考试，计划2月10日开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual(['2月10日']);
    expect(analysis.actualStart).toBe(false);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('2月10日');
    expect(hint).toContain('计划或安排');
    expect(hint).toContain('不得说成已经开始');
    expect(hint).not.toContain('1月5日');
  });

  it('测试27：计划日期不按日期自动判定为未来计划或实际开始', () => {
    const source = '作者计划2025年1月5日开始学习 Java。';
    const question = '作者计划什么时候开始学习 Java？';
    const analysis = analyzeTimeGrounding(question, source);
    expect(analysis.plannedDates).toEqual(['2025年1月5日']);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.futurePlan).toBe(false);

    const hint = buildTimeGroundingHint(question, source)!;
    expect(hint).toContain('2025年1月5日');
    expect(hint).toContain('计划或安排');
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');
    expect(hint).not.toContain('未来的计划/安排');
    expect(analyzeTimeGrounding(Q_STATUS_JAVA, source).futurePlan).toBe(false);
  });

  it('测试28：计划1月5日考试同时准备学习 Java，1月5日不归属 Java', () => {
    const source = '作者计划1月5日参加考试，同时准备学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);
    expect(analysis.actualStart).toBe(false);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('1月5日');
  });

  it('测试29：计划从2027年1月5日开始学习 Java，识别计划日期且不认定实际开始', () => {
    const source = '作者计划从2027年1月5日开始学习 Java，但资料没有说明是否已经执行。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.plannedDates).toEqual(['2027年1月5日']);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.futurePlan).toBe(false);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('2027年1月5日');
    expect(hint).toContain('计划或安排');
    expect(hint).toContain('不得说成已经开始');
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');

    const statusHint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(statusHint).not.toContain('资料已明确说明实际是否已经开始');
    expect(statusHint).toContain('不得把计划说成已经开始');
    expect(statusHint).toContain('计划时间“2027年1月5日”');
    expect(statusHint).toContain('未确认实际执行状态');
    expect(statusHint).not.toContain('并说明尚未开始');
  });

  it('测试30：只有计划没有实际开始证据时，提示词不得断言已经开始', () => {
    const source = '作者计划寒假学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.planOnly).toBe(true);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('没有说明已经开始');
    expect(hint).toContain('不得把计划说成已经开始');
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试31：只有计划日期时，提示词不得断言尚未开始', () => {
    const source = '作者准备从2027年1月5日开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.plannedDates).toEqual(['2027年1月5日']);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.futurePlan).toBe(true);

    const hint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(hint).toContain('计划时间“2027年1月5日”');
    expect(hint).toContain('不得仅凭计划时间断言尚未开始');
    expect(hint).not.toContain('资料只记录了未来的计划/安排（尚未开始）');
    expect(hint).not.toContain('并说明尚未开始');
    expect(hint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试32：无关事件日期不得出现在时间证据提示词中', () => {
    const source = '作者1月5日参加考试，计划寒假学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('资料没有提供具体开始时间/日期');
    expect(hint).not.toContain('1月5日');
  });

  it('测试33：有明确实际开始日期时，提示词必须包含该日期', () => {
    const source = '作者从2026年1月5日开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.linkedDates).toEqual(['2026年1月5日']);
    expect(analysis.actualStart).toBe(true);

    const hint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(hint).toContain('2026年1月5日');
    expect(hint).toContain('不得判为资料不足');
  });

  it('测试34：普通非时间问题必须继续返回 null', () => {
    const source = '作者决定寒假学习 Java。';
    const question = '作者决定寒假学习什么？';
    const analysis = analyzeTimeGrounding(question, source);
    expect(analysis.questionKind).toBe('none');
    expect(buildTimeGroundingHint(question, source)).toBeNull();
  });

  it('测试35：没有开始学习不等于实际开始，且日期不进入 linkedDates', () => {
    const source = '作者在2026年1月5日没有开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const whenHint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(whenHint).toContain('资料没有提供具体开始时间/日期');
    expect(whenHint).not.toContain('2026年1月5日');

    const statusHint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(statusHint).toContain('无法确认是否已经开始');
    expect(statusHint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试36：尚未开始学习不等于实际开始，且日期不进入 linkedDates', () => {
    const source = '作者在2026年1月5日尚未开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const statusHint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(statusHint).toContain('无法确认是否已经开始');
    expect(statusHint).not.toContain('资料已明确说明实际是否已经开始');

    const whenHint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(whenHint).toContain('资料没有提供具体开始时间/日期');
    expect(whenHint).not.toContain('2026年1月5日');
  });

  it('测试37：还没开始学习不等于实际开始', () => {
    const source = '作者还没开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const whenHint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(whenHint).toContain('资料没有提供具体开始时间/日期');

    const statusHint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(statusHint).toContain('无法确认是否已经开始');
    expect(statusHint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试38：从未开始学习不等于实际开始', () => {
    const source = '作者从未开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const statusHint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(statusHint).toContain('无法确认是否已经开始');
    expect(statusHint).not.toContain('资料已明确说明实际是否已经开始');

    const whenHint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(whenHint).toContain('资料没有提供具体开始时间/日期');
  });

  it('测试39：并没有开始学习不等于实际开始', () => {
    const source = '作者并没有开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const whenHint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(whenHint).toContain('资料没有提供具体开始时间/日期');

    const statusHint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(statusHint).toContain('无法确认是否已经开始');
    expect(statusHint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试40：未曾开始学习不等于实际开始', () => {
    const source = '作者未曾开始学习 Java。';
    const analysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const whenHint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(whenHint).toContain('资料没有提供具体开始时间/日期');

    const statusHint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(statusHint).toContain('无法确认是否已经开始');
    expect(statusHint).not.toContain('资料已明确说明实际是否已经开始');
  });

  it('测试41：没有正在学习不算实际开始或进行中', () => {
    const source = '作者没有正在学习 Java。';
    const analysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(analysis.actualStart).toBe(false);
    expect(analysis.ongoing).toBe(false);
    expect(analysis.linkedDates).toEqual([]);
    expect(analysis.plannedDates).toEqual([]);

    const statusHint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(statusHint).toContain('无法确认是否已经开始');
    expect(statusHint).not.toContain('资料已明确说明实际是否已经开始');
    expect(statusHint).not.toContain('目前正在学习');

    const whenHint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(whenHint).toContain('资料没有提供具体开始时间/日期');
  });

  it('测试42：前句的“没有”不影响后句肯定识别（没有其他问题，我已经开始学习 Java）', () => {
    const source = '没有其他问题，我已经开始学习 Java。';
    const whenAnalysis = analyzeTimeGrounding(Q_WHEN_JAVA, source);
    expect(whenAnalysis.actualStart).toBe(true);
    expect(whenAnalysis.linkedDates).toEqual([]);

    const statusAnalysis = analyzeTimeGrounding(Q_STATUS_JAVA, source);
    expect(statusAnalysis.actualStart).toBe(true);
    expect(statusAnalysis.ongoing).toBe(false);

    const statusHint = buildTimeGroundingHint(Q_STATUS_JAVA, source)!;
    expect(statusHint).toContain('资料已明确说明实际是否已经开始');
    expect(statusHint).not.toContain('无法确认是否已经开始');

    const whenHint = buildTimeGroundingHint(Q_WHEN_JAVA, source)!;
    expect(whenHint).toContain('资料没有提供具体开始时间/日期');
  });
});
