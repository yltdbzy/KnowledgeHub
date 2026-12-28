-- DB-07：文章检索的 ILIKE 前缀扫描改为 trigram GIN 索引
-- 只覆盖标题与摘要（正文全文索引需要中文分词，另行规划）；幂等

create extension if not exists pg_trgm;

create index if not exists articles_title_trgm_idx
  on public.articles using gin (title gin_trgm_ops);

create index if not exists articles_summary_trgm_idx
  on public.articles using gin (summary gin_trgm_ops);
