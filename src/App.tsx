import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Layers,
  Share2,
  Users,
} from 'lucide-react';
import { BestMatchSummary } from './components/BestMatchSummary.tsx';
import { ClearDataModal } from './components/ClearDataModal.tsx';
import type { ClearConfirmRequest } from './components/ClearDataModal.tsx';
import { MemberDetailsModal } from './components/MemberDetailsModal.tsx';
import { TeamWorkspaceModal } from './components/TeamWorkspaceModal.tsx';
import type { SavedTeamBookmark } from './components/TeamWorkspaceModal.tsx';
import { WeeklyAvailabilityGrid } from './components/WeeklyAvailabilityGrid.tsx';
import type { ActiveActor } from './components/WeeklyAvailabilityGrid.tsx';
import { usePortableWorkspace } from './hooks/usePortableWorkspace.ts';
import { buildTeamRoomLink, decodeWorkspaceSnapshot } from './lib/shareSnapshot.ts';
import {
  addDaysIso,
  computeDaySummaries,
  createDefaultMembers,
  createInitialWorkspaceState,
  formatApprovedSlotsThai,
  formatWeekRangeThai,
  getMemberColor,
  getMondayIso,
  sanitizeRoomId,
} from './shared/schedule.ts';
import type { ClearScope, MemberId, WorkspaceState } from './shared/schedule.ts';

type ActiveTab = 'schedule' | 'matches';

const DEFAULT_TEAM_NAME = 'ทีมหลักของฉัน';
const PERSONAL_ROOM_KEY = 'teamsync_my_default_room_v3';
const SAVED_TEAMS_KEY = 'teamsync_saved_teams_v3';

