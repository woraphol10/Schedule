import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  Layers,
  Loader2,
  LogOut,
  Share2,
  Trash2,
  Users,
} from 'lucide-react';
import { BestMatchSummary } from './components/BestMatchSummary.tsx';
import { ClearDataModal } from './components/ClearDataModal.tsx';
import type { ClearConfirmRequest } from './components/ClearDataModal.tsx';
import { TeamWorkspaceModal } from './components/TeamWorkspaceModal.tsx';
import type { SavedTeamBookmark } from './components/TeamWorkspaceModal.tsx';
import { WeeklyAvailabilityGrid } from './components/WeeklyAvailabilityGrid.tsx';
import type { ActiveActor } from './components/WeeklyAvailabilityGrid.tsx';
import { useFirestoreWorkspace } from './hooks/useFirestoreWorkspace.ts';
import { signInWithGoogle, signOutFirebase, subscribeAuth } from './lib/firebase.ts';
import {
  addDaysIso,
  APPROVAL_STATUS_META,
  computeDaySummaries,
  formatWeekRangeThai,
  getMondayIso,
  sanitizeRoomId,
} from './shared/schedule.ts';
import type { ClearScope, MemberId } from './shared/schedule.ts';

type ActiveTab = 'schedule' | 'matches';

const SAVED_TEAMS_KEY = 'teamsync_saved_teams_v2';

function getUrlRoomParam(): string | null {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('team') ?? params.get('room');
  return raw ? sanitizeRoomId(raw) : null;
}

function getInitialWeekStart(): string {
  const params = new URLSearchParams(window.location.search);
  const w = params.get('week');
  if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) return w;
  return getMondayIso();
}

