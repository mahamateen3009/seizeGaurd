import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { SeizeGuardNative, isNativeAndroidGuardSupported } from '../lib/nativeGuard';
import type { Profile } from '../types/database';

interface AuthResult {
  error: string | null;
  needsEmailConfirmation?: boolean;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (
    fullName: string,
    email: string,
    password: string,
    alertEmail?: string,
    emailAlertsEnabled?: boolean
  ) => Promise<AuthResult>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateOwnLocation: (lat: number, lng: number) => Promise<void>;
  setGuardActive: (active: boolean) => Promise<{ error: string | null }>;
  updatePushSubscription: (
    subscription: Record<string, unknown> | null
  ) => Promise<{ error: string | null }>;
  updateAlertEmailSettings: (
    alertEmail: string | null,
    emailAlertsEnabled: boolean
  ) => Promise<{ error: string | null }>;
  deleteAccount: () => Promise<{ error: string | null }>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const ensureProfile = useCallback(
    async (
      authUser: User,
      explicitFullName?: string,
      explicitAlertEmail?: string | null,
      explicitEmailAlertsEnabled?: boolean
    ) => {
      const { data: existing, error: fetchError } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .maybeSingle();

      const normalizedExplicitEmail = explicitAlertEmail?.trim().toLowerCase() || null;

      if (!fetchError && existing) {
        const patch: Record<string, unknown> = {};
        if (explicitFullName && !existing.full_name.trim()) {
          patch.full_name = explicitFullName.trim();
        }
        if (normalizedExplicitEmail && !existing.alert_email) {
          patch.alert_email = normalizedExplicitEmail;
          patch.email_alerts_enabled = Boolean(explicitEmailAlertsEnabled);
        }

        if (Object.keys(patch).length > 0) {
          const { data: updated } = await supabase
            .from('profiles')
            .update(patch)
            .eq('id', authUser.id)
            .select('*')
            .single();
          if (updated) {
            setProfile(updated as Profile);
            return;
          }
        }
        setProfile(existing as Profile);
        return;
      }

      const metadataName =
        typeof authUser.user_metadata?.full_name === 'string'
          ? authUser.user_metadata.full_name
          : '';
      const metadataAlertEmail =
        typeof authUser.user_metadata?.alert_email === 'string'
          ? authUser.user_metadata.alert_email.trim().toLowerCase() || null
          : null;
      const metadataAlertsEnabled =
        typeof authUser.user_metadata?.email_alerts_enabled === 'boolean'
          ? authUser.user_metadata.email_alerts_enabled
          : false;

      const resolvedAlertEmail = normalizedExplicitEmail ?? metadataAlertEmail;
      const resolvedAlertsEnabled =
        (explicitEmailAlertsEnabled ?? metadataAlertsEnabled) && Boolean(resolvedAlertEmail);

      const fallbackName =
        explicitFullName?.trim() ||
        metadataName.trim() ||
        authUser.email?.split('@')[0] ||
        'SeizeGuard Member';

      const { data: created, error: upsertError } = await supabase
        .from('profiles')
        .upsert(
          {
            id: authUser.id,
            full_name: fallbackName,
            alert_email: resolvedAlertEmail,
            email_alerts_enabled: resolvedAlertsEnabled,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'id' }
        )
        .select('*')
        .single();

      if (!upsertError && created) {
        setProfile(created as Profile);
      }
    },
    []
  );

  const refreshProfile = useCallback(async () => {
    if (!session?.user) return;
    await ensureProfile(session.user);
  }, [session?.user, ensureProfile]);

