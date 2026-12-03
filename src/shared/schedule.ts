export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export type MemberId = string;

export type TimeSlotId =
  | '07:00-08:00'
  | '08:00-09:00'
  | '09:00-10:00'
  | '10:00-11:00'
  | '11:00-12:00'
  | '12:00-13:00'
  | '13:00-14:00'
  | '14:00-15:00'
  | '15:00-16:00'
  | '16:00-17:00'
  | '17:00-18:00';

export type ApprovalStatus = 'ready' | 'pending' | 'unavailable';

export type ClearScope = 'member-availability' | 'all-availability' | 'approvals' | 'all';

export interface DayConfig {
  key: DayKey;
  label: string;
  shortLabel: string;
  offsetFromMonday: number;
}

export interface TimeSlotConfig {
  id: TimeSlotId;
  start: string;
  end: string;
  label: string;
}

export interface TeamMember {
  id: MemberId;
  name: string;
  role: string;
  shortLabel: string;
  color?: string;
  code?: string;
}

export interface DayApproval {
  status: ApprovalStatus;
  approvedSlot: string;
  approverName: string;
  note: string;
  updatedAt: string | null;
}

export type AvailabilityMap = Record<DayKey, Record<TimeSlotId, Record<MemberId, boolean>>>;

export interface WorkspaceState {
  roomId: string;
  teamName: string;
  weekStart: string; // YYYY-MM-DD (Monday)
  members: TeamMember[];
  availability: AvailabilityMap;
  approvals: Record<DayKey, DayApproval>;
  updatedAt: string;
  version: number;
}

export interface PresenceClient {
  clientId: string;
  displayName: string;
  activeActor: string;
  joinedAt: string;
}

export interface DayMatchSummary {
  day: DayKey;
  label: string;
  shortLabel: string;
  dateIso: string;
  dateDisplay: string;
  fullMatchSlots: TimeSlotId[]; // N/N members available
  nearMatchSlots: TimeSlotId[]; // >= N-1 (when N >= 2) or >= ceil(N*0.6)
  totalAvailablePersonHours: number;
  bestSlot: TimeSlotId | null;
  bestSlotCount: number;
  approval: DayApproval;
  rank: number;
}

export const MAX_MEMBERS = 12;
export const MIN_MEMBERS = 1;

export const DAYS: DayConfig[] = [
  { key: 'mon', label: 'วันจันทร์', shortLabel: 'จันทร์', offsetFromMonday: 0 },
  { key: 'tue', label: 'วันอังคาร', shortLabel: 'อังคาร', offsetFromMonday: 1 },
  { key: 'wed', label: 'วันพุธ', shortLabel: 'พุธ', offsetFromMonday: 2 },
  { key: 'thu', label: 'วันพฤหัสบดี', shortLabel: 'พฤหัสฯ', offsetFromMonday: 3 },
  { key: 'fri', label: 'วันศุกร์', shortLabel: 'ศุกร์', offsetFromMonday: 4 },
  { key: 'sat', label: 'วันเสาร์', shortLabel: 'เสาร์', offsetFromMonday: 5 },
  { key: 'sun', label: 'วันอาทิตย์', shortLabel: 'อาทิตย์', offsetFromMonday: 6 },
];

export const TIME_SLOTS: TimeSlotConfig[] = [
  { id: '07:00-08:00', start: '07:00', end: '08:00', label: '07:00 - 08:00 น.' },
  { id: '08:00-09:00', start: '08:00', end: '09:00', label: '08:00 - 09:00 น.' },
  { id: '09:00-10:00', start: '09:00', end: '10:00', label: '09:00 - 10:00 น.' },
  { id: '10:00-11:00', start: '10:00', end: '11:00', label: '10:00 - 11:00 น.' },
  { id: '11:00-12:00', start: '11:00', end: '12:00', label: '11:00 - 12:00 น.' },
  { id: '12:00-13:00', start: '12:00', end: '13:00', label: '12:00 - 13:00 น.' },
  { id: '13:00-14:00', start: '13:00', end: '14:00', label: '13:00 - 14:00 น.' },
  { id: '14:00-15:00', start: '14:00', end: '15:00', label: '14:00 - 15:00 น.' },
  { id: '15:00-16:00', start: '15:00', end: '16:00', label: '15:00 - 16:00 น.' },
  { id: '16:00-17:00', start: '16:00', end: '17:00', label: '16:00 - 17:00 น.' },
  { id: '17:00-18:00', start: '17:00', end: '18:00', label: '17:00 - 18:00 น.' },
];