function loadSavedTeams(): SavedTeamBookmark[] {
  try {
    const raw = window.localStorage.getItem(SAVED_TEAMS_KEY);
    const parsed = raw ? (JSON.parse(raw) as SavedTeamBookmark[]) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item) => item && typeof item.roomId === 'string' && typeof item.teamName === 'string')
      : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [explicitRoomId, setExplicitRoomId] = useState<string | null>(getUrlRoomParam);
  const [weekStart, setWeekStart] = useState<string>(getInitialWeekStart);
  const [activeTab, setActiveTab] = useState<ActiveTab>('schedule');
  const [activeActor, setActiveActor] = useState<ActiveActor>('m1');

  const [localSavedTeams, setLocalSavedTeams] = useState<SavedTeamBookmark[]>(loadSavedTeams);
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [clearRequest, setClearRequest] = useState<ClearConfirmRequest | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const unsub = subscribeAuth((nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const activeRoomId = useMemo(() => {
    if (explicitRoomId) return explicitRoomId;
    if (user) return `team_${user.uid}`;
    return 'team-preview';
  }, [explicitRoomId, user]);

  const {
    state,
    syncStatus,
    isLoading,
    roomError,
    ownedTeams,
    toggleAvailability,
    bulkSetAvailability,
    updateApproval,
    updateMembers,
    renameTeam,
    clearWorkspace,
    createNewTeam,
  } = useFirestoreWorkspace(user, authReady, activeRoomId, weekStart);

  // Merge Firestore owned teams + local bookmarked teams (from shared links)
  const mergedTeams = useMemo(() => {
    const map = new Map<string, SavedTeamBookmark>();
    for (const t of ownedTeams) {
      map.set(t.roomId, t);
    }
    for (const t of localSavedTeams) {
      if (!map.has(t.roomId)) {
        map.set(t.roomId, t);
      }
    }
    if (user && !map.has(`team_${user.uid}`)) {
      map.set(`team_${user.uid}`, { roomId: `team_${user.uid}`, teamName: 'ทีมหลักของฉัน' });
    }
    if (state.roomId && !roomError) {
      map.set(state.roomId, { roomId: state.roomId, teamName: state.teamName });
    }
    return Array.from(map.values());
  }, [ownedTeams, localSavedTeams, user, state.roomId, state.teamName, roomError]);

  useEffect(() => {
    if (!user || !state.roomId || roomError) return;
    setLocalSavedTeams((prev) => {
      const idx = prev.findIndex((t) => t.roomId === state.roomId);
      let next: SavedTeamBookmark[];
      if (idx >= 0) {
        if (prev[idx].teamName === state.teamName) return prev;
        next = prev.map((t) =>
          t.roomId === state.roomId ? { ...t, teamName: state.teamName } : t
        );
      } else {
        next = [...prev, { roomId: state.roomId, teamName: state.teamName }];
      }
      try {
        window.localStorage.setItem(SAVED_TEAMS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage failure
      }
      return next;
    });
  }, [user, state.roomId, state.teamName, roomError]);

  // Keep activeActor valid if members list changes
  useEffect(() => {
    if (
      activeActor !== 'approver' &&
      activeActor !== 'overview' &&
      !state.members.some((m) => m.id === activeActor)
    ) {
      setActiveActor(state.members[0]?.id ?? 'overview');
    }
  }, [state.members, activeActor]);

  const summaries = useMemo(() => computeDaySummaries(state), [state]);
  const totalMembers = state.members.length;

  const topDay = useMemo(() => {
    const ranked = [...summaries]
      .filter((s) => s.rank > 0)
      .sort((a, b) => a.rank - b.rank);
    return ranked[0] ?? null;
  }, [summaries]);

  const approvedDays = useMemo(
    () => summaries.filter((s) => s.approval.status === 'ready'),
    [summaries]
  );

  const syncUrlParams = (nextRoomId: string, nextWeekStart: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('team', nextRoomId);
    url.searchParams.delete('room');
    url.searchParams.set('week', nextWeekStart);
    window.history.replaceState({}, '', url.toString());
  };

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('auth/unauthorized-domain')) {
        setAuthError(
          `โดเมนนี้ (${window.location.hostname}) ยังไม่ได้เพิ่มใน Authorized domains ของ Firebase Authentication`
        );
      } else {
        setAuthError(`เข้าสู่ระบบไม่สำเร็จ: ${msg}`);
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutFirebase();
    setBanner(null);
  };

  const handleSwitchTeam = (nextRoomId: string, nextTeamName?: string) => {
    const safeId = sanitizeRoomId(nextRoomId);
    setExplicitRoomId(safeId);
    syncUrlParams(safeId, weekStart);
    if (nextTeamName) {
      setLocalSavedTeams((prev) => {
        if (prev.some((t) => t.roomId === safeId)) return prev;
        const next = [...prev, { roomId: safeId, teamName: nextTeamName }];
        try {
          window.localStorage.setItem(SAVED_TEAMS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    }
    setBanner({
      type: 'success',
      text: `สลับไปยังห้องทีม "${nextTeamName || safeId}" แล้ว (ข้อมูลแยกอิสระ)`,
    });
  };

  const handleCreatedNewTeam = (newRoomId: string, newTeamName: string) => {
    setLocalSavedTeams((prev) => {
      if (prev.some((t) => t.roomId === newRoomId)) return prev;
      const next = [...prev, { roomId: newRoomId, teamName: newTeamName }];
      try {
        window.localStorage.setItem(SAVED_TEAMS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleShiftWeek = (deltaDays: number) => {
    const next = deltaDays === 0 ? getMondayIso() : addDaysIso(weekStart, deltaDays);
    setWeekStart(next);
    syncUrlParams(activeRoomId, next);
  };

  const handleCopyShareLink = async () => {
    const shareUrl = `${window.location.origin}/?team=${encodeURIComponent(activeRoomId)}&week=${encodeURIComponent(weekStart)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setBanner({
        type: 'success',
        text: `คัดลอกลิงก์ของ "${state.teamName}" แล้ว สามารถส่งให้สมาชิกในทีมนี้เปิดใช้งานร่วมกันได้ทันที`,
      });
    } catch {
      setBanner({
        type: 'error',
        text: 'ไม่สามารถคัดลอกลิงก์อัตโนมัติได้ กรุณาคัดลอก URL จากแถบที่อยู่เบราว์เซอร์',
      });
    }
  };

  const openClearConfirm = (scope: ClearScope, memberId?: MemberId) => {
    if (scope === 'member-availability' && memberId) {
      const targetName = state.members.find((m) => m.id === memberId)?.name ?? 'สมาชิก';
      setClearRequest({
        scope,
        memberId,
        title: `ยืนยันการล้างเวลาว่างของ ${targetName}`,
        description: `เวลาว่างทั้งหมดในสัปดาห์นี้ของ ${targetName} จะถูกล้างออก โดยข้อมูลของสมาชิกคนอื่นและสถานะอนุมัติจะยังคงอยู่`,
        confirmLabel: 'ยืนยันล้างเวลาว่าง',
      });
      return;
    }

    if (scope === 'all-availability') {
      setClearRequest({
        scope,
        title: 'ยืนยันการล้างเวลาว่างของสมาชิกทุกคน',
        description:
          'ช่องเวลาว่างของสมาชิกทุกคนในสัปดาห์นี้จะถูกรีเซ็ตเป็นว่างเปล่า โดยรายชื่อสมาชิกและสถานะการอนุมัติจะยังคงอยู่',
        confirmLabel: 'ล้างเวลาว่างทั้งหมด',
      });
      return;
    }

    if (scope === 'approvals') {
      setClearRequest({
        scope,
        title: 'ยืนยันการล้างสถานะการอนุมัติทั้งหมด',
        description:
          'สถานะการอนุมัติและหมายเหตุของวันจันทร์–อาทิตย์ในสัปดาห์นี้จะถูกตั้งค่ากลับเป็น "รอการอนุมัติ" โดยตารางเวลาว่างจะยังคงอยู่',
        confirmLabel: 'ล้างสถานะอนุมัติ',
      });
      return;
    }

    setClearRequest({
      scope: 'all',
      title: `ยืนยันการล้างข้อมูลทั้งหมดของ "${state.teamName}"`,
      description:
        'ข้อมูลเวลาว่างและสถานะการอนุมัติทั้งหมดของสัปดาห์นี้จะถูกล้างออกจากฐานข้อมูลอย่างถาวร (ทีมอื่นจะไม่ได้รับผลกระทบ)',
      confirmLabel: 'ล้างข้อมูลทั้งหมด',
    });
  };

  const handleConfirmClear = async (
    scope: ClearScope,
    options?: { memberId?: MemberId; resetMembersToDefault?: boolean }
  ) => {
    await clearWorkspace(scope, options);
    setClearRequest(null);
    const messages: Record<ClearScope, string> = {
      'member-availability': 'ล้างเวลาว่างของสมาชิกที่เลือกเรียบร้อยแล้ว',
      'all-availability': 'ล้างเวลาว่างของสมาชิกทุกคนในสัปดาห์นี้เรียบร้อยแล้ว',
      approvals: 'ล้างสถานะการอนุมัติทั้งหมดเรียบร้อยแล้ว',
      all: 'ล้างข้อมูลทั้งหมดของสัปดาห์นี้เรียบร้อยแล้ว',
    };
    setBanner({ type: 'success', text: messages[scope] });
  };

  // Auth loading state
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
          <span>กำลังเตรียมระบบตารางเวลาทีม...</span>
        </div>
      </div>
    );
  }

  // Sign-In screen when unauthenticated
  if (!user) {
    return (
      <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-4 py-3.5 sm:px-6 lg:px-8">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              TeamSync
            </span>
            <span className="text-xs text-slate-500">
              ตารางเช็คเวลาว่างทีมรายสัปดาห์ (08:00–17:00 น.)
            </span>
          </div>
        </header>

        <main className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 shadow-xs">
            <h1 className="font-display text-xl font-bold text-slate-900">
              เข้าสู่ระบบเพื่อใช้งานตารางเวลาทีมแบบเรียลไทม์
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              ลงเวลาว่างช่วง 08:00–17:00 น. วันจันทร์–อาทิตย์ หาวันที่ตรงกันมากที่สุด อนุมัติความพร้อมแบบเรียลไทม์ และแยกข้อมูลแต่ละทีมได้อย่างอิสระ
            </p>

            {explicitRoomId && (
              <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-900">
                คุณกำลังจะเข้าสู่ห้องทีม: <strong className="font-mono-tabular">{explicitRoomId}</strong>
              </div>
            )}

            {authError && (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                {authError}
              </div>
            )}

            <button
              type="button"
              onClick={handleSignIn}
              disabled={isSigningIn}
              className="mt-6 inline-flex h-11 w-full items-center justify-center gap-3 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              {isSigningIn ? (
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
              ) : (
                <svg className="h-4 w-4" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
              )}
              <span>{isSigningIn ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบด้วย Google'}</span>
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-4 py-3.5 sm:px-6 lg:px-8">
          {/* Zone 1: Single-line brand wordmark */}
          <a
            href="/"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            TeamSync
          </a>

          {/* Zone 2: Concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('schedule')}
              className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'schedule'
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              ตารางรายสัปดาห์
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('matches')}
              className={`border-b-2 py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'matches'
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              สรุปวันที่ตรงกัน
            </button>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setIsTeamModalOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>จัดการทีม / แชร์ลิงก์ทีมอื่น</span>
            </button>
          </div>
        </div>

        {/* Mobile Nav Strip */}
        <div className="flex items-center gap-4 border-t border-slate-100 px-4 py-2 md:hidden overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('schedule')}
            className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
              activeTab === 'schedule' ? 'text-blue-600' : 'text-slate-600'
            }`}
          >
            ตารางรายสัปดาห์
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('matches')}
            className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
              activeTab === 'matches' ? 'text-blue-600' : 'text-slate-600'
            }`}
          >
            สรุปวันที่ตรงกัน
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Workspace Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              {state.teamName} — ตารางเวลาว่างรายสัปดาห์
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>รหัสห้อง: {state.roomId}</span>
              <span aria-hidden="true">·</span>
              <span>สมาชิก {totalMembers} คน</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">08:00 – 17:00 น.</span>
              <span aria-hidden="true">·</span>
              <span>จันทร์ – อาทิตย์</span>
              <span aria-hidden="true">·</span>
              <span
                className={`inline-flex items-center gap-1.5 font-medium ${
                  syncStatus === 'connected'
                    ? 'text-emerald-700'
                    : syncStatus === 'error'
                      ? 'text-red-700'
                      : 'text-amber-700'
                }`}
              >
                {syncStatus === 'connected' && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                )}
                <span>
                  {syncStatus === 'connected'
                    ? 'ซิงค์เรียลไทม์ผ่าน Firestore'
                    : syncStatus === 'error'
                      ? 'ไม่สามารถเชื่อมต่อห้องทีมนี้ได้'
                      : 'กำลังเชื่อมต่อฐานข้อมูล...'}
                </span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Week Switcher */}
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => handleShiftWeek(-7)}
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                aria-label="สัปดาห์ก่อนหน้า"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => handleShiftWeek(0)}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Calendar className="h-3.5 w-3.5 text-slate-500" />
                <span>{formatWeekRangeThai(weekStart)}</span>
              </button>
              <button
                type="button"
                onClick={() => handleShiftWeek(7)}
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                aria-label="สัปดาห์ถัดไป"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>คัดลอกลิงก์ทีมนี้</span>
              <Copy className="h-3 w-3 text-slate-400" />
            </button>

            <button
              type="button"
              onClick={() => openClearConfirm('all-availability')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700 whitespace-nowrap shrink-0"
            >
              <Eraser className="h-3.5 w-3.5" />
              <span>ล้างเวลาว่าง</span>
            </button>

            <button
              type="button"
              onClick={() => openClearConfirm('approvals')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700 whitespace-nowrap shrink-0"
            >
              <Eraser className="h-3.5 w-3.5" />
              <span>ล้างสถานะอนุมัติ</span>
            </button>

            <button
              type="button"
              onClick={() => openClearConfirm('all')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>ล้างข้อมูลทั้งหมด</span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              title={user.email ?? undefined}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>ออกจากระบบ</span>
            </button>
          </div>
        </div>

        {/* Invalid room error recovery */}
        {roomError && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <span>{roomError}</span>
            <button
              type="button"
              onClick={() => handleSwitchTeam(`team_${user.uid}`, 'ทีมหลักของฉัน')}
              className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800"
            >
              กลับไปที่ทีมหลักของฉัน
            </button>
          </div>
        )}

        {/* Non-blocking Status Banner */}
        {banner && (
          <div
            className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3 text-sm ${
              banner.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-medium underline shrink-0"
            >
              ปิด
            </button>
          </div>
        )}

        {/* 4-Column KPI Summary Strip */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">วันที่ตรงกันมากที่สุด</div>
            <div className="mt-1.5 font-display text-lg font-semibold text-slate-900">
              {topDay ? `${topDay.label} (${topDay.dateDisplay})` : 'ยังไม่มีข้อมูลเวลาว่าง'}
            </div>
            <div className="mt-1 font-mono-tabular text-xs text-slate-600">
              {topDay
                ? topDay.fullMatchSlots.length > 0
                  ? `ว่างตรงกัน ${totalMembers}/${totalMembers} จำนวน ${topDay.fullMatchSlots.length} ชั่วโมง`
                  : `ว่างสูงสุด ${topDay.bestSlotCount}/${totalMembers} คน`
                : 'ข้อมูลถูกบันทึกไว้อัตโนมัติจนกว่าจะกดล้าง'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">ช่วงเวลาแนะนำสูงสุด</div>
            <div className="mt-1.5 font-mono-tabular text-lg font-semibold text-emerald-700">
              {topDay?.bestSlot ? `${topDay.bestSlot} น.` : '—'}
            </div>
            <div className="mt-1 font-mono-tabular text-xs text-slate-600">
              {topDay?.bestSlot
                ? `พร้อมกัน ${topDay.bestSlotCount}/${totalMembers} คน`
                : 'รอสมาชิกลงเวลาว่าง'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">
              สถานะอนุมัติพร้อมนัดหมาย (เรียลไทม์)
            </div>
            <div className="mt-1.5 font-mono-tabular text-lg font-semibold text-slate-900">
              {approvedDays.length} / 7 วัน
            </div>
            <div className="mt-1 truncate text-xs text-slate-600">
              {approvedDays.length > 0
                ? `${approvedDays
                    .map(
                      (d) =>
                        `${d.shortLabel}${d.approval.approvedSlot ? ` ${d.approval.approvedSlot}` : ''}`
                    )
                    .join(' · ')}`
                : APPROVAL_STATUS_META.pending.label}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">พื้นที่ข้อมูลทีม & สมาชิก</div>
            <div className="mt-1.5 flex items-center gap-1.5 truncate font-display text-base font-semibold text-slate-900">
              <Users className="h-4 w-4 shrink-0 text-blue-600" />
              <span className="truncate">
                {state.teamName} ({totalMembers} คน)
              </span>
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-xs">
              <span className="text-slate-500">ข้อมูลแยกอิสระต่อทีม</span>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() => setIsTeamModalOpen(true)}
                className="font-medium text-blue-600 hover:underline"
              >
                สลับหรือสร้างทีมใหม่
              </button>
            </div>
          </div>
        </div>

        {/* Active View Content */}
        {isLoading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8">
            <div className="h-5 w-48 animate-pulse rounded bg-slate-200" />
            <div className="mt-4 space-y-2">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="h-10 w-full animate-pulse rounded bg-slate-100" />
              ))}
            </div>
          </div>
        ) : activeTab === 'schedule' ? (
          <WeeklyAvailabilityGrid
            state={state}
            summaries={summaries}
            activeActor={activeActor}
            onChangeActor={setActiveActor}
            onToggleSlot={toggleAvailability}
            onBulkSet={bulkSetAvailability}
            onUpdateApproval={updateApproval}
            onUpdateMembers={updateMembers}
            onRequestClear={openClearConfirm}
            defaultApproverName={user.displayName || user.email || 'ผู้อนุมัติ'}
          />
        ) : (
          <BestMatchSummary
            summaries={summaries}
            totalMembers={totalMembers}
            defaultApproverName={user.displayName || user.email || 'ผู้อนุมัติ'}
            onUpdateApproval={updateApproval}
          />
        )}
      </main>

      <TeamWorkspaceModal
        isOpen={isTeamModalOpen}
        currentRoomId={activeRoomId}
        currentTeamName={state.teamName}
        savedTeams={mergedTeams}
        onClose={() => setIsTeamModalOpen(false)}
        onSwitchTeam={handleSwitchTeam}
        onRenameCurrentTeam={(nextName) => {
          void renameTeam(nextName);
          setBanner({ type: 'success', text: `เปลี่ยนชื่อทีมเป็น "${nextName}" แล้ว` });
        }}
        onCreateTeam={createNewTeam}
        onCreatedNewTeam={handleCreatedNewTeam}
      />

      <ClearDataModal
        request={clearRequest}
        onCancel={() => setClearRequest(null)}
        onConfirm={(scope, options) => void handleConfirmClear(scope, options)}
      />
    </div>
  );
}