function getOrCreatePersonalRoomId(): string {
  try {
    const existing = window.localStorage.getItem(PERSONAL_ROOM_KEY);
    if (existing) return sanitizeRoomId(existing);
    const created = `team-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
    window.localStorage.setItem(PERSONAL_ROOM_KEY, created);
    return created;
  } catch {
    return `team-${Math.random().toString(36).slice(2, 8)}`;
  }
}

function getInitialRoomId(personalRoomId: string): string {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('team') ?? params.get('room');
  if (raw) return sanitizeRoomId(raw);
  const snap = decodeWorkspaceSnapshot(window.location.hash);
  if (snap?.roomId) return snap.roomId;
  return personalRoomId;
}

function getInitialWeekStart(): string {
  const params = new URLSearchParams(window.location.search);
  const w = params.get('week');
  if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) return w;
  const snap = decodeWorkspaceSnapshot(window.location.hash);
  if (snap?.weekStart) return snap.weekStart;
  return getMondayIso();
}

function loadSavedTeams(personalRoomId: string): SavedTeamBookmark[] {
  try {
    const raw = window.localStorage.getItem(SAVED_TEAMS_KEY);
    const parsed = raw ? (JSON.parse(raw) as SavedTeamBookmark[]) : [];
    const list = Array.isArray(parsed)
      ? parsed.filter(
          (item) => item && typeof item.roomId === 'string' && typeof item.teamName === 'string'
        )
      : [];
    if (!list.some((t) => t.roomId === personalRoomId)) {
      return [{ roomId: personalRoomId, teamName: DEFAULT_TEAM_NAME }, ...list];
    }
    return list;
  } catch {
    return [{ roomId: personalRoomId, teamName: DEFAULT_TEAM_NAME }];
  }
}

export default function App() {
  const [personalRoomId] = useState<string>(getOrCreatePersonalRoomId);
  const [activeRoomId, setActiveRoomId] = useState<string>(() => getInitialRoomId(personalRoomId));
  const [weekStart, setWeekStart] = useState<string>(getInitialWeekStart);
  const [activeTab, setActiveTab] = useState<ActiveTab>('schedule');
  const [activeActor, setActiveActor] = useState<ActiveActor>('m1');

  const [savedTeams, setSavedTeams] = useState<SavedTeamBookmark[]>(() =>
    loadSavedTeams(personalRoomId)
  );
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [isMemberModalOpen, setIsMemberModalOpen] = useState(false);
  const [clearRequest, setClearRequest] = useState<ClearConfirmRequest | null>(null);
  const [copiedRoomLink, setCopiedRoomLink] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const {
    state,
    syncMode,
    syncError,
    importedSnapshotNotice,
    dismissSnapshotNotice,
    toggleAvailability,
    bulkSetAvailability,
    updateApproval,
    updateMembers,
    renameTeam,
    clearWorkspace,
    createNewTeam,
  } = usePortableWorkspace(
    activeRoomId,
    weekStart,
    activeActor,
    activeRoomId === personalRoomId ? DEFAULT_TEAM_NAME : undefined
  );

  // Ensure URL always reflects current ?team=...&week=... so copying address bar shares the live room
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('team') !== activeRoomId || params.get('week') !== weekStart) {
      const url = new URL(window.location.href);
      url.searchParams.set('team', activeRoomId);
      url.searchParams.delete('room');
      url.searchParams.set('week', weekStart);
      window.history.replaceState({}, '', url.toString());
    }
  }, [activeRoomId, weekStart]);

  // Persist current team bookmark in localStorage
  useEffect(() => {
    if (state.roomId !== activeRoomId) return;
    setSavedTeams((prev) => {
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
  }, [state.roomId, state.teamName, activeRoomId]);

  // Keep activeActor valid when members change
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

  const pendingDays = useMemo(
    () => summaries.filter((s) => s.approval.status === 'pending'),
    [summaries]
  );

  const unavailableDays = useMemo(
    () => summaries.filter((s) => s.approval.status === 'unavailable'),
    [summaries]
  );

  const syncUrlParams = (nextRoomId: string, nextWeekStart: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('team', nextRoomId);
    url.searchParams.delete('room');
    url.searchParams.set('week', nextWeekStart);
    url.hash = '';
    window.history.replaceState({}, '', url.toString());
  };

  const handleSwitchTeam = (nextRoomId: string, nextTeamName?: string) => {
    const safeId = sanitizeRoomId(nextRoomId);
    setActiveRoomId(safeId);
    syncUrlParams(safeId, weekStart);
    if (nextTeamName) {
      setSavedTeams((prev) => {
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
      text: `สลับไปยังห้องทีม "${nextTeamName || safeId}" แล้ว (ข้อมูลซิงค์แยกอิสระ)`,
    });
  };

  const handleCreatedNewTeam = (newRoomId: string, newTeamName: string) => {
    setSavedTeams((prev) => {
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

  const handleDeleteSavedTeam = (roomIdToDelete: string) => {
    const safeId = sanitizeRoomId(roomIdToDelete);
    const remaining = savedTeams.filter((t) => t.roomId !== safeId);
    if (remaining.length === 0) return;

    const deletedName = savedTeams.find((t) => t.roomId === safeId)?.teamName ?? safeId;

    try {
      const wsPrefix = `teamsync_ws_v3::${safeId}::`;
      for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
        const key = window.localStorage.key(i);
        if (key && (key.startsWith(wsPrefix) || key === `teamsync_profile_v3::${safeId}`)) {
          window.localStorage.removeItem(key);
        }
      }
      window.localStorage.setItem(SAVED_TEAMS_KEY, JSON.stringify(remaining));
    } catch {
      // ignore storage failure
    }

    setSavedTeams(remaining);

    if (activeRoomId === safeId) {
      const fallback = remaining[0];
      setActiveRoomId(fallback.roomId);
      syncUrlParams(fallback.roomId, weekStart);
    }

    setBanner({
      type: 'success',
      text: `ลบทีม "${deletedName}" ออกจากรายการที่บันทึกไว้เรียบร้อยแล้ว`,
    });
  };

  const handleCreateTeamWithState = async (
    teamName: string,
    memberCount: number
  ): Promise<{ roomId: string; teamName: string; initialState: WorkspaceState }> => {
    const created = await createNewTeam(teamName, memberCount);
    const initialState = createInitialWorkspaceState(
      created.roomId,
      weekStart,
      created.teamName,
      createDefaultMembers(memberCount)
    );
    return { ...created, initialState };
  };

  const handleShiftWeek = (deltaDays: number) => {
    const next = deltaDays === 0 ? getMondayIso() : addDaysIso(weekStart, deltaDays);
    setWeekStart(next);
    syncUrlParams(activeRoomId, next);
  };

  const handleCopyRealtimeLink = async () => {
    const shareUrl = buildTeamRoomLink(activeRoomId, weekStart);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedRoomLink(true);
      window.setTimeout(() => setCopiedRoomLink(false), 1800);
      setBanner({
        type: 'success',
        text: `คัดลอกลิงก์ของ "${state.teamName}" แล้ว สมาชิกทุกคนที่เปิดลิงก์นี้จะเห็นและแก้ไขข้อมูลอัปเดตตรงกันแบบเรียลไทม์`,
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
        'ข้อมูลเวลาว่างและสถานะการอนุมัติทั้งหมดของสัปดาห์นี้จะถูกล้างออก (ทีมอื่นจะไม่ได้รับผลกระทบ)',
      confirmLabel: 'ล้างข้อมูลทั้งหมด',
    });
  };

  const handleConfirmClear = (
    scope: ClearScope,
    options?: { memberId?: MemberId; resetMembersToDefault?: boolean }
  ) => {
    clearWorkspace(scope, options);
    setClearRequest(null);
    const messages: Record<ClearScope, string> = {
      'member-availability': 'ล้างเวลาว่างของสมาชิกที่เลือกเรียบร้อยแล้ว',
      'all-availability': 'ล้างเวลาว่างของสมาชิกทุกคนในสัปดาห์นี้เรียบร้อยแล้ว',
      approvals: 'ล้างสถานะการอนุมัติทั้งหมดเรียบร้อยแล้ว',
      all: 'ล้างข้อมูลทั้งหมดของสัปดาห์นี้เรียบร้อยแล้ว',
    };
    setBanner({ type: 'success', text: messages[scope] });
  };

  const syncLabel =
    syncMode === 'cloud-synced'
      ? 'ซิงค์เรียลไทม์อัตโนมัติ'
      : syncMode === 'connecting'
        ? 'กำลังเชื่อมต่อซิงค์เรียลไทม์...'
        : 'ออฟไลน์ — บันทึกในเว็บชั่วคราว';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar: 3 balanced zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-4 py-3.5 sm:px-6 lg:px-8">
          {/* Zone 2: Navigation */}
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

          {/* Zone 3: Primary Action */}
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
              <span className="font-mono-tabular">07:00 – 18:00 น.</span>
              <span aria-hidden="true">·</span>
              <span>จันทร์ – อาทิตย์</span>
              <span aria-hidden="true">·</span>
              <span
                className={`font-medium ${
                  syncMode === 'cloud-synced'
                    ? 'text-emerald-700'
                    : syncMode === 'connecting'
                      ? 'text-amber-700'
                      : 'text-slate-600'
                }`}
              >
                {syncLabel}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
              onClick={() => void handleCopyRealtimeLink()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
            >
              {copiedRoomLink ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Share2 className="h-3.5 w-3.5" />
              )}
              <span>{copiedRoomLink ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกลิงก์ทีมนี้'}</span>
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
          </div>
        </div>

        {/* Sync Error Alert (if offline/connection blocked) */}
        {syncError && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {syncError}
          </div>
        )}

        {/* Snapshot Import Notice */}
        {importedSnapshotNotice && (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            <span>
              โหลดข้อมูลตารางเวลาจากลิงก์เรียบร้อยแล้ว และซิงค์เข้าห้องทีมนี้ให้อัตโนมัติ
            </span>
            <button
              type="button"
              onClick={dismissSnapshotNotice}
              className="text-xs font-medium underline shrink-0"
            >
              รับทราบ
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
          {/* Card 1: Daily availability summary (how many people free each day) */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-medium text-slate-500">สรุปจำนวนคนว่างในแต่ละวัน</div>
              {topDay && (
                <span className="font-mono-tabular text-[11px] font-semibold text-emerald-700">
                  สูงสุด: {topDay.shortLabel}
                </span>
              )}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              {summaries.map((item) => {
                const isFull = item.bestSlotCount === totalMembers && totalMembers > 0;
                return (
                  <div
                    key={`kpi-day-${item.day}`}
                    className="flex items-center justify-between gap-1.5"
                  >
                    <span className="truncate text-slate-700">{item.shortLabel}</span>
                    <span
                      className={`font-mono-tabular shrink-0 font-semibold ${
                        isFull
                          ? 'text-emerald-700'
                          : item.bestSlotCount > 0
                            ? 'text-blue-700'
                            : 'text-slate-400'
                      }`}
                    >
                      {item.bestSlotCount}/{totalMembers} คน
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Card 2: Chronological approved days and times */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">
              วันและเวลาที่ได้รับการอนุมัติ
            </div>
            {approvedDays.length > 0 ? (
              <div className="mt-2 max-h-28 space-y-1.5 overflow-y-auto pr-0.5 text-xs">
                {approvedDays.map((d) => {
                  const formatted = formatApprovedSlotsThai(d.approval.approvedSlot);
                  return (
                    <div
                      key={`kpi-approved-${d.day}`}
                      className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-b border-slate-100 pb-1 last:border-b-0 last:pb-0"
                    >
                      <span className="font-semibold text-slate-900">
                        {d.shortLabel} ({d.dateDisplay})
                      </span>
                      <span className="font-mono-tabular font-semibold text-emerald-700">
                        {formatted || 'ยังไม่ระบุเวลา'}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="mt-2 text-xs text-slate-500">
                ยังไม่มีวันและเวลาที่ได้รับการอนุมัติในสัปดาห์นี้
              </div>
            )}
          </div>

          {/* Card 3: Approved count vs Pending approval count */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">สถานะอนุมัติพร้อมนัดหมาย</div>
            <div className="mt-2 grid grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2">
                <div className="text-[11px] font-medium text-emerald-800">อนุมัติแล้ว</div>
                <div className="font-mono-tabular text-lg font-bold text-emerald-700">
                  {approvedDays.length} วัน
                </div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2">
                <div className="text-[11px] font-medium text-amber-800">รออนุมัติ</div>
                <div className="font-mono-tabular text-lg font-bold text-amber-700">
                  {pendingDays.length} วัน
                </div>
              </div>
            </div>
            {unavailableDays.length > 0 && (
              <div className="mt-1.5 font-mono-tabular text-[11px] text-red-700">
                ยังไม่พร้อมนัดหมาย {unavailableDays.length} วัน
              </div>
            )}
          </div>

          {/* Card 4: Clickable Team & Member Details */}
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-medium text-slate-500">พื้นที่ข้อมูลทีม & สมาชิก</div>
              <button
                type="button"
                onClick={() => setIsTeamModalOpen(true)}
                className="text-[11px] font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0"
              >
                สลับ / สร้างทีม
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsMemberModalOpen(true)}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50/70 p-2 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/40"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 font-display text-sm font-semibold text-slate-900">
                  <Users className="h-4 w-4 shrink-0 text-blue-600" />
                  <span className="truncate">
                    {state.teamName} ({totalMembers} คน)
                  </span>
                </span>
                <span className="text-[11px] font-semibold text-blue-700 whitespace-nowrap shrink-0">
                  ใส่รายละเอียด
                </span>
              </div>
              <div className="mt-1.5 max-h-14 space-y-0.5 overflow-y-auto text-[11px] text-slate-600">
                {state.members.map((m, idx) => {
                  const palette = getMemberColor(m, idx);
                  return (
                    <div key={`kpi-member-${m.id}`} className="flex items-center gap-1.5 truncate">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${palette.dot}`} />
                      <span className="truncate font-medium text-slate-800">
                        {idx + 1}. {m.name}
                      </span>
                      {m.code && (
                        <span className="font-mono-tabular shrink-0 text-slate-500">
                          · รหัส {m.code}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </button>
          </div>
        </div>

        {/* Active View Content */}
        {activeTab === 'schedule' ? (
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
            defaultApproverName="ผู้อนุมัติ"
          />
        ) : (
          <BestMatchSummary
            summaries={summaries}
            totalMembers={totalMembers}
            defaultApproverName="ผู้อนุมัติ"
            isApprover={activeActor === 'approver'}
            onSwitchToApprover={() => setActiveActor('approver')}
            onUpdateApproval={updateApproval}
          />
        )}
      </main>

      <TeamWorkspaceModal
        isOpen={isTeamModalOpen}
        currentState={state}
        savedTeams={savedTeams}
        onClose={() => setIsTeamModalOpen(false)}
        onSwitchTeam={handleSwitchTeam}
        onRenameCurrentTeam={(nextName) => {
          renameTeam(nextName);
          setBanner({ type: 'success', text: `เปลี่ยนชื่อทีมเป็น "${nextName}" แล้ว` });
        }}
        onCreateTeam={handleCreateTeamWithState}
        onCreatedNewTeam={handleCreatedNewTeam}
        onDeleteSavedTeam={handleDeleteSavedTeam}
        onRequestClear={(scope) => openClearConfirm(scope)}
      />

      <MemberDetailsModal
        isOpen={isMemberModalOpen}
        teamName={state.teamName}
        members={state.members}
        onClose={() => setIsMemberModalOpen(false)}
        onSaveMembers={(nextMembers) => {
          updateMembers(nextMembers);
          setBanner({ type: 'success', text: 'บันทึกรายละเอียดสมาชิกในทีมเรียบร้อยแล้ว' });
        }}
      />

      <ClearDataModal
        request={clearRequest}
        onCancel={() => setClearRequest(null)}
        onConfirm={handleConfirmClear}
      />
    </div>
  );
}