  useEffect(() => {
    let mounted = true;

    async function initAuth() {
      try {
        const {
          data: { session: currentSession },
        } = await supabase.auth.getSession();

        if (!mounted) return;
        setSession(currentSession);
        if (currentSession?.user) {
          await ensureProfile(currentSession.user);
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    }

    void initAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (nextSession?.user) {
        void ensureProfile(nextSession.user);
      } else {
        setProfile(null);
      }
      setLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [ensureProfile]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<AuthResult> => {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        return { error: error.message };
      }

      if (data.session?.user) {
        setSession(data.session);
        await ensureProfile(data.session.user);
      }

      return { error: null };
    },
    [ensureProfile]
  );

  const signUp = useCallback(
    async (
      fullName: string,
      email: string,
      password: string,
      alertEmail?: string,
      emailAlertsEnabled?: boolean
    ): Promise<AuthResult> => {
      const trimmedName = fullName.trim();
      const trimmedEmail = email.trim();
      const normalizedAlertEmail = alertEmail?.trim().toLowerCase() || null;
      const optIn = Boolean(emailAlertsEnabled) && Boolean(normalizedAlertEmail);

      const { data, error } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          data: {
            full_name: trimmedName,
            alert_email: normalizedAlertEmail,
            email_alerts_enabled: optIn,
          },
        },
      });

      if (error) {
        return { error: error.message };
      }

      if (data.session?.user) {
        setSession(data.session);
        await ensureProfile(data.session.user, trimmedName, normalizedAlertEmail, optIn);
        return { error: null };
      }

      // Attempt immediate sign-in after sign-up when email confirmation is disabled
      const { data: signInData, error: signInError } =
        await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });

      if (signInData.session?.user) {
        setSession(signInData.session);
        await ensureProfile(
          signInData.session.user,
          trimmedName,
          normalizedAlertEmail,
          optIn
        );
        return { error: null };
      }

      if (
        signInError &&
        signInError.message.toLowerCase().includes('email not confirmed')
      ) {
        return {
          error:
            'Account created! Please check your email to confirm your address, then sign in.',
          needsEmailConfirmation: true,
        };
      }

      return {
        error: signInError?.message ?? 'Account created. Please sign in to continue.',
      };
    },
    [ensureProfile]
  );

  const signOut = useCallback(async () => {
    if (isNativeAndroidGuardSupported()) {
      void SeizeGuardNative.stopGuard().catch(() => undefined);
    }
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
  }, []);

  const updateOwnLocation = useCallback(
    async (lat: number, lng: number) => {
      if (!session?.user) return;
      const { data, error } = await supabase
        .from('profiles')
        .update({
          lat,
          lng,
          updated_at: new Date().toISOString(),
        })
        .eq('id', session.user.id)
        .select('*')
        .single();

      if (!error && data) {
        setProfile(data as Profile);
      }
    },
    [session?.user]
  );

  const setGuardActive = useCallback(
    async (active: boolean): Promise<{ error: string | null }> => {
      if (!session?.user) {
        return { error: 'Not signed in.' };
      }

      const { data, error } = await supabase
        .from('profiles')
        .update({
          is_guard_active: active,
          updated_at: new Date().toISOString(),
        })
        .eq('id', session.user.id)
        .select('*')
        .single();

      if (error) {
        return { error: error.message };
      }

      if (data) {
        setProfile(data as Profile);
      }
      return { error: null };
    },
    [session?.user]
  );

  const updatePushSubscription = useCallback(
    async (
      subscription: Record<string, unknown> | null
    ): Promise<{ error: string | null }> => {
      if (!session?.user) {
        return { error: 'Not signed in.' };
      }

      const { data, error } = await supabase
        .from('profiles')
        .update({
          push_subscription: subscription,
          updated_at: new Date().toISOString(),
        })
        .eq('id', session.user.id)
        .select('*')
        .single();

      if (error) {
        return { error: error.message };
      }

      if (data) {
        setProfile(data as Profile);
      }
      return { error: null };
    },
    [session?.user]
  );

  const updateAlertEmailSettings = useCallback(
    async (
      alertEmail: string | null,
      emailAlertsEnabled: boolean
    ): Promise<{ error: string | null }> => {
      if (!session?.user) {
        return { error: 'Not signed in.' };
      }

      const normalized = alertEmail?.trim().toLowerCase() || null;
      const effectiveEnabled = Boolean(emailAlertsEnabled) && Boolean(normalized);

      const { data, error } = await supabase
        .from('profiles')
        .update({
          alert_email: normalized,
          email_alerts_enabled: effectiveEnabled,
          updated_at: new Date().toISOString(),
        })
        .eq('id', session.user.id)
        .select('*')
        .single();

      if (error) {
        return { error: error.message };
      }

      if (data) {
        setProfile(data as Profile);
      }
      return { error: null };
    },
    [session?.user]
  );

  const deleteAccount = useCallback(async (): Promise<{ error: string | null }> => {
    if (!session?.user) {
      return { error: 'Not signed in.' };
    }

    const userId = session.user.id;
    let accountDeleted = false;

    // 1. Try SQL RPC helper (deletes auth.users and cascades to profiles/circles/logs)
    const { error: rpcError } = await supabase.rpc('delete_my_account');
    if (!rpcError) {
      accountDeleted = true;
    }

    // 2. Fallback to Edge Function if RPC is not deployed
    if (!accountDeleted) {
      const { error: fnError } = await supabase.functions.invoke('delete-account');
      if (!fnError) {
        accountDeleted = true;
      }
    }

    // 3. Final fallback: delete profile row via RLS (cascades created circles & memberships)
    if (!accountDeleted) {
      const { error: profileDeleteError } = await supabase
        .from('profiles')
        .delete()
        .eq('id', userId);

      if (profileDeleteError) {
        return {
          error: `Could not delete account: ${profileDeleteError.message}. Ensure the latest schema.sql is applied.`,
        };
      }
    }

    if (isNativeAndroidGuardSupported()) {
      void SeizeGuardNative.stopGuard().catch(() => undefined);
    }

    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Local session cleanup below handles already-deleted auth.users
    }
    setSession(null);
    setProfile(null);
    return { error: null };
  }, [session?.user]);

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        profile,
        loading,
        signIn,
        signUp,
        signOut,
        refreshProfile,
        updateOwnLocation,
        setGuardActive,
        updatePushSubscription,
        updateAlertEmailSettings,
        deleteAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

