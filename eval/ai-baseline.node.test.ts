import { readFileSync, writeFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { aiConfig, askKnowledge, isLlmConfigured } from '@/services/ai';

interface Q { id: string; category: string; question: string; related: string[]; note: string }

const questions = JSON.parse(readFileSync('eval/questions.json', 'utf8')) as Q[];

it('跑完 23 道基线题并落盘', async () => {
  const config = aiConfig();
  const meta = {
    startedAt: new Date().toISOString(),
    model: config.model,
    baseUrlHost: config.baseUrl ? new URL(config.baseUrl).host : '',
    proxy: Boolean(config.proxyUrl),
    embeddingModel: config.embeddingModel || '(未配置)',
    llmConfigured: isLlmConfigured(config),
    questions: questions.length,
  };
  console.log('基线配置:', JSON.stringify(meta));

  const results = [];
  for (const q of questions) {
    const started = Date.now();
    let res;
    try {
      res = await askKnowledge(q.question);
    } catch (error) {
      results.push({ ...q, error: String(error), latencyMs: Date.now() - started });
      console.log(q.id, 'ERROR', String(error).slice(0, 80));
      continue;
    }
    const latencyMs = Date.now() - started;
    results.push({
      ...q,
      mode: res.mode,
      notice: res.notice,
      answer: res.answer,
      latencyMs,
      embeddingCalled: Boolean(config.embeddingModel),
      degraded: res.mode === 'retrieval' && /失败|未配置|超时/.test(res.notice),
      sources: res.sources.map((s) => ({ id: s.id, title: s.title, score: s.score, snippet: s.snippet })),
    });
    console.log(q.id, res.mode, latencyMs + 'ms', 'sources=' + res.sources.length);
  }

  writeFileSync('eval/baseline-results.json', JSON.stringify({ meta, results }, null, 2), 'utf8');
  expect(results.length).toBe(questions.length);
});