export const APPROVAL_STATUS_META: Record<
  ApprovalStatus,
  { label: string; shortLabel: string }
> = {
  ready: {
    label: 'พร้อมนัดหมาย (อนุมัติแล้ว)',
    shortLabel: 'พร้อมนัดหมาย',
  },
  pending: {
    label: 'รอการอนุมัติ',
    shortLabel: 'รอการอนุมัติ',
  },
  unavailable: {
    label: 'ยังไม่พร้อมนัดหมาย',
    shortLabel: 'ยังไม่พร้อม',
  },
};

export function getMondayIso(referenceDate = new Date()): string {
  const d = new Date(
    Date.UTC(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate())
  );
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

export function addDaysIso(isoDate: string, days: number): string {
  const parts = isoDate.split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function formatThaiDateShort(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const months = [
    'ม.ค.',
    'ก.พ.',
    'มี.ค.',
    'เม.ย.',
    'พ.ค.',
    'มิ.ย.',
    'ก.ค.',
    'ส.ค.',
    'ก.ย.',
    'ต.ค.',
    'พ.ย.',
    'ธ.ค.',
  ];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
}

export function formatWeekRangeThai(weekStart: string): string {
  const end = addDaysIso(weekStart, 6);
  const startParts = weekStart.split('-').map(Number);
  const buddhistYear = startParts[0] + 543;
  return `${formatThaiDateShort(weekStart)} – ${formatThaiDateShort(end)} ${buddhistYear}`;
}

export function createDefaultMembers(count = 3): TeamMember[] {
  const safeCount = Math.min(MAX_MEMBERS, Math.max(MIN_MEMBERS, Math.floor(count)));
  return Array.from({ length: safeCount }, (_, idx) => ({
    id: `m${idx + 1}`,
    name: `สมาชิกคนที่ ${idx + 1}`,
    role: 'ทีมงาน',
    shortLabel: `คนที่ ${idx + 1}`,
  }));
}

export function createEmptyAvailability(members: TeamMember[] = createDefaultMembers()): AvailabilityMap {
  const map = {} as AvailabilityMap;
  for (const day of DAYS) {
    const daySlots = {} as Record<TimeSlotId, Record<MemberId, boolean>>;
    for (const slot of TIME_SLOTS) {
      const cell: Record<MemberId, boolean> = {};
      for (const m of members) {
        cell[m.id] = false;
      }
      daySlots[slot.id] = cell;
    }
    map[day.key] = daySlots;
  }
  return map;
}

export function createDefaultApprovals(): Record<DayKey, DayApproval> {
  const approvals = {} as Record<DayKey, DayApproval>;
  for (const day of DAYS) {
    approvals[day.key] = {
      status: 'pending',
      approvedSlot: '',
      approverName: '',
      note: '',
      updatedAt: null,
    };
  }
  return approvals;
}

export function createInitialWorkspaceState(
  roomId: string,
  weekStart: string,
  teamName?: string,
  members?: TeamMember[]
): WorkspaceState {
  const finalMembers = members && members.length > 0 ? members : createDefaultMembers(3);
  return {
    roomId,
    teamName: teamName?.trim() || (roomId === 'team-default' ? 'ทีมหลักของฉัน' : `ทีม ${roomId}`),
    weekStart,
    members: finalMembers,
    availability: createEmptyAvailability(finalMembers),
    approvals: createDefaultApprovals(),
    updatedAt: new Date().toISOString(),
    version: 1,
  };
}

export function normalizeWorkspaceState(raw: WorkspaceState): WorkspaceState {
  const members =
    Array.isArray(raw.members) && raw.members.length >= MIN_MEMBERS
      ? raw.members.slice(0, MAX_MEMBERS).map((m, idx) => ({
          id: isValidMemberId(m?.id) ? m.id : `m${idx + 1}`,
          name:
            typeof m?.name === 'string' && m.name.trim()
              ? m.name.trim().slice(0, 40)
              : `สมาชิกคนที่ ${idx + 1}`,
          role: typeof m?.role === 'string' && m.role.trim() ? m.role.trim().slice(0, 40) : 'ทีมงาน',
          shortLabel:
            typeof m?.shortLabel === 'string' && m.shortLabel.trim()
              ? m.shortLabel.trim().slice(0, 14)
              : (typeof m?.name === 'string' && m.name.trim()
                  ? m.name.trim()
                  : `คนที่ ${idx + 1}`
                ).slice(0, 14),
          ...(typeof m?.color === 'string' && /^[a-z0-9_-]{2,24}$/i.test(m.color)
            ? { color: m.color }
            : {}),
          ...(typeof m?.code === 'string' && m.code.trim()
            ? { code: m.code.trim().slice(0, 30) }
            : {}),
        }))
      : createDefaultMembers(3);

  const availability = createEmptyAvailability(members);
  for (const day of DAYS) {
    for (const slot of TIME_SLOTS) {
      const oldCell = raw.availability?.[day.key]?.[slot.id];
      for (const m of members) {
        availability[day.key][slot.id][m.id] = Boolean(oldCell?.[m.id]);
      }
    }
  }

  const approvals = createDefaultApprovals();
  for (const day of DAYS) {
    const oldAppr = raw.approvals?.[day.key];
    if (oldAppr) {
      approvals[day.key] = {
        status: isValidApprovalStatus(oldAppr.status) ? oldAppr.status : 'pending',
        approvedSlot: serializeApprovedSlots(parseApprovedSlots(oldAppr.approvedSlot)),
        approverName: typeof oldAppr.approverName === 'string' ? oldAppr.approverName : '',
        note: typeof oldAppr.note === 'string' ? oldAppr.note : '',
        updatedAt: typeof oldAppr.updatedAt === 'string' ? oldAppr.updatedAt : null,
      };
    }
  }

  return {
    roomId: sanitizeRoomId(raw.roomId),
    teamName:
      typeof raw.teamName === 'string' && raw.teamName.trim()
        ? raw.teamName.trim().slice(0, 60)
        : raw.roomId === 'team-default'
          ? 'ทีมหลักของฉัน'
          : `ทีม ${raw.roomId}`,
    weekStart: isValidIsoDate(raw.weekStart) ? raw.weekStart : getMondayIso(),
    members,
    availability,
    approvals,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    version: typeof raw.version === 'number' ? raw.version : 1,
  };
}

export function computeDaySummaries(state: WorkspaceState): DayMatchSummary[] {
  const totalMembers = Math.max(1, state.members.length);
  const nearThreshold = totalMembers <= 2 ? totalMembers : Math.max(2, Math.ceil(totalMembers * 0.65));

  const raw = DAYS.map((day) => {
    const daySlots = state.availability[day.key];
    const fullMatchSlots: TimeSlotId[] = [];
    const nearMatchSlots: TimeSlotId[] = [];
    let totalAvailablePersonHours = 0;
    let bestSlot: TimeSlotId | null = null;
    let bestSlotCount = 0;

    for (const slot of TIME_SLOTS) {
      const cell = daySlots?.[slot.id] ?? {};
      let count = 0;
      for (const m of state.members) {
        if (cell[m.id]) count += 1;
      }
      totalAvailablePersonHours += count;

      if (count === totalMembers) {
        fullMatchSlots.push(slot.id);
      } else if (count >= nearThreshold) {
        nearMatchSlots.push(slot.id);
      }

      if (count > bestSlotCount) {
        bestSlotCount = count;
        bestSlot = slot.id;
      }
    }

    const dateIso = addDaysIso(state.weekStart, day.offsetFromMonday);
    return {
      day: day.key,
      label: day.label,
      shortLabel: day.shortLabel,
      dateIso,
      dateDisplay: formatThaiDateShort(dateIso),
      fullMatchSlots,
      nearMatchSlots,
      totalAvailablePersonHours,
      bestSlot,
      bestSlotCount,
      approval: state.approvals[day.key],
      rank: 0,
    };
  });

  const rankedOrder = [...raw].sort((a, b) => {
    if (b.fullMatchSlots.length !== a.fullMatchSlots.length) {
      return b.fullMatchSlots.length - a.fullMatchSlots.length;
    }
    if (b.nearMatchSlots.length !== a.nearMatchSlots.length) {
      return b.nearMatchSlots.length - a.nearMatchSlots.length;
    }
    if (b.bestSlotCount !== a.bestSlotCount) {
      return b.bestSlotCount - a.bestSlotCount;
    }
    return b.totalAvailablePersonHours - a.totalAvailablePersonHours;
  });

  const rankByDay = new Map<DayKey, number>();
  rankedOrder.forEach((item, index) => {
    const hasAnyAvailability = item.totalAvailablePersonHours > 0;
    rankByDay.set(item.day, hasAnyAvailability ? index + 1 : 0);
  });

  return raw.map((item) => ({
    ...item,
    rank: rankByDay.get(item.day) ?? 0,
  }));
}

export function isValidDayKey(value: unknown): value is DayKey {
  return typeof value === 'string' && DAYS.some((d) => d.key === value);
}

export function isValidTimeSlotId(value: unknown): value is TimeSlotId {
  return typeof value === 'string' && TIME_SLOTS.some((t) => t.id === value);
}

export function parseApprovedSlots(raw: unknown): TimeSlotId[] {
  if (Array.isArray(raw)) {
    const valid = new Set(raw.filter((item): item is TimeSlotId => isValidTimeSlotId(item)));
    return TIME_SLOTS.filter((t) => valid.has(t.id)).map((t) => t.id);
  }
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const parts = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item): item is TimeSlotId => isValidTimeSlotId(item));
  const valid = new Set(parts);
  return TIME_SLOTS.filter((t) => valid.has(t.id)).map((t) => t.id);
}

