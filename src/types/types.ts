import type { Database } from './database.types';

type PublicTables = Database['public']['Tables'];

export type Tables<T extends keyof PublicTables> = PublicTables[T]['Row'];
export type TablesInsert<T extends keyof PublicTables> = PublicTables[T]['Insert'];
export type TablesUpdate<T extends keyof PublicTables> = PublicTables[T]['Update'];

export type Profile = Tables<'profiles'>;
export type Category = Tables<'categories'>;
export type Tag = Tables<'tags'>;
export type Article = Tables<'articles'>;
export type Comment = Tables<'comments'>;
export type Favorite = Tables<'favorites'>;
export type Like = Tables<'likes'>;

export type ArticleStatus = 'draft' | 'published';
export type UserRole = 'user' | 'admin';
export type ReportTarget = 'article' | 'comment';
export type ReportStatus = 'pending' | 'resolved' | 'dismissed';
export type Report = Tables<'reports'>;
export type OperationLog = Tables<'operation_logs'>;
export type ArticleRevision = Tables<'article_revisions'>;

/** 列表里使用的文章视图：附带分类名与标签名 */
export interface ArticleListItem extends Article {
  category_name: string | null;
  tag_names: string[];
}

export interface CategoryStat {
  id: string;
  name: string;
  sort_order: number;
  article_count: number;
}

export interface TagStat {
  id: string;
  name: string;
  article_count: number;
}

/** 评论节点：父子两级，子回复挂在 children 下 */
export interface CommentNode extends Comment {
  children: CommentNode[];
}

/** 公开资料（通过 public_profile RPC 读取，不需要登录） */
export interface PublicProfile {
  id: string;
  username: string;
  bio: string;
  avatar_url: string | null;
  role: UserRole;
  created_at: string;
}

export interface AuthorSummary {
  id: string;
  username: string;
  article_count: number;
}

export interface PlatformOverview {
  users: number;
  published: number;
  drafts: number;
  comments: number;
  likes: number;
  favorites: number;
  views: number;
  pending_reports: number;
}

export interface ReportWithTarget extends Report {
  target_title: string;
  target_url: string;
}

/** 反向链接：引用了当前笔记的其他文章 */
export interface BacklinkItem {
  id: string;
  title: string;
  summary: string;
  author_name: string;
  created_at: string;
  published_at: string | null;
}

export type NotificationKind = 'comment' | 'reply';

/** 通知中心条目：我的文章收到的新评论，以及别人对我的评论的回复 */
export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  article_id: string;
  article_title: string;
  author_name: string;
  content: string;
  created_at: string;
  read_at: string | null;
}
