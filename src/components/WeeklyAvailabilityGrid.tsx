import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eraser,
  MessageSquareText,
  Plus,
  ShieldCheck,
  Trash2,
  UserCog,
  Users,
  XCircle,
} from 'lucide-react';
import {
  addDaysIso,
  APPROVAL_STATUS_META,
  DAYS,
  formatApprovedSlotsThai,
  formatThaiDateShort,
  MAX_MEMBERS,
  MIN_MEMBERS,
  parseApprovedSlots,
  serializeApprovedSlots,
  TIME_SLOTS,
} from '../shared/schedule.ts';
import type {
  ApprovalStatus,
  ClearScope,
  DayApproval,
  DayKey,
  DayMatchSummary,
  MemberId,
  TeamMember,
  TimeSlotId,
  WorkspaceState,
} from '../shared/schedule.ts';

export type ActiveActor = MemberId | 'approver' | 'overview';

interface WeeklyAvailabilityGridProps {
  state: WorkspaceState;
  summaries: DayMatchSummary[];
  activeActor: ActiveActor;
  onChangeActor: (actor: ActiveActor) => void;
  onToggleSlot: (day: DayKey, slot: TimeSlotId, memberId: MemberId, available: boolean) => void;
  onBulkSet: (
    memberId: MemberId,
    updates: Array<{ day: DayKey; slot: TimeSlotId; available: boolean }>
  ) => void;
  onUpdateApproval: (
    day: DayKey,
    status: ApprovalStatus,
    approvedSlot: string,
    approverName: string,
    note: string
  ) => void;
  onUpdateMembers: (members: TeamMember[]) => void;
  onRequestClear: (scope: ClearScope, memberId?: MemberId) => void;
  defaultApproverName: string;
}

const COLOR_PALETTE = [
  { id: 'blue', label: 'น้ำเงิน', dot: 'bg-blue-600', text: 'text-blue-700' },
  { id: 'teal', label: 'เขียวน้ำทะเล', dot: 'bg-teal-600', text: 'text-teal-700' },
  { id: 'indigo', label: 'คราม', dot: 'bg-indigo-600', text: 'text-indigo-700' },
  { id: 'violet', label: 'ม่วง', dot: 'bg-violet-600', text: 'text-violet-700' },
  { id: 'rose', label: 'แดงกุหลาบ', dot: 'bg-rose-600', text: 'text-rose-700' },
  { id: 'sky', label: 'ฟ้า', dot: 'bg-sky-600', text: 'text-sky-700' },
  { id: 'cyan', label: 'ฟ้าอมเขียว', dot: 'bg-cyan-700', text: 'text-cyan-800' },
  { id: 'fuchsia', label: 'บานเย็น', dot: 'bg-fuchsia-600', text: 'text-fuchsia-700' },
  { id: 'orange', label: 'ส้ม', dot: 'bg-orange-600', text: 'text-orange-700' },
  { id: 'emerald', label: 'เขียวมรกต', dot: 'bg-emerald-700', text: 'text-emerald-800' },
  { id: 'slate', label: 'เทาเข้ม', dot: 'bg-slate-700', text: 'text-slate-800' },
  { id: 'pink', label: 'ชมพู', dot: 'bg-pink-600', text: 'text-pink-700' },
];

function getMemberColor(member: TeamMember | null | undefined, index: number) {
  if (member?.color) {
    const matched = COLOR_PALETTE.find((c) => c.id === member.color);
    if (matched) return matched;
  }
  return COLOR_PALETTE[Math.max(0, index) % COLOR_PALETTE.length];
}

function formatTimeOnlyThai(iso: string | null): string {
  if (!iso) return 'ยังไม่อัปเดต';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return 'อัปเดตแล้ว';
  }
}

function formatSlotRanges(slots: TimeSlotId[]): string {
  if (slots.length === 0) return 'ไม่ว่างตลอดวัน';
  if (slots.length === TIME_SLOTS.length) return '07:00–18:00 น. (ทั้งวัน)';

  const slotSet = new Set(slots);
  const ranges: Array<{ start: string; end: string }> = [];

  for (const slot of TIME_SLOTS) {
    if (!slotSet.has(slot.id)) continue;
    const prev = ranges[ranges.length - 1];
    if (prev && prev.end === slot.start) {
      prev.end = slot.end;
    } else {
      ranges.push({ start: slot.start, end: slot.end });
    }
  }

  return `${ranges.map((r) => `${r.start}–${r.end}`).join(', ')} น.`;
}

