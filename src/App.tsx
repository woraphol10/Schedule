import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  Layers,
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
import { usePortableWorkspace } from './hooks/usePortableWorkspace.ts';
import {
  buildTeamRoomLink,
  buildTeamSnapshotLink,
  decodeWorkspaceSnapshot,
} from './lib/shareSnapshot.ts';
import {
  addDaysIso,
  APPROVAL_STATUS_META,
  computeDaySummaries,
  createDefaultMembers,
  createInitialWorkspaceState,
  formatWeekRangeThai,
  getMondayIso,
  sanitizeRoomId,
} from './shared/schedule.ts';
import type { ClearScope, MemberId, WorkspaceState } from './shared/schedule.ts';

type ActiveTab = 'schedule' | 'matches';

const DEFAULT_ROOM_ID = 'team-default';
const DEFAULT_TEAM_NAME = 'ทีมหลักของฉัน';
const SAVED_TEAMS_KEY = 'teamsync_saved_teams_v3';

function getInitialRoomId(): string {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('team') ?? params.get('room');
  if (raw) return sanitizeRoomId(raw);
  const snap = decodeWorkspaceSnapshot(window.location.hash);
  if (snap?.roomId) return snap.roomId;
  return DEFAULT_ROOM_ID;
}

function getInitialWeekStart(): string {
  const params = new URLSearchParams(window.location.search);
  const w = params.get('week');
  if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) return w;
  const snap = decodeWorkspaceSnapshot(window.location.hash);
  if (snap?.weekStart) return snap.weekStart;
  return getMondayIso();
}

function loadSavedTeams(): SavedTeamBookmark[] {
  try {
    const raw = window.localStorage.getItem(SAVED_TEAMS_KEY);
    const parsed = raw ? (JSON.parse(raw) as SavedTeamBookmark[]) : [];
    const list = Array.isArray(parsed)
      ? parsed.filter(
          (item) => item && typeof item.roomId === 'string' && typeof item.teamName === 'string'
        )
      : [];
    if (!list.some((t) => t.roomId === DEFAULT_ROOM_ID)) {
      return [{ roomId: DEFAULT_ROOM_ID, teamName: DEFAULT_TEAM_NAME }, ...list];
    }
    return list;
  } catch {
    return [{ roomId: DEFAULT_ROOM_ID, teamName: DEFAULT_TEAM_NAME }];
  }
}

export default function App() {
  const [activeRoomId, setActiveRoomId] = useState<string>(getInitialRoomId);
  const [weekStart, setWeekStart] = useState<string>(getInitialWeekStart);
  const [activeTab, setActiveTab] = useState<ActiveTab>('schedule');
  const [activeActor, setActiveActor] = useState<ActiveActor>('m1');

  const [savedTeams, setSavedTeams] = useState<SavedTeamBookmark[]>(loadSavedTeams);
  const [isTeamModalOpen, setIsTeamModalOpen] = useState(false);
  const [clearRequest, setClearRequest] = useState<ClearConfirmRequest | null>(null);
  const [copiedMode, setCopiedMode] = useState<'snapshot' | 'room' | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const {
    state,
    syncMode,
    importedSnapshotNotice,
    dismissSnapshotNotice,
    toggleAvailability,
    bulkSetAvailability,
    updateApproval,
    updateMembers,
    renameTeam,
    clearWorkspace,
    createNewTeam,
  } = usePortableWorkspace(activeRoomId, weekStart, activeActor);

  // Persist current team bookmark & friendly default name for main team
  useEffect(() => {
    if (
      state.roomId === DEFAULT_ROOM_ID &&
      state.teamName === `ทีม ${DEFAULT_ROOM_ID}`
    ) {
      renameTeam(DEFAULT_TEAM_NAME);
      return;
    }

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
  }, [state.roomId, state.teamName, renameTeam]);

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
      text: `สลับไปยังห้องทีม "${nextTeamName || safeId}" แล้ว (ข้อมูลแยกอิสระ)`,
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

  const handleCopyShareLink = async (mode: 'snapshot' | 'room') => {
    const shareUrl =
      mode === 'snapshot'
        ? buildTeamSnapshotLink(state)
        : buildTeamRoomLink(activeRoomId, weekStart);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(null), 1800);
      setBanner({
        type: 'success',
        text:
          mode === 'snapshot'
            ? `คัดลอกลิงก์พร้อมข้อมูลล่าสุดของ "${state.teamName}" แล้ว ส่งให้เพื่อนเปิดดูและใช้งานต่อได้ทันที`
            : `คัดลอกลิงก์ห้อง "${state.teamName}" แล้ว ส่งให้ทีมอื่นเปิดใช้งานแยกอิสระได้ทันที`,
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
        'ข้อมูลเวลาว่างและสถานะการอนุมัติทั้งหมดของสัปดาห์นี้จะถูกล้างออกจากเว็บ (ทีมอื่นจะไม่ได้รับผลกระทบ)',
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
    syncMode === 'server-connected'
      ? 'ซิงค์เรียลไทม์ผ่านเซิร์ฟเวอร์'
      : syncMode === 'server-connecting'
        ? 'บันทึกข้อมูลในเว็บ · กำลังเชื่อมต่อเซิร์ฟเวอร์'
        : 'บันทึกข้อมูลในเว็บอัตโนมัติ (อยู่ถาวรจนกว่าจะกดล้าง)';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar: 3 balanced zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-4 py-3.5 sm:px-6 lg:px-8">
          {/* Zone 1: Brand Wordmark */}
          <a
            href={window.location.pathname || '/'}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            TeamSync
          </a>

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
              <span className="font-mono-tabular">08:00 – 17:00 น.</span>
              <span aria-hidden="true">·</span>
              <span>จันทร์ – อาทิตย์</span>
              <span aria-hidden="true">·</span>
              <span
                className={`font-medium ${
                  syncMode === 'server-connected' ? 'text-emerald-700' : 'text-blue-700'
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
              onClick={() => void handleCopyShareLink('snapshot')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
            >
              {copiedMode === 'snapshot' ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Share2 className="h-3.5 w-3.5" />
              )}
              <span>
                {copiedMode === 'snapshot' ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์พร้อมข้อมูล'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopyShareLink('room')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {copiedMode === 'room' ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-slate-400" />
              )}
              <span>{copiedMode === 'room' ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์ห้อง'}</span>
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
          </div>
        </div>

        {/* Snapshot Import Notice */}
        {importedSnapshotNotice && (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            <span>
              โหลดข้อมูลตารางเวลาจากลิงก์ที่แชร์เรียบร้อยแล้ว และบันทึกไว้ในเบราว์เซอร์นี้แล้ว (ข้อมูลจะยังคงอยู่จนกว่าจะกดล้าง)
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
                : 'ข้อมูลจะถูกบันทึกไว้ในเว็บจนกว่าจะกดล้าง'}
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
      />

      <ClearDataModal
        request={clearRequest}
        onCancel={() => setClearRequest(null)}
        onConfirm={handleConfirmClear}
      />
    </div>
  );
}
