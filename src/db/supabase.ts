import { createClient } from '@supabase/supabase-js';
import { getDeviceId } from '@/lib/device';
import type { Database } from '@/types/database.types';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * 是否配好了 Supabase。缺配置时不要让 createClient 在模块加载阶段抛错——
 * 那会让整个应用白屏（连错误提示都渲染不出来），改为占位客户端 + 界面提示。
 */
export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = createClient<Database>(
  supabaseConfigured ? supabaseUrl : 'https://placeholder.supabase.co',
  supabaseConfigured ? supabaseAnonKey : 'placeholder-anon-key',
  {
    global: {
      headers: { 'x-device-id': getDeviceId() },
    },
  },
);
