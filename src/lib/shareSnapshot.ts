import {
  createDefaultApprovals,
  createDefaultMembers,
  createEmptyAvailability,
  DAYS,
  isValidApprovalStatus,
  isValidDayKey,
  isValidIsoDate,
  isValidMemberId,
  isValidTimeSlotId,
  MAX_MEMBERS,
  MIN_MEMBERS,
  parseApprovedSlots,
  sanitizeRoomId,
  serializeApprovedSlots,
  TIME_SLOTS,
} from '../shared/schedule.ts';
import type {
  DayKey,
  TeamMember,
  TimeSlotId,
  WorkspaceState,
} from '../shared/schedule.ts';

interface CompactSharePayload {
  v: 1;
  r: string; // roomId
  n: string; // teamName
  w: string; // weekStart
  m: Array<
    | [string, string]
    | [string, string, string]
    | [string, string, string, string]
    | [string, string, string, string, string]
  >; // [id, name, color?, code?, role?]
  a: Array<[DayKey, TimeSlotId, string]>; // only true slots
  p: Partial<
    Record<
      DayKey,
      {
        s: 'ready' | 'pending' | 'unavailable';
        t?: string;
        by?: string;
        note?: string;
        at?: string | null;
      }
    >
  >;
}

function encodeUtf8Base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeUtf8Base64Url(encoded: string): string | null {
  try {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function encodeWorkspaceSnapshot(state: WorkspaceState): string {
  const trueSlots: Array<[DayKey, TimeSlotId, string]> = [];
  for (const day of DAYS) {
    for (const slot of TIME_SLOTS) {
      const cell = state.availability[day.key]?.[slot.id];
      if (!cell) continue;
      for (const m of state.members) {
        if (cell[m.id]) {
          trueSlots.push([day.key, slot.id, m.id]);
        }
      }
    }
  }

  const compactApprovals: CompactSharePayload['p'] = {};
  for (const day of DAYS) {
    const appr = state.approvals[day.key];
    if (
      appr &&
      (appr.status !== 'pending' ||
        appr.approvedSlot !== '' ||
        appr.approverName !== '' ||
        appr.note !== '')
    ) {
      compactApprovals[day.key] = {
        s: appr.status,
        ...(appr.approvedSlot ? { t: appr.approvedSlot } : {}),
        ...(appr.approverName ? { by: appr.approverName } : {}),
        ...(appr.note ? { note: appr.note } : {}),
        ...(appr.updatedAt ? { at: appr.updatedAt } : {}),
      };
    }
  }

  const payload: CompactSharePayload = {
    v: 1,
    r: state.roomId,
    n: state.teamName,
    w: state.weekStart,
    m: state.members.map((m) => {
      if (m.code || (m.role && m.role !== 'ทีมงาน')) {
        return [m.id, m.name, m.color || '', m.code || '', m.role || 'ทีมงาน'];
      }
      return m.color ? [m.id, m.name, m.color] : [m.id, m.name];
    }),
    a: trueSlots,
    p: compactApprovals,
  };

  return encodeUtf8Base64Url(JSON.stringify(payload));
}

export function decodeWorkspaceSnapshot(hashString: string): WorkspaceState | null {
  if (!hashString) return null;
  const cleanHash = hashString.startsWith('#') ? hashString.slice(1) : hashString;
  const params = new URLSearchParams(cleanHash);
  const encoded = params.get('s');
  if (!encoded) return null;

  const jsonStr = decodeUtf8Base64Url(encoded);
  if (!jsonStr) return null;

  try {
    const parsed = JSON.parse(jsonStr) as CompactSharePayload;
    if (!parsed || parsed.v !== 1) return null;

    const roomId = sanitizeRoomId(parsed.r);
    const weekStart = isValidIsoDate(parsed.w) ? parsed.w : '';
    if (!weekStart) return null;

    const teamName =
      typeof parsed.n === 'string' && parsed.n.trim()
        ? parsed.n.trim().slice(0, 60)
        : `ทีม ${roomId}`;

    const rawMembers = Array.isArray(parsed.m) ? parsed.m.slice(0, MAX_MEMBERS) : [];
    const members: TeamMember[] =
      rawMembers.length >= MIN_MEMBERS
        ? rawMembers.map(([id, name, color, code, role], idx) => {
            const safeId = isValidMemberId(id) ? id : `m${idx + 1}`;
            const safeName =
              typeof name === 'string' && name.trim()
                ? name.trim().slice(0, 40)
                : `สมาชิกคนที่ ${idx + 1}`;
            const safeRole =
              typeof role === 'string' && role.trim() ? role.trim().slice(0, 40) : 'ทีมงาน';
            return {
              id: safeId,
              name: safeName,
              role: safeRole,
              shortLabel: safeName.slice(0, 14),
              ...(typeof color === 'string' && /^[a-z0-9_-]{2,24}$/i.test(color) ? { color } : {}),
              ...(typeof code === 'string' && code.trim()
                ? { code: code.trim().slice(0, 30) }
                : {}),
            };
          })
        : createDefaultMembers(3);

    const validMemberSet = new Set(members.map((m) => m.id));
    const availability = createEmptyAvailability(members);

    if (Array.isArray(parsed.a)) {
      for (const entry of parsed.a) {
        if (!Array.isArray(entry) || entry.length < 3) continue;
        const [day, slot, memberId] = entry;
        if (
          isValidDayKey(day) &&
          isValidTimeSlotId(slot) &&
          typeof memberId === 'string' &&
          validMemberSet.has(memberId)
        ) {
          availability[day][slot][memberId] = true;
        }
      }
    }

    const approvals = createDefaultApprovals();
    if (parsed.p && typeof parsed.p === 'object') {
      for (const day of DAYS) {
        const entry = parsed.p[day.key];
        if (!entry) continue;
        approvals[day.key] = {
          status: isValidApprovalStatus(entry.s) ? entry.s : 'pending',
          approvedSlot: serializeApprovedSlots(parseApprovedSlots(entry.t)),
          approverName: typeof entry.by === 'string' ? entry.by.slice(0, 60) : '',
          note: typeof entry.note === 'string' ? entry.note.slice(0, 200) : '',
          updatedAt: typeof entry.at === 'string' ? entry.at : null,
        };
      }
    }

    return {
      roomId,
      teamName,
      weekStart,
      members,
      availability,
      approvals,
      updatedAt: new Date().toISOString(),
      version: 1,
    };
  } catch {
    return null;
  }
}

export function buildTeamRoomLink(roomId: string, weekStart: string): string {
  const basePath = window.location.pathname || '/';
  return `${window.location.origin}${basePath}?team=${encodeURIComponent(roomId)}&week=${encodeURIComponent(weekStart)}`;
}

export function buildTeamSnapshotLink(state: WorkspaceState): string {
  const encoded = encodeWorkspaceSnapshot(state);
  return `${buildTeamRoomLink(state.roomId, state.weekStart)}#s=${encoded}`;
}