export const WeeklyAvailabilityGrid: React.FC<WeeklyAvailabilityGridProps> = ({
  state,
  summaries,
  activeActor,
  onChangeActor,
  onToggleSlot,
  onBulkSet,
  onUpdateApproval,
  onUpdateMembers,
  onRequestClear,
  defaultApproverName,
}) => {
  const [dragMode, setDragMode] = useState<boolean | null>(null);
  const [editingMembers, setEditingMembers] = useState(false);
  const [draftMembers, setDraftMembers] = useState<TeamMember[]>(state.members);
  const [editingApprovalDay, setEditingApprovalDay] = useState<DayKey | null>(null);
  const [showHourlyInApprover, setShowHourlyInApprover] = useState(false);
  const [approvalDraft, setApprovalDraft] = useState<{
    status: ApprovalStatus;
    approvedSlots: TimeSlotId[];
    approverName: string;
    note: string;
  }>({
    status: 'ready',
    approvedSlots: [],
    approverName: defaultApproverName,
    note: '',
  });

  useEffect(() => {
    setDraftMembers(state.members);
  }, [state.members]);

  useEffect(() => {
    const stopDrag = () => setDragMode(null);
    window.addEventListener('mouseup', stopDrag);
    return () => window.removeEventListener('mouseup', stopDrag);
  }, []);

  const totalMembers = state.members.length;
  const nearThreshold =
    totalMembers <= 2 ? totalMembers : Math.max(2, Math.ceil(totalMembers * 0.65));

  const isApprover = activeActor === 'approver';
  const activeMemberIndex = state.members.findIndex((m) => m.id === activeActor);
  const activeMember = activeMemberIndex >= 0 ? state.members[activeMemberIndex] : null;
  const isMemberEditing = Boolean(activeMember);

  useEffect(() => {
    if (!isApprover) {
      setEditingApprovalDay(null);
    }
  }, [isApprover]);

  const handleCellPointerDown = (day: DayKey, slot: TimeSlotId) => {
    if (!activeMember) return;
    const current = Boolean(state.availability[day][slot][activeMember.id]);
    const nextVal = !current;
    setDragMode(nextVal);
    onToggleSlot(day, slot, activeMember.id, nextVal);
  };

  const handleCellPointerEnter = (day: DayKey, slot: TimeSlotId) => {
    if (!activeMember || dragMode === null) return;
    const current = Boolean(state.availability[day][slot][activeMember.id]);
    if (current !== dragMode) {
      onToggleSlot(day, slot, activeMember.id, dragMode);
    }
  };

  const handleDayBulk = (day: DayKey, available: boolean) => {
    if (!activeMember) return;
    const updates = TIME_SLOTS.map((s) => ({
      day,
      slot: s.id,
      available,
    }));
    onBulkSet(activeMember.id, updates);
  };

  const handleAddDraftMember = () => {
    if (draftMembers.length >= MAX_MEMBERS) return;
    const existingIds = new Set(draftMembers.map((m) => m.id));
    let nextNum = draftMembers.length + 1;
    while (existingIds.has(`m${nextNum}`)) {
      nextNum += 1;
    }
    const label = `สมาชิกคนที่ ${draftMembers.length + 1}`;
    setDraftMembers((prev) => [
      ...prev,
      {
        id: `m${nextNum}`,
        name: label,
        role: 'ทีมงาน',
        shortLabel: label.slice(0, 14),
      },
    ]);
  };

  const handleRemoveDraftMember = (id: MemberId) => {
    if (draftMembers.length <= MIN_MEMBERS) return;
    setDraftMembers((prev) => prev.filter((m) => m.id !== id));
  };

  const handleSaveMembers = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draftMembers.map((m, idx) => {
      const name = m.name.trim() || `สมาชิกคนที่ ${idx + 1}`;
      return {
        ...m,
        name,
        shortLabel: name.slice(0, 14),
      };
    });
    onUpdateMembers(cleaned);
    if (
      activeActor !== 'approver' &&
      activeActor !== 'overview' &&
      !cleaned.some((m) => m.id === activeActor)
    ) {
      onChangeActor(cleaned[0].id);
    }
    setEditingMembers(false);
  };

  const openApprovalEditor = (day: DayKey, summary: DayMatchSummary) => {
    if (!isApprover) return;
    const existing: DayApproval = state.approvals[day];
    const parsedExisting = parseApprovedSlots(existing.approvedSlot);
    const defaultSlots: TimeSlotId[] =
      parsedExisting.length > 0
        ? parsedExisting
        : summary.fullMatchSlots.length > 0
          ? summary.fullMatchSlots
          : summary.bestSlot
            ? [summary.bestSlot]
            : [];
    setApprovalDraft({
      status: existing.status,
      approvedSlots: defaultSlots,
      approverName: existing.approverName || defaultApproverName || 'ผู้อนุมัติ',
      note: existing.note || '',
    });
    setEditingApprovalDay(day);
  };

  const toggleDraftSlot = (slotId: TimeSlotId) => {
    setApprovalDraft((prev) => {
      const exists = prev.approvedSlots.includes(slotId);
      const next = exists
        ? prev.approvedSlots.filter((s) => s !== slotId)
        : [...prev.approvedSlots, slotId];
      return {
        ...prev,
        approvedSlots: parseApprovedSlots(next),
      };
    });
  };

  const handleQuickApproveStatus = (
    day: DayKey,
    status: ApprovalStatus,
    summary: DayMatchSummary
  ) => {
    if (!isApprover) return;
    const existing = state.approvals[day];
    const nextStatus: ApprovalStatus = existing.status === status ? 'pending' : status;
    const chosenSlot =
      nextStatus === 'ready'
        ? existing.approvedSlot ||
          serializeApprovedSlots(summary.fullMatchSlots) ||
          summary.bestSlot ||
          ''
        : nextStatus === 'pending'
          ? ''
          : existing.approvedSlot;
    onUpdateApproval(
      day,
      nextStatus,
      chosenSlot,
      nextStatus === 'pending'
        ? ''
        : existing.approverName || defaultApproverName || 'ผู้อนุมัติ',
      existing.note
    );
  };

  const handleSubmitApprovalModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isApprover || !editingApprovalDay) return;
    onUpdateApproval(
      editingApprovalDay,
      approvalDraft.status,
      serializeApprovedSlots(approvalDraft.approvedSlots),
      approvalDraft.approverName.trim() || 'ผู้อนุมัติ',
      approvalDraft.note.trim()
    );
    setEditingApprovalDay(null);
  };

  const summaryByDay = new Map(summaries.map((s) => [s.day, s]));
  const readyDaysCount = summaries.filter((s) => s.approval.status === 'ready').length;
  const pendingDaysCount = summaries.filter((s) => s.approval.status === 'pending').length;
  const unavailableDaysCount = summaries.filter((s) => s.approval.status === 'unavailable').length;

  return (
    <section className="space-y-4">
      {/* Actor & Member Bar */}
      <div className="rounded-xl border-2 border-blue-300 bg-blue-50/60 px-4 py-3.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-display text-sm font-bold text-slate-900">
              ขั้นตอนที่ 1: เลือกชื่อผู้ใช้งานก่อนลงเวลา ({totalMembers} คน)
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="font-semibold text-blue-800">
              {activeMember
                ? `กำลังลงเวลาในนาม: ${activeMember.name}`
                : activeActor === 'approver'
                  ? 'กำลังใช้งานในโหมด: ผู้อนุมัติ'
                  : 'กำลังดูโหมด: ภาพรวมทีม'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeMember && (
              <button
                type="button"
                onClick={() => onRequestClear('member-availability', activeMember.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 whitespace-nowrap shrink-0"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>ล้างเวลาว่างของ {activeMember.shortLabel}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setEditingMembers((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <UserCog className="h-3.5 w-3.5 text-blue-600" />
              <span>จัดการสมาชิก ({totalMembers} คน)</span>
            </button>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-blue-200/80 bg-white/90 p-1.5">
          {state.members.map((member, idx) => {
            const isActive = activeActor === member.id;
            const palette = getMemberColor(member, idx);
            return (
              <button
                key={member.id}
                type="button"
                onClick={() => onChangeActor(member.id)}
                className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-xs ring-2 ring-blue-600/20'
                    : 'border border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/50 hover:text-slate-900'
                }`}
              >
                <span
                  className={`h-2.5 w-2.5 rounded-full ${palette.dot} ${
                    isActive ? 'ring-2 ring-white' : ''
                  }`}
                />
                <span>{member.name}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onChangeActor('approver')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeActor === 'approver'
                ? 'bg-emerald-700 text-white shadow-xs ring-2 ring-emerald-700/20'
                : 'border border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/60 hover:text-slate-900'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>ผู้อนุมัติ</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeActor('overview')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeActor === 'overview'
                ? 'bg-slate-900 text-white shadow-xs ring-2 ring-slate-900/20'
                : 'border border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>ภาพรวมทีม</span>
          </button>
        </div>
      </div>

      {/* Dynamic Member Management Form (Add / Remove / Rename / Color) */}
      {editingMembers && (
        <form
          onSubmit={handleSaveMembers}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                ปรับจำนวน รายชื่อ และสีประจำตัวสมาชิก ({draftMembers.length} / {MAX_MEMBERS} คน)
              </h3>
              <p className="text-xs text-slate-500">
                เพิ่มหรือลบสมาชิกได้ตามขนาดทีมในอนาคต (ขั้นต่ำ {MIN_MEMBERS} คน สูงสุด {MAX_MEMBERS} คน)
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddDraftMember}
              disabled={draftMembers.length >= MAX_MEMBERS}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>เพิ่มสมาชิกใหม่</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {draftMembers.map((member, index) => {
              const palette = getMemberColor(member, index);
              return (
                <div
                  key={member.id}
                  className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <span className={`h-3 w-3 shrink-0 rounded-full ${palette.dot}`} />
                    <input
                      type="text"
                      value={member.name}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraftMembers((prev) =>
                          prev.map((item) =>
                            item.id === member.id ? { ...item, name: val } : item
                          )
                        );
                      }}
                      maxLength={40}
                      className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      placeholder={`สมาชิกคนที่ ${index + 1}`}
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveDraftMember(member.id)}
                      disabled={draftMembers.length <= MIN_MEMBERS}
                      className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                      title="ลบสมาชิกคนนี้"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 pl-5">
                    {COLOR_PALETTE.map((c) => {
                      const selected = palette.id === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          title={c.label}
                          onClick={() =>
                            setDraftMembers((prev) =>
                              prev.map((item) =>
                                item.id === member.id ? { ...item, color: c.id } : item
                              )
                            )
                          }
                          className={`h-4 w-4 rounded-full transition-transform hover:scale-110 ${c.dot} ${
                            selected ? 'ring-2 ring-slate-900 ring-offset-1 scale-110' : 'opacity-75 hover:opacity-100'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => {
                setDraftMembers(state.members);
                setEditingMembers(false);
              }}
              className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              className="min-h-[38px] rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              บันทึกรายชื่อและจำนวนสมาชิก
            </button>
          </div>
        </form>
      )}

      {/* Guidance, Legend & Section Clear Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-slate-600">
        <div>
          {activeMember ? (
            <span>
              กำลังลงเวลาในนาม{' '}
              <strong className={getMemberColor(activeMember, activeMemberIndex).text}>
                {activeMember.name}
              </strong>{' '}
              — คลิกหรือลากบนช่องเวลา 07:00–18:00 น. เพื่อสลับสถานะว่าง (เฉพาะบทบาทผู้อนุมัติจึงจะอนุมัติหรือลงความเห็นได้)
            </span>
          ) : isApprover ? (
            <span>
              <strong>โหมดผู้อนุมัติ</strong> — สรุปภาพรวมแต่ละวันแบบเข้าใจง่าย กดอนุมัติหรือลงความเห็นได้ทันที
            </span>
          ) : (
            <span>
              <strong>โหมดภาพรวมทีม</strong> — แสดงเวลาว่างรวมและสถานะอนุมัติแบบเรียลไทม์ (เลือกบทบาท “ผู้อนุมัติ” หากต้องการอนุมัติหรือลงความเห็น)
            </span>
          )}
        </div>

        {!isApprover && (
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded border border-emerald-400 bg-emerald-100" />
              <span>
                ว่างครบ {totalMembers}/{totalMembers} คน
              </span>
            </span>
            {totalMembers > 2 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded border border-amber-300 bg-amber-50" />
                <span>ว่างส่วนใหญ่</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded border border-slate-200 bg-white" />
              <span>ว่างน้อย / ยังไม่ว่าง</span>
            </span>
          </div>
        )}
      </div>

      {/* Approver Daily Overview Summary (Shown prominently when Approver role is active) */}
      {isApprover && (
        <div className="space-y-4 rounded-xl border border-emerald-200 bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                หน้าสรุปภาพรวมรายวันสำหรับผู้อนุมัติ (จันทร์ – อาทิตย์)
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                ดูจำนวนคนว่าง รายชื่อสมาชิกที่ว่าง ช่วงเวลาที่แนะนำ แล้วกดอนุมัติหรือลงความเห็นได้ทันที
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-xs font-semibold">
              <span className="text-emerald-700">พร้อมนัดหมาย {readyDaysCount} วัน</span>
              <span className="text-slate-300">·</span>
              <span className="text-amber-700">รอตรวจสอบ {pendingDaysCount} วัน</span>
              <span className="text-slate-300">·</span>
              <span className="text-red-700">ยังไม่พร้อม {unavailableDaysCount} วัน</span>
              {readyDaysCount + unavailableDaysCount > 0 && (
                <>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() => onRequestClear('approvals')}
                    className="inline-flex items-center gap-1 font-sans text-xs font-medium text-red-600 hover:underline"
                  >
                    <Eraser className="h-3 w-3" />
                    <span>ล้างสถานะอนุมัติทั้งหมด</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="space-y-3">
            {DAYS.map((day) => {
              const summary = summaryByDay.get(day.key)!;
              const approval = summary.approval;
              const approvedSlotsList = parseApprovedSlots(approval.approvedSlot);
              const focusSlot =
                approvedSlotsList[0] || summary.fullMatchSlots[0] || summary.bestSlot || null;
              const focusCell = focusSlot ? state.availability[day.key][focusSlot] ?? {} : {};

              let focusAvailableCount = 0;
              if (focusSlot) {
                for (const m of state.members) {
                  if (focusCell[m.id]) focusAvailableCount += 1;
                }
              }

              const fillPct =
                totalMembers > 0
                  ? Math.round((summary.bestSlotCount / totalMembers) * 100)
                  : 0;

              const isTopDay = summary.rank === 1 && summary.bestSlotCount > 0;
              const isReady = approval.status === 'ready';
              const isUnavailable = approval.status === 'unavailable';

              const cardBorder = isReady
                ? 'border-emerald-300 bg-emerald-50/30'
                : isUnavailable
                  ? 'border-red-200 bg-red-50/20'
                  : isTopDay
                    ? 'border-emerald-200 bg-white'
                    : 'border-slate-200 bg-white';

              const barFill =
                summary.bestSlotCount === totalMembers
                  ? 'bg-emerald-600'
                  : summary.bestSlotCount >= nearThreshold && summary.bestSlotCount > 0
                    ? 'bg-amber-500'
                    : summary.bestSlotCount > 0
                      ? 'bg-blue-600'
                      : 'bg-slate-200';

              return (
                <div
                  key={`approver-day-${day.key}`}
                  className={`grid grid-cols-1 gap-4 rounded-xl border p-4 transition-colors lg:grid-cols-12 lg:items-center ${cardBorder}`}
                >
                  {/* Column 1: Day, Date & Availability Count */}
                  <div className="space-y-2 lg:col-span-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-display text-base font-bold text-slate-900">
                          {day.label}
                        </div>
                        <div className="font-mono-tabular text-xs text-slate-500">
                          {summary.dateDisplay}
                        </div>
                      </div>
                      {summary.rank > 0 && (
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono-tabular text-xs font-semibold ${
                            isTopDay
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {isTopDay ? 'แนะนำอันดับ 1' : `อันดับ #${summary.rank}`}
                        </span>
                      )}
                    </div>

                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className={`font-mono-tabular text-sm font-bold ${
                            summary.bestSlotCount === totalMembers
                              ? 'text-emerald-700'
                              : summary.bestSlotCount >= nearThreshold &&
                                  summary.bestSlotCount > 0
                                ? 'text-amber-700'
                                : summary.bestSlotCount > 0
                                  ? 'text-blue-700'
                                  : 'text-slate-400'
                          }`}
                        >
                          ว่างสูงสุด {summary.bestSlotCount}/{totalMembers} คน
                        </span>
                        <span className="font-mono-tabular text-[11px] text-slate-500">
                          {summary.fullMatchSlots.length > 0
                            ? `ว่างครบ ${summary.fullMatchSlots.length} ชม.`
                            : summary.nearMatchSlots.length > 0
                              ? `ว่างส่วนใหญ่ ${summary.nearMatchSlots.length} ชม.`
                              : 'ยังไม่ครบทีม'}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full transition-all ${barFill}`}
                          style={{ width: `${fillPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Column 2: Best Slots & Member Availability Breakdown with Each Member's Free Time Ranges */}
                  <div className="space-y-2.5 border-t border-slate-100 pt-3 lg:col-span-5 lg:border-t-0 lg:border-l lg:pl-4 lg:pt-0">
                    <div className="text-xs">
                      {summary.fullMatchSlots.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-emerald-800">
                            ช่วงว่างครบทุกคน:
                          </span>
                          <span className="font-mono-tabular font-medium text-slate-800">
                            {formatSlotRanges(summary.fullMatchSlots)}
                          </span>
                        </div>
                      ) : summary.bestSlot ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-700">
                            ช่วงเวลาที่ว่างมากที่สุด:
                          </span>
                          <span className="font-mono-tabular font-medium text-slate-800">
                            {summary.bestSlot} น. ({summary.bestSlotCount}/{totalMembers} คน)
                          </span>
                        </div>
                      ) : (
                        <span className="text-slate-400">ยังไม่มีสมาชิกลงเวลาว่างในวันนี้</span>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-slate-500">
                        ช่วงเวลาที่สมาชิกแต่ละคนว่าง
                        {focusSlot ? ` (ช่วงแนะนำ ${focusSlot} น. · ${focusAvailableCount}/${totalMembers} คน)` : ''}:
                      </div>
                      <div className="space-y-1">
                        {state.members.map((member, idx) => {
                          const palette = getMemberColor(member, idx);
                          const memberFreeSlots = TIME_SLOTS.filter((slot) =>
                            Boolean(state.availability[day.key][slot.id]?.[member.id])
                          ).map((slot) => slot.id);
                          const hasAnyFree = memberFreeSlots.length > 0;
                          const matchesFocusSlot = focusSlot ? Boolean(focusCell[member.id]) : false;

                          return (
                            <div
                              key={`${day.key}-member-slots-${member.id}`}
                              className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-md border px-2.5 py-1 text-xs ${
                                matchesFocusSlot
                                  ? 'border-emerald-200 bg-emerald-50/60 text-slate-900'
                                  : hasAnyFree
                                    ? 'border-slate-200 bg-slate-50/70 text-slate-800'
                                    : 'border-slate-100 bg-slate-50/40 text-slate-400'
                              }`}
                            >
                              <span className="inline-flex items-center gap-1.5 font-medium">
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${palette.dot} ${
                                    hasAnyFree ? '' : 'opacity-35'
                                  }`}
                                />
                                <span>{member.name}</span>
                              </span>
                              <span
                                className={`font-mono-tabular text-[11px] ${
                                  matchesFocusSlot
                                    ? 'font-semibold text-emerald-800'
                                    : hasAnyFree
                                      ? 'font-medium text-slate-700'
                                      : 'text-slate-400'
                                }`}
                              >
                                {formatSlotRanges(memberFreeSlots)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Column 3: Approval Status, Note & Approver Actions */}
                  <div className="flex flex-col justify-between gap-3 border-t border-slate-100 pt-3 lg:col-span-4 lg:border-t-0 lg:border-l lg:pl-4 lg:pt-0">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                            isReady
                              ? 'text-emerald-700'
                              : isUnavailable
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {isReady ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                          ) : isUnavailable ? (
                            <XCircle className="h-4 w-4 shrink-0" />
                          ) : (
                            <Clock className="h-4 w-4 shrink-0" />
                          )}
                          <span>{APPROVAL_STATUS_META[approval.status].shortLabel}</span>
                        </span>
                        <span className="font-mono-tabular text-[11px] text-slate-400">
                          {formatTimeOnlyThai(approval.updatedAt)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        {approvedSlotsList.length > 0 && (
                          <span className="font-mono-tabular font-semibold text-slate-800">
                            เวลานัด: {formatApprovedSlotsThai(approval.approvedSlot)}
                          </span>
                        )}
                        {approval.approverName && (
                          <span>· โดย {approval.approverName}</span>
                        )}
                      </div>

                      {approval.note && (
                        <div className="rounded-md border border-slate-200/80 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
                          ความเห็น: “{approval.note}”
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleQuickApproveStatus(day.key, 'ready', summary)}
                        title={
                          isReady
                            ? 'คลิกซ้ำเพื่อยกเลิกสถานะพร้อมนัดหมาย'
                            : 'ยืนยันว่าพร้อมนัดหมาย'
                        }
                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          isReady
                            ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                            : 'border border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800'
                        }`}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>พร้อมนัดหมาย</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleQuickApproveStatus(day.key, 'unavailable', summary)}
                        title={
                          isUnavailable
                            ? 'คลิกซ้ำเพื่อยกเลิกสถานะยังไม่พร้อม'
                            : 'ระบุว่ายังไม่พร้อมนัดหมาย'
                        }
                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          isUnavailable
                            ? 'bg-red-700 text-white hover:bg-red-800'
                            : 'border border-slate-200 bg-white text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800'
                        }`}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>ยังไม่พร้อม</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openApprovalEditor(day.key, summary)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
                      >
                        <MessageSquareText className="h-3.5 w-3.5" />
                        <span>ลงความเห็น / เลือกเวลา</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-center border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => setShowHourlyInApprover((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              {showHourlyInApprover ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>ซ่อนตารางรายชั่วโมงละเอียด (07:00–18:00 น.)</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>ดูตารางรายชั่วโมงละเอียด (07:00–18:00 น.)</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Main Weekly Matrix Table (Always visible for members/overview; collapsible for approver) */}
      {(!isApprover || showHourlyInApprover) && (
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[980px] border-collapse text-left select-none">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/80">
              <th className="w-36 border-r border-slate-200 px-3 py-3 text-xs font-semibold text-slate-700">
                ช่วงเวลา (น.)
              </th>
              {DAYS.map((day) => {
                const summary = summaryByDay.get(day.key)!;
                const dateStr = formatThaiDateShort(
                  addDaysIso(state.weekStart, day.offsetFromMonday)
                );
                const isTopDay = summary.rank === 1 && summary.fullMatchSlots.length > 0;
                return (
                  <th
                    key={day.key}
                    className={`border-r border-slate-200 px-2.5 py-2.5 last:border-r-0 ${
                      isTopDay ? 'bg-emerald-50/70' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{day.label}</div>
                        <div className="font-mono-tabular text-xs font-normal text-slate-500">
                          {dateStr}
                        </div>
                      </div>
                      {summary.rank > 0 && (
                        <span
                          className={`font-mono-tabular text-xs font-semibold ${
                            isTopDay ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          #{summary.rank}
                        </span>
                      )}
                    </div>
                    {isMemberEditing && (
                      <div className="mt-2 flex items-center gap-2 border-t border-slate-200/70 pt-1.5 text-[11px] font-medium">
                        <button
                          type="button"
                          onClick={() => handleDayBulk(day.key, true)}
                          className="text-blue-700 hover:underline"
                        >
                          ว่างทั้งวัน
                        </button>
                        <span className="text-slate-300">·</span>
                        <button
                          type="button"
                          onClick={() => handleDayBulk(day.key, false)}
                          className="text-slate-500 hover:text-slate-800 hover:underline"
                        >
                          ล้างวัน
                        </button>
                      </div>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {TIME_SLOTS.map((slot) => (
              <tr key={slot.id} className="border-b border-slate-200/80 last:border-b-0">
                <td className="border-r border-slate-200 bg-slate-50/40 px-3 py-2 font-mono-tabular text-xs font-medium text-slate-700 whitespace-nowrap">
                  {slot.id}
                </td>
                {DAYS.map((day) => {
                  const cell = state.availability[day.key][slot.id] ?? {};
                  let availableCount = 0;
                  for (const m of state.members) {
                    if (cell[m.id]) availableCount += 1;
                  }
                  const activeMemberFree = activeMember ? Boolean(cell[activeMember.id]) : false;

                  let cellSurface = 'bg-white hover:bg-slate-50';
                  if (availableCount === totalMembers) {
                    cellSurface = 'bg-emerald-50/90 hover:bg-emerald-100/80';
                  } else if (availableCount >= nearThreshold && availableCount > 0) {
                    cellSurface = 'bg-amber-50/75 hover:bg-amber-100/70';
                  } else if (availableCount > 0) {
                    cellSurface = 'bg-slate-50/60 hover:bg-slate-100/70';
                  }

                  return (
                    <td
                      key={`${day.key}-${slot.id}`}
                      onMouseDown={() => handleCellPointerDown(day.key, slot.id)}
                      onMouseEnter={() => handleCellPointerEnter(day.key, slot.id)}
                      className={`border-r border-slate-200/80 p-1.5 align-middle transition-colors last:border-r-0 ${cellSurface} ${
                        isMemberEditing ? 'cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <div
                        className={`flex min-h-[38px] items-center justify-between gap-1.5 rounded-md px-2 py-1 ${
                          activeMemberFree ? 'ring-1.5 ring-blue-600/80 bg-white/80' : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-1">
                          {state.members.map((member, idx) => {
                            const isFree = Boolean(cell[member.id]);
                            const palette = getMemberColor(member, idx);
                            return (
                              <span
                                key={member.id}
                                title={`${member.name}: ${isFree ? 'ว่าง' : 'ไม่ว่าง'}`}
                                className={`inline-flex h-4 w-4 items-center justify-center rounded text-[10px] font-semibold transition-opacity ${
                                  isFree
                                    ? `${palette.dot} text-white`
                                    : 'border border-slate-200 bg-white text-slate-300'
                                }`}
                              >
                                {isFree ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : idx + 1}
                              </span>
                            );
                          })}
                        </div>

                        <span
                          className={`font-mono-tabular shrink-0 text-xs font-bold ${
                            availableCount === totalMembers
                              ? 'text-emerald-700'
                              : availableCount >= nearThreshold && availableCount > 0
                                ? 'text-amber-700'
                                : availableCount > 0
                                  ? 'text-blue-700'
                                  : 'text-slate-400'
                          }`}
                        >
                          {availableCount}/{totalMembers}
                        </span>
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}

            {/* Daily Match Summary Row */}
            <tr className="border-t-2 border-slate-200 bg-slate-50/70">
              <td className="border-r border-slate-200 px-3 py-3 align-top">
                <div className="text-xs font-semibold text-slate-800">สรุปเวลาตรงกัน</div>
                <button
                  type="button"
                  onClick={() => onRequestClear('all-availability')}
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-red-600 hover:underline"
                >
                  <Eraser className="h-3 w-3" />
                  <span>ล้างเวลาว่างทุกคน</span>
                </button>
              </td>
              {DAYS.map((day) => {
                const summary = summaryByDay.get(day.key)!;
                return (
                  <td
                    key={`summary-${day.key}`}
                    className="border-r border-slate-200 px-2.5 py-2.5 align-top last:border-r-0"
                  >
                    <div
                      className={`font-mono-tabular text-sm font-bold leading-tight ${
                        summary.bestSlotCount === totalMembers
                          ? 'text-emerald-700'
                          : summary.bestSlotCount >= nearThreshold && summary.bestSlotCount > 0
                            ? 'text-amber-700'
                            : summary.bestSlotCount > 0
                              ? 'text-blue-700'
                              : 'text-slate-400'
                      }`}
                    >
                      ว่างสูงสุด {summary.bestSlotCount}/{totalMembers} คน
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      {summary.fullMatchSlots.length > 0
                        ? `ว่างครบ ${summary.fullMatchSlots.length} ชม. (แนะนำ ${summary.fullMatchSlots[0]})`
                        : summary.bestSlot
                          ? `ช่วง ${summary.bestSlot} · ว่างครบ 0 ชม.`
                          : 'ยังไม่มีข้อมูลเวลาว่าง'}
                    </div>
                  </td>
                );
              })}
            </tr>

            {/* Real-Time Approver Row */}
            <tr className="border-t border-slate-200 bg-white">
              <td className="border-r border-slate-200 bg-slate-50/70 px-3 py-3 align-top">
                <div className="text-xs font-semibold text-slate-900">สถานะผู้อนุมัติ</div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  ยืนยันความพร้อมนัดหมาย
                </div>
                {isApprover ? (
                  <button
                    type="button"
                    onClick={() => onRequestClear('approvals')}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-red-600 hover:underline"
                  >
                    <Eraser className="h-3 w-3" />
                    <span>ล้างสถานะอนุมัติ</span>
                  </button>
                ) : (
                  <div className="mt-2 space-y-1">
                    <div className="text-[11px] leading-snug text-slate-500">
                      เฉพาะบทบาท “ผู้อนุมัติ” จึงจะอนุมัติหรือลงความเห็นได้
                    </div>
                    <button
                      type="button"
                      onClick={() => onChangeActor('approver')}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline"
                    >
                      สลับเป็นบทบาทผู้อนุมัติ
                    </button>
                  </div>
                )}
              </td>
              {DAYS.map((day) => {
                const summary = summaryByDay.get(day.key)!;
                const approval = summary.approval;

                const statusStyles =
                  approval.status === 'ready'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : approval.status === 'unavailable'
                      ? 'border-red-200 bg-red-50 text-red-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800';

                return (
                  <td
                    key={`approval-${day.key}`}
                    className="border-r border-slate-200 p-2 align-top last:border-r-0"
                  >
                    <div className={`rounded-lg border p-2 ${statusStyles}`}>
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        {approval.status === 'ready' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : approval.status === 'unavailable' ? (
                          <XCircle className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{APPROVAL_STATUS_META[approval.status].shortLabel}</span>
                      </div>

                      {parseApprovedSlots(approval.approvedSlot).length > 0 && (
                        <div className="mt-1 font-mono-tabular text-[11px] font-medium">
                          เวลา: {formatApprovedSlotsThai(approval.approvedSlot)}
                        </div>
                      )}

                      {approval.approverName && (
                        <div className="mt-0.5 truncate text-[11px] opacity-90">
                          โดย {approval.approverName}
                        </div>
                      )}

                      {approval.note && (
                        <div className="mt-1 line-clamp-2 text-[11px] opacity-85">
                          “{approval.note}”
                        </div>
                      )}

                      <div className="mt-1.5 font-mono-tabular text-[10px] opacity-75">
                        {formatTimeOnlyThai(approval.updatedAt)}
                      </div>
                    </div>

                    {/* Quick Approver Controls (Strict Approver Role Only) */}
                    {isApprover ? (
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleQuickApproveStatus(day.key, 'ready', summary)}
                          title={
                            approval.status === 'ready'
                              ? 'คลิกซ้ำเพื่อยกเลิกสถานะพร้อมนัดหมาย'
                              : 'ยืนยันว่าพร้อมนัดหมาย'
                          }
                          className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                            approval.status === 'ready'
                              ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                              : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:text-emerald-800'
                          }`}
                        >
                          พร้อมนัดหมาย
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickApproveStatus(day.key, 'unavailable', summary)}
                          title={
                            approval.status === 'unavailable'
                              ? 'คลิกซ้ำเพื่อยกเลิกสถานะยังไม่พร้อม'
                              : 'ระบุว่ายังไม่พร้อมนัดหมาย'
                          }
                          className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                            approval.status === 'unavailable'
                              ? 'bg-red-700 text-white hover:bg-red-800'
                              : 'border border-slate-200 bg-white text-slate-700 hover:bg-red-50 hover:text-red-800'
                          }`}
                        >
                          ยังไม่พร้อม
                        </button>
                        <button
                          type="button"
                          onClick={() => openApprovalEditor(day.key, summary)}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                        >
                          ลงความเห็น
                        </button>
                      </div>
                    ) : (
                      <div className="mt-1.5 text-[11px] text-slate-400">
                        ดูสถานะอย่างเดียว
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>
      )}

      {/* Detailed Approval Modal (Approver Role Only) */}
      {isApprover && editingApprovalDay && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitApprovalModal}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
          >
            <h3 className="font-display text-base font-semibold text-slate-900">
              บันทึกการอนุมัติ — {summaryByDay.get(editingApprovalDay)?.label} (
              {summaryByDay.get(editingApprovalDay)?.dateDisplay})
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              การเปลี่ยนแปลงจะแสดงผลบนหน้าจอของสมาชิกทุกคนทันทีแบบเรียลไทม์
            </p>

            <div className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  สถานะความพร้อมในการนัดหมาย
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['ready', 'pending', 'unavailable'] as ApprovalStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setApprovalDraft((prev) => ({ ...prev, status: st }))}
                      className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors ${
                        approvalDraft.status === st
                          ? st === 'ready'
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                            : st === 'unavailable'
                              ? 'border-red-600 bg-red-50 text-red-800'
                              : 'border-amber-600 bg-amber-50 text-amber-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {APPROVAL_STATUS_META[st].shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">
                    ช่วงเวลาที่เลือกนัดหมาย (เลือกได้มากกว่า 1 ช่วงเวลา)
                  </label>
                  <div className="flex items-center gap-2 text-[11px]">
                    {(summaryByDay.get(editingApprovalDay)?.fullMatchSlots.length ?? 0) > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setApprovalDraft((prev) => ({
                            ...prev,
                            approvedSlots:
                              summaryByDay.get(editingApprovalDay)?.fullMatchSlots ?? [],
                          }))
                        }
                        className="font-medium text-emerald-700 hover:underline"
                      >
                        เลือกช่วงว่างครบทุกคน
                      </button>
                    )}
                    {approvalDraft.approvedSlots.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setApprovalDraft((prev) => ({ ...prev, approvedSlots: [] }))
                        }
                        className="font-medium text-slate-500 hover:text-slate-800 hover:underline"
                      >
                        ล้างเวลาที่เลือก
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {TIME_SLOTS.map((slot) => {
                    const cell = state.availability[editingApprovalDay][slot.id] ?? {};
                    let cnt = 0;
                    for (const m of state.members) {
                      if (cell[m.id]) cnt += 1;
                    }
                    const selected = approvalDraft.approvedSlots.includes(slot.id);
                    const isFull = cnt === totalMembers;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        onClick={() => toggleDraftSlot(slot.id)}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                          selected
                            ? 'border-blue-600 bg-blue-50 text-blue-950 ring-1 ring-blue-600/20'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 font-mono-tabular font-semibold">
                          <span
                            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              selected
                                ? 'border-blue-600 bg-blue-600 text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {selected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                          </span>
                          <span>
                            {slot.start}–{slot.end}
                          </span>
                        </span>
                        <span
                          className={`font-mono-tabular text-[11px] font-medium ${
                            isFull
                              ? 'text-emerald-700'
                              : cnt > 0
                                ? 'text-amber-700'
                                : 'text-slate-400'
                          }`}
                        >
                          ว่าง {cnt}/{totalMembers}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2 font-mono-tabular text-[11px] text-slate-600">
                  {approvalDraft.approvedSlots.length > 0
                    ? `เลือกไว้ ${approvalDraft.approvedSlots.length} ช่วง: ${formatApprovedSlotsThai(approvalDraft.approvedSlots)}`
                    : 'ยังไม่ระบุช่วงเวลานัดหมาย'}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  ชื่อผู้อนุมัติ
                </label>
                <input
                  type="text"
                  value={approvalDraft.approverName}
                  onChange={(e) =>
                    setApprovalDraft((prev) => ({ ...prev, approverName: e.target.value }))
                  }
                  maxLength={60}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  placeholder="ระบุชื่อผู้อนุมัติ"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  หมายเหตุเพิ่มเติม (ถ้ามี)
                </label>
                <textarea
                  rows={2}
                  value={approvalDraft.note}
                  onChange={(e) =>
                    setApprovalDraft((prev) => ({ ...prev, note: e.target.value }))
                  }
                  maxLength={200}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  placeholder="เช่น นัดประชุมออนไลน์ / ยืนยันห้องประชุม 2"
                />
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingApprovalDay(null)}
                className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="min-h-[38px] rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                บันทึกและแจ้งผลเรียลไทม์
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};
