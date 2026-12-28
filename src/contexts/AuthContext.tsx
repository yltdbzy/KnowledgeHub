import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '@/db/supabase';
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import type { Profile } from '@/types/types';
import { authDomain } from '@/lib/format';

export async function getProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    console.error('获取用户信息失败:', error);
    return null;
  }
  return data;
}

/** 把鉴权错误统一成中文口径，避免直接抛出英文原文。 */
function toFriendlyAuthError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/invalid login credentials/i.test(message)) return new Error('用户名或密码不正确');
  if (/already registered|already been registered|user already exists/i.test(message)) {
    return new Error('该用户名已被占用，换一个再试');
  }
  if (/password should be at least/i.test(message)) return new Error('密码至少 6 位');
  if (/email not confirmed/i.test(message)) return new Error('账号待验证，请联系管理员');
  if (/rate limit|too many requests/i.test(message)) return new Error('操作过于频繁，请稍后再试');
  if (/network|fetch/i.test(message)) return new Error('网络异常，请检查网络后重试');
  return new Error('操作失败，请稍后重试');
}
interface AuthContextType {
  user: User | null;
  profile: Profile | null;
  /** Wait for this to clear before redirecting based on the user or role. */
  loading: boolean;
  signInWithUsername: (username: string, password: string) => Promise<{ error: Error | null }>;
  signUpWithUsername: (username: string, password: string, captchaToken?: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  // undefined means Supabase hasn't restored the initial session yet.
  const [sessionUser, setSessionUser] = useState<User | null>();
  const [profileResult, setProfileResult] = useState<{ userId: string; data: Profile | null } | null>(null);
  const user = sessionUser ?? null;
  const userId = user?.id;
  const currentProfile = profileResult?.userId === userId ? profileResult : null;
  const profile = currentProfile?.data ?? null;
  const loading = sessionUser === undefined || (userId !== undefined && currentProfile === null);

  const refreshProfile = async () => {
    if (!userId) return;

    const data = await getProfile(userId);
    setProfileResult((current) => current?.userId === userId ? { userId, data } : current);
  };

  useEffect(() => {
    // INITIAL_SESSION also arrives here. Keep Supabase calls outside the auth callback.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event: AuthChangeEvent, session: Session | null) => {
        const nextUser = session?.user ?? null;
        setSessionUser(nextUser);
        setProfileResult((current) => current?.userId === nextUser?.id ? current : null);
      },
    );

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!userId) return;

    let active = true;
    getProfile(userId)
      .catch((error) => {
        console.error('获取用户信息失败:', error);
        return null;
      })
      .then((data) => {
        if (!active) return;
        setProfileResult({ userId, data });
        if (data?.disabled) {
          void supabase.auth.signOut();
        }
      });

    return () => {
      active = false;
    };
  }, [userId]);

  const signInWithUsername = async (username: string, password: string) => {
    try {
      const email = username.includes('@') ? username.trim() : `${username}@${authDomain()}`;
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) throw error;

      const signedProfile = data.user ? await getProfile(data.user.id) : null;
      if (signedProfile?.disabled) {
        await supabase.auth.signOut();
        return { error: new Error('该账号已被禁用，请联系管理员') };
      }

      return { error: null };
    } catch (error) {
      return { error: toFriendlyAuthError(error) };
    }
  };

  const signUpWithUsername = async (username: string, password: string, captchaToken?: string) => {
    try {
      const email = username.includes('@') ? username.trim() : `${username}@${authDomain()}`;
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { username: username.includes('@') ? username.split('@')[0] : username },
          ...(captchaToken ? { captchaToken } : {}),
        },
      });

      if (error) throw error;
      return { error: null };
    } catch (error) {
      return { error: toFriendlyAuthError(error) };
    }
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    setSessionUser(null);
    setProfileResult(null);
  };

  return (
    <AuthContext.Provider value={{ user, profile, loading, signInWithUsername, signUpWithUsername, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