export function serializeApprovedSlots(slots: TimeSlotId[]): string {
  if (!Array.isArray(slots) || slots.length === 0) return '';
  const valid = new Set(slots.filter((item): item is TimeSlotId => isValidTimeSlotId(item)));
  return TIME_SLOTS.filter((t) => valid.has(t.id))
    .map((t) => t.id)
    .join(',');
}

export function formatApprovedSlotsThai(raw: unknown): string {
  const slots = parseApprovedSlots(raw);
  if (slots.length === 0) return '';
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

export function isValidMemberId(value: unknown): value is MemberId {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,24}$/.test(value);
}

export function isValidApprovalStatus(value: unknown): value is ApprovalStatus {
  return value === 'ready' || value === 'pending' || value === 'unavailable';
}

export function isValidIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function sanitizeRoomId(value: unknown): string {
  if (typeof value !== 'string') return 'team-default';
  const cleaned = value.trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 60) : 'team-default';
}

export const MEMBER_COLOR_PALETTE = [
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
] as const;

export function getMemberColor(member: TeamMember | null | undefined, index: number) {
  if (member?.color) {
    const matched = MEMBER_COLOR_PALETTE.find((c) => c.id === member.color);
    if (matched) return matched;
  }
  return MEMBER_COLOR_PALETTE[Math.max(0, index) % MEMBER_COLOR_PALETTE.length];
}
