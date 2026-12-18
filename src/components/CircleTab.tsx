import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  MapPin,
  Navigation,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import type { GeoStatus } from '../hooks/useGeolocation';
import {
  formatDistance,
  generateInviteCode,
  haversineDistanceMeters,
  type Coordinates,
} from '../lib/geo';
import { supabase } from '../lib/supabase';
import type {
  CareCircleWithMembers,
  CircleMember,
  CircleMemberPublicProfile,
} from '../types/database';

interface CircleTabProps {
  myCoords: Coordinates | null;
  geoStatus: GeoStatus;
  geoError: string | null;
  geoAccuracy: number | null;
  onRefreshGeo: () => void;
}

interface RawCircleRow {
  id: string;
  name: string;
  invite_code: string;
  created_by: string;
  created_at: string;
  circle_members: Array<{
    id: string;
    circle_id: string;
    user_id: string;
    joined_at: string;
  }>;
}

function formatRelativeTime(isoDate: string | null | undefined): string {
  if (!isoDate) return 'No updates yet';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
  if (diffSec < 30) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function CircleTab({
  myCoords,
  geoStatus,
  geoError,
  geoAccuracy,
  onRefreshGeo,
}: CircleTabProps) {
  const { user, profile } = useAuth();
  const [circles, setCircles] = useState<CareCircleWithMembers[]>([]);
  const [loadingCircles, setLoadingCircles] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create circle state
  const [circleName, setCircleName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createSuccess, setCreateSuccess] = useState<string | null>(null);

  // Join circle state
  const [inviteInput, setInviteInput] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinSuccess, setJoinSuccess] = useState<string | null>(null);

  // Copy feedback keyed by circle id
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Delete Circle confirmation state (Creator only)
  const [circleToDelete, setCircleToDelete] = useState<CareCircleWithMembers | null>(null);
  const [deletingCircle, setDeletingCircle] = useState(false);
  const [circleActionError, setCircleActionError] = useState<string | null>(null);

  // Remove Member confirmation state (Creator only)
  const [memberToRemove, setMemberToRemove] = useState<{
    circleId: string;
    circleName: string;
    userId: string;
    memberName: string;
  } | null>(null);
  const [removingMember, setRemovingMember] = useState(false);

  const effectiveCoords: Coordinates | null =
    myCoords ??
    (profile?.lat != null && profile?.lng != null
      ? { lat: profile.lat, lng: profile.lng }
      : null);

  const fetchCircles = useCallback(
    async (showSpinner = false) => {
      if (!user) return;
      if (showSpinner) setRefreshing(true);
      setLoadError(null);

      try {
        const [{ data, error }, { data: dirRows }] = await Promise.all([
          supabase
            .from('care_circles')
            .select(
              `
              id,
              name,
              invite_code,
              created_by,
              created_at,
              circle_members (
                id,
                circle_id,
                user_id,
                joined_at
              )
            `
            )
            .order('created_at', { ascending: false }),
          supabase.rpc('get_circle_member_profiles'),
        ]);

        if (error) {
          setLoadError(error.message);
          return;
        }

        const profileByCircleAndUser = new Map<string, CircleMemberPublicProfile>();
        for (const item of (dirRows ?? []) as CircleMemberPublicProfile[]) {
          profileByCircleAndUser.set(`${item.circle_id}:${item.user_id}`, item);
        }

        const normalized: CareCircleWithMembers[] = ((data ?? []) as RawCircleRow[]).map(
          (row) => ({
            id: row.id,
            name: row.name,
            invite_code: row.invite_code,
            created_by: row.created_by,
            created_at: row.created_at,
            members: (row.circle_members ?? [])
              .map((m): CircleMember => {
                const prof =
                  profileByCircleAndUser.get(`${m.circle_id}:${m.user_id}`) ?? null;
                return {
                  id: m.id,
                  circle_id: m.circle_id,
                  user_id: m.user_id,
                  joined_at: m.joined_at,
                  profile: prof,
                };
              })
              .sort((a, b) => {
                if (a.user_id === user.id) return -1;
                if (b.user_id === user.id) return 1;
                return (a.profile?.full_name ?? '').localeCompare(
                  b.profile?.full_name ?? ''
                );
              }),
          })
        );

        setCircles(normalized);
      } finally {
        setLoadingCircles(false);
        setRefreshing(false);
      }
    },
    [user]
  );

  useEffect(() => {
    void fetchCircles(false);
  }, [fetchCircles]);

  // Subscribe to realtime updates for member locations, guard state, and circle membership
  useEffect(() => {
    if (!user) return;

    const channel = supabase
      .channel(`care-circles-live-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => {
          void fetchCircles(false);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'circle_members' },
        () => {
          void fetchCircles(false);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'care_circles' },
        () => {
          void fetchCircles(false);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user, fetchCircles]);

  async function handleCreateCircle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!user) return;

    const trimmedName = circleName.trim();
    setCreateError(null);
    setCreateSuccess(null);

    if (!trimmedName) {
      setCreateError('Enter a name for your Care Circle.');
      return;
    }

    setCreating(true);
    try {
      let createdCircle: { id: string; name: string; invite_code: string } | null = null;
      let lastError: string | null = null;

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const code = generateInviteCode();
        const { data, error } = await supabase
          .from('care_circles')
          .insert({
            name: trimmedName,
            invite_code: code,
            created_by: user.id,
          })
          .select('id, name, invite_code')
          .single();

        if (!error && data) {
          createdCircle = data;
          break;
        }

        lastError = error?.message ?? 'Unable to create Care Circle.';
        if (!error?.message.toLowerCase().includes('duplicate')) {
          break;
        }
      }

      if (!createdCircle) {
        setCreateError(lastError ?? 'Unable to create Care Circle.');
        return;
      }

      const { error: memberError } = await supabase.from('circle_members').insert({
        circle_id: createdCircle.id,
        user_id: user.id,
      });

      if (memberError) {
        setCreateError(memberError.message);
        return;
      }

      setCircleName('');
      setCreateSuccess(
        `Created "${createdCircle.name}" with invite code ${createdCircle.invite_code}.`
      );
      await fetchCircles(false);
    } finally {
      setCreating(false);
    }
  }

  async function handleJoinCircle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!user) return;

    const cleanCode = inviteInput.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    setJoinError(null);
    setJoinSuccess(null);

    if (cleanCode.length !== 6) {
      setJoinError('Enter a valid 6-character invite code.');
      return;
    }

    setJoining(true);
    try {
      const { data, error } = await supabase.rpc('join_circle_by_invite_code', {
        p_invite_code: cleanCode,
      });

      if (error) {
        setJoinError(error.message);
        return;
      }

      const joinedCircle = data as { name?: string; invite_code?: string } | null;
      setInviteInput('');
      setJoinSuccess(
        `Joined "${joinedCircle?.name ?? 'Care Circle'}" (${cleanCode}).`
      );
      await fetchCircles(false);
    } finally {
      setJoining(false);
    }
  }

  async function handleCopyCode(circleId: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = code;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedId(circleId);
    window.setTimeout(() => {
      setCopiedId((current) => (current === circleId ? null : current));
    }, 2000);
  }

  async function handleConfirmDeleteCircle() {
    if (!circleToDelete || !user) return;
    setDeletingCircle(true);
    setCircleActionError(null);

    try {
      const { error } = await supabase
        .from('care_circles')
        .delete()
        .eq('id', circleToDelete.id)
        .eq('created_by', user.id);

      if (error) {
        setCircleActionError(error.message);
        return;
      }

      setCircleToDelete(null);
      await fetchCircles(false);
    } finally {
      setDeletingCircle(false);
    }
  }

  async function handleConfirmRemoveMember() {
    if (!memberToRemove || !user) return;
    setRemovingMember(true);
    setCircleActionError(null);

    try {
      const { error } = await supabase
        .from('circle_members')
        .delete()
        .eq('circle_id', memberToRemove.circleId)
        .eq('user_id', memberToRemove.userId);

      if (error) {
        setCircleActionError(error.message);
        return;
      }

      setMemberToRemove(null);
      await fetchCircles(false);
    } finally {
      setRemovingMember(false);
    }
  }

  return (
    <div className="space-y-5 text-[#2E211B]">
      {/* Live GPS Status Banner */}
      <div className="rounded-2xl bg-[#FFFDF9] border border-[#DECBB4] px-4 py-3 flex items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#EFE6D8] border border-[#DECBB4] text-[#8C583A] flex items-center justify-center shrink-0">
            <Navigation className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#2E211B]">
              {effectiveCoords ? 'Live GPS Distance Active' : 'GPS Location Needed'}
            </p>
            <p className="text-[11px] text-[#665044] truncate">
              {effectiveCoords
                ? geoAccuracy
                  ? `Accuracy ~${Math.round(geoAccuracy)} m`
                  : 'Sharing distance with your circles'
                : geoError ??
                  (geoStatus === 'watching'
                    ? 'Acquiring GPS fix...'
                    : 'Tap Update to enable live distance')}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onRefreshGeo}
          className="px-3 py-1.5 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-xs font-semibold text-[#2E211B] transition-colors shrink-0 cursor-pointer"
        >
          Update GPS
        </button>
      </div>

      {/* Create & Join Action Cards */}
      <div className="grid grid-cols-1 gap-4">
        {/* Create Care Circle */}
        <form
          onSubmit={handleCreateCircle}
          className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-4 space-y-3 shadow-sm"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#EFE6D8] border border-[#DECBB4] text-[#8C583A] flex items-center justify-center">
              <Plus className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#2E211B]">Create a Care Circle</h2>
              <p className="text-xs text-[#665044]">
                Auto-generates a 6-character invite code for family &amp; caregivers
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Circle name (e.g. Home Care)"
              value={circleName}
              onChange={(e) => setCircleName(e.target.value)}
              maxLength={48}
              className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm text-[#2E211B] placeholder:text-[#9A8477] focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
            />
            <button
              type="submit"
              disabled={creating}
              className="h-11 px-4 rounded-xl bg-[#8C583A] hover:bg-[#73462C] disabled:opacity-60 text-[#FFFDF9] font-semibold text-sm transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Create
            </button>
          </div>

          {createError && (
            <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              {createError}
            </p>
          )}
          {createSuccess && (
            <p className="text-xs text-[#2E211B] bg-[#EFE6D8] border border-[#DECBB4] rounded-xl px-3 py-2">
              {createSuccess}
            </p>
          )}
        </form>

        {/* Join Care Circle */}
        <form
          onSubmit={handleJoinCircle}
          className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-4 space-y-3 shadow-sm"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#EFE6D8] border border-[#DECBB4] text-[#8C583A] flex items-center justify-center">
              <UserPlus className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#2E211B]">Join with Invite Code</h2>
              <p className="text-xs text-[#665044]">
                Enter a 6-character code shared by a Care Circle member
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <KeyRound className="w-4 h-4 text-[#8C583A] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="ABC123"
                value={inviteInput}
                onChange={(e) =>
                  setInviteInput(
                    e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
                  )
                }
                maxLength={6}
                autoCapitalize="characters"
                spellCheck={false}
                className="w-full h-11 pl-9 pr-3 rounded-xl bg-[#FAF6F0] border border-[#D6C3AC] text-sm font-mono tracking-[0.25em] uppercase text-[#2E211B] placeholder:text-[#9A8477] placeholder:tracking-normal focus:outline-none focus:border-[#8C583A] focus:ring-2 focus:ring-[#8C583A]/20"
              />
            </div>
            <button
              type="submit"
              disabled={joining || inviteInput.length !== 6}
              className="h-11 px-4 rounded-xl bg-[#73462C] hover:bg-[#5E3822] disabled:opacity-50 text-[#FFFDF9] font-semibold text-sm transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              {joining ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Join'}
            </button>
          </div>

          {joinError && (
            <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              {joinError}
            </p>
          )}
          {joinSuccess && (
            <p className="text-xs text-[#2E211B] bg-[#EFE6D8] border border-[#DECBB4] rounded-xl px-3 py-2">
              {joinSuccess}
            </p>
          )}
        </form>
      </div>

      {/* Circles List Section */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#8C583A]" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-[#665044]">
              Your Care Circles ({circles.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => void fetchCircles(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#665044] hover:text-[#2E211B] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {loadError && (
          <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-xs text-red-800">
            Failed to load Care Circles: {loadError}
          </div>
        )}

        {circleActionError && (
          <div className="rounded-2xl bg-red-50 border border-red-200 p-3.5 text-xs text-red-800 flex items-center justify-between gap-2">
            <span>{circleActionError}</span>
            <button
              type="button"
              onClick={() => setCircleActionError(null)}
              className="text-red-700 hover:text-red-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {loadingCircles ? (
          <div className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-8 flex flex-col items-center justify-center gap-2 text-[#665044] shadow-sm">
            <Loader2 className="w-6 h-6 animate-spin text-[#8C583A]" />
            <p className="text-sm">Loading your Care Circles...</p>
          </div>
        ) : circles.length === 0 ? (
          <div className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] p-6 text-center space-y-2 shadow-sm">
            <div className="w-12 h-12 rounded-2xl bg-[#EFE6D8] border border-[#DECBB4] text-[#8C583A] flex items-center justify-center mx-auto">
              <Users className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-[#2E211B]">No Care Circles yet</h3>
            <p className="text-xs text-[#665044] max-w-xs mx-auto leading-relaxed">
              Create a Care Circle above to get an invite code, or enter a 6-character
              code to join an existing family circle.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {circles.map((circle) => {
              const isCopied = copiedId === circle.id;
              const isCreator = circle.created_by === user?.id;

              return (
                <section
                  key={circle.id}
                  className="rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] overflow-hidden shadow-sm"
                >
                  {/* Circle Header */}
                  <div className="p-4 border-b border-[#EFE6D8] flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-[#2E211B] truncate">
                          {circle.name}
                        </h3>
                        {isCreator && (
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#8C583A] text-[#FFFDF9]">
                            Creator
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#665044] mt-0.5">
                        {circle.members.length}{' '}
                        {circle.members.length === 1 ? 'member' : 'members'}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {/* Invite Code + 1-Tap Copy */}
                      <button
                        type="button"
                        onClick={() => void handleCopyCode(circle.id, circle.invite_code)}
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#F5EFE6] border border-[#D6C3AC] hover:border-[#8C583A] active:scale-[0.98] transition-all cursor-pointer"
                        title="Copy invite code"
                      >
                        <span className="font-mono text-xs font-bold tracking-[0.2em] text-[#73462C]">
                          {circle.invite_code}
                        </span>
                        {isCopied ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#8C583A]">
                            <Check className="w-3.5 h-3.5" />
                            Copied
                          </span>
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-[#665044]" />
                        )}
                      </button>

                      {/* Delete Circle (Creator Only) */}
                      {isCreator && (
                        <button
                          type="button"
                          onClick={() => {
                            setCircleActionError(null);
                            setCircleToDelete(circle);
                          }}
                          aria-label={`Delete ${circle.name}`}
                          title="Delete Care Circle"
                          className="p-2 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Members List */}
                  <div className="divide-y divide-[#EFE6D8]">
                    {circle.members.map((member) => {
                      const memberProfile = member.profile;
                      const isSelf = member.user_id === user?.id;
                      const isMemberCreator = member.user_id === circle.created_by;
                      const isGuardOn = Boolean(memberProfile?.is_guard_active);
                      const memberHasLocation =
                        memberProfile?.lat != null && memberProfile?.lng != null;

                      let distanceLabel = 'Location pending';
                      if (isSelf) {
                        distanceLabel = effectiveCoords ? 'Your current GPS' : 'GPS off';
                      } else if (!effectiveCoords) {
                        distanceLabel = 'Enable GPS for distance';
                      } else if (memberHasLocation && memberProfile) {
                        const meters = haversineDistanceMeters(effectiveCoords, {
                          lat: memberProfile.lat!,
                          lng: memberProfile.lng!,
                        });
                        distanceLabel = formatDistance(meters);
                      }

                      const displayName =
                        memberProfile?.full_name?.trim() || 'Care Circle Member';
                      const initials = displayName
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((part) => part[0]?.toUpperCase() ?? '')
                        .join('');

                      const canRemoveMember = isCreator && !isMemberCreator;

                      return (
                        <div
                          key={member.id}
                          className="px-4 py-3.5 flex items-center justify-between gap-2.5"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold shrink-0 border ${
                                isGuardOn
                                  ? 'bg-[#8C583A] text-[#FFFDF9] border-[#73462C]'
                                  : 'bg-[#EFE6D8] text-[#665044] border-[#D6C3AC]'
                              }`}
                            >
                              {initials || 'SG'}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="text-sm font-bold text-[#2E211B] truncate">
                                  {displayName}
                                </p>
                                {isSelf && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#EFE6D8] text-[#73462C] border border-[#D6C3AC]">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-xs text-[#665044] mt-0.5">
                                <span className="inline-flex items-center gap-1 text-[#2E211B]">
                                  <MapPin className="w-3 h-3 text-[#8C583A] shrink-0" />
                                  {distanceLabel}
                                </span>
                                <span className="text-[#D6C3AC]">•</span>
                                <span className="truncate">
                                  {formatRelativeTime(memberProfile?.updated_at)}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {/* Guard Status Pill */}
                            <div
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                                isGuardOn
                                  ? 'bg-[#8C583A]/15 text-[#73462C] border-[#8C583A]/35'
                                  : 'bg-[#F5EFE6] text-[#665044] border-[#DECBB4]'
                              }`}
                            >
                              {isGuardOn ? (
                                <>
                                  <span className="w-1.5 h-1.5 rounded-full bg-[#8C583A] animate-pulse" />
                                  <Shield className="w-3 h-3" />
                                  Guard On
                                </>
                              ) : (
                                <>
                                  <ShieldAlert className="w-3 h-3 text-[#665044]" />
                                  Standby
                                </>
                              )}
                            </div>

                            {/* Remove Member (Creator Only, never creator self) */}
                            {canRemoveMember && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCircleActionError(null);
                                  setMemberToRemove({
                                    circleId: circle.id,
                                    circleName: circle.name,
                                    userId: member.user_id,
                                    memberName: displayName,
                                  });
                                }}
                                aria-label={`Remove ${displayName} from ${circle.name}`}
                                title="Remove member"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-[11px] font-bold text-red-700 transition-colors cursor-pointer"
                              >
                                <UserMinus className="w-3.5 h-3.5" />
                                Remove
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Delete Circle Confirmation Modal */}
      {circleToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-circle-title"
          className="fixed inset-0 z-50 bg-[#2E211B]/45 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] shadow-2xl p-6 space-y-4 text-[#2E211B]">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-red-700" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">
                  Creator Action
                </p>
                <h2 id="delete-circle-title" className="text-lg font-bold text-[#2E211B]">
                  Delete &ldquo;{circleToDelete.name}&rdquo;?
                </h2>
              </div>
            </div>

            <div className="rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3.5 text-xs text-[#665044] leading-relaxed space-y-1.5">
              <p>
                Deleting this Care Circle will permanently remove{' '}
                <strong className="text-[#2E211B]">
                  all {circleToDelete.members.length} circle memberships
                </strong>{' '}
                and{' '}
                <strong className="text-[#2E211B]">all SOS alert history</strong> linked to
                this circle.
              </p>
              <p>
                Your personal account, profile, and seizure logs remain intact.
              </p>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={deletingCircle}
                onClick={() => setCircleToDelete(null)}
                className="flex-1 py-3 px-4 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-xs font-bold text-[#2E211B] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingCircle}
                onClick={() => void handleConfirmDeleteCircle()}
                className="flex-1 py-3 px-4 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {deletingCircle ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                Delete Circle
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Remove Member Confirmation Modal */}
      {memberToRemove && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="remove-member-title"
          className="fixed inset-0 z-50 bg-[#2E211B]/45 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#FFFDF9] border border-[#DECBB4] shadow-2xl p-6 space-y-4 text-[#2E211B]">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                <UserMinus className="w-5 h-5 text-red-700" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-red-700">
                  Remove Member
                </p>
                <h2 id="remove-member-title" className="text-lg font-bold text-[#2E211B]">
                  Remove {memberToRemove.memberName}?
                </h2>
              </div>
            </div>

            <p className="text-xs text-[#665044] leading-relaxed rounded-2xl bg-[#F5EFE6] border border-[#DECBB4] p-3.5">
              They will be removed from{' '}
              <strong className="text-[#2E211B]">{memberToRemove.circleName}</strong> and
              will no longer receive SOS alerts or view live locations for this circle. They
              can rejoin later with the invite code.
            </p>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={removingMember}
                onClick={() => setMemberToRemove(null)}
                className="flex-1 py-3 px-4 rounded-xl bg-[#EFE6D8] hover:bg-[#E5D7C3] border border-[#D6C3AC] text-xs font-bold text-[#2E211B] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={removingMember}
                onClick={() => void handleConfirmRemoveMember()}
                className="flex-1 py-3 px-4 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {removingMember ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <UserMinus className="w-4 h-4" />
                )}
                Remove Member
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
