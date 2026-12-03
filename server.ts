import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import {
  createDefaultApprovals,
  createDefaultMembers,
  createEmptyAvailability,
  createInitialWorkspaceState,
  DAYS,
  getMondayIso,
  isValidApprovalStatus,
  isValidDayKey,
  isValidIsoDate,
  isValidMemberId,
  isValidTimeSlotId,
  MAX_MEMBERS,
  MIN_MEMBERS,
  normalizeWorkspaceState,
  sanitizeRoomId,
  TIME_SLOTS,
} from './src/shared/schedule.ts';
import type {
  ClearScope,
  DayApproval,
  PresenceClient,
  TeamMember,
  WorkspaceState,
} from './src/shared/schedule.ts';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_FILE = path.resolve(DATA_DIR, 'workspaces.json');

if (!STORE_FILE.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid data storage path');
}

interface TeamProfile {
  teamName: string;
  members: TeamMember[];
}

const workspaces = new Map<string, WorkspaceState>();
const teamProfiles = new Map<string, TeamProfile>();

function makeStoreKey(roomId: string, weekStart: string): string {
  return `${sanitizeRoomId(roomId)}::${weekStart}`;
}

function loadStoreFromDisk(): void {
  try {
    if (!fs.existsSync(STORE_FILE)) return;
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as {
      workspaces?: Record<string, WorkspaceState>;
      teamProfiles?: Record<string, TeamProfile>;
    } & Record<string, WorkspaceState>;

    const wsRecord = parsed.workspaces ?? parsed;
    for (const [key, value] of Object.entries(wsRecord)) {
      if (value && typeof value === 'object' && value.roomId && value.weekStart) {
        const normalized = normalizeWorkspaceState(value);
        workspaces.set(key, normalized);
        if (!teamProfiles.has(normalized.roomId)) {
          teamProfiles.set(normalized.roomId, {
            teamName: normalized.teamName,
            members: normalized.members,
          });
        }
      }
    }

    if (parsed.teamProfiles && typeof parsed.teamProfiles === 'object') {
      for (const [roomId, profile] of Object.entries(parsed.teamProfiles)) {
        if (profile && Array.isArray(profile.members) && profile.members.length > 0) {
          teamProfiles.set(sanitizeRoomId(roomId), {
            teamName:
              typeof profile.teamName === 'string' && profile.teamName.trim()
                ? profile.teamName.trim().slice(0, 60)
                : `ทีม ${roomId}`,
            members: profile.members.slice(0, MAX_MEMBERS),
          });
        }
      }
    }
  } catch (err) {
    console.error('Failed to load workspace store from disk:', err);
  }
}

let saveTimer: NodeJS.Timeout | null = null;
function scheduleSaveToDisk(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const serializableWorkspaces: Record<string, WorkspaceState> = {};
      for (const [k, v] of workspaces.entries()) {
        serializableWorkspaces[k] = v;
      }
      const serializableProfiles: Record<string, TeamProfile> = {};
      for (const [k, v] of teamProfiles.entries()) {
        serializableProfiles[k] = v;
      }
      fs.writeFileSync(
        STORE_FILE,
        JSON.stringify(
          { workspaces: serializableWorkspaces, teamProfiles: serializableProfiles },
          null,
          2
        ),
        'utf-8'
      );
    } catch (err) {
      console.error('Failed to persist workspace store:', err);
    }
  }, 120);
}

function getOrCreateWorkspace(roomId: string, weekStart: string): WorkspaceState {
  const safeRoom = sanitizeRoomId(roomId);
  const safeWeek = isValidIsoDate(weekStart) ? weekStart : getMondayIso();
  const key = makeStoreKey(safeRoom, safeWeek);
  let state = workspaces.get(key);
  if (!state) {
    const profile = teamProfiles.get(safeRoom);
    state = createInitialWorkspaceState(
      safeRoom,
      safeWeek,
      profile?.teamName,
      profile?.members ? profile.members.map((m) => ({ ...m })) : undefined
    );
    workspaces.set(key, state);
    if (!profile) {
      teamProfiles.set(safeRoom, {
        teamName: state.teamName,
        members: state.members.map((m) => ({ ...m })),
      });
    }
    scheduleSaveToDisk();
  }
  return state;
}

interface ClientSession {
  ws: WebSocket;
  roomId: string;
  storeKey: string;
  presence: PresenceClient;
}

const clientsBySocket = new Map<WebSocket, ClientSession>();

function getRoomPresence(storeKey: string): PresenceClient[] {
  const list: PresenceClient[] = [];
  for (const session of clientsBySocket.values()) {
    if (session.storeKey === storeKey && session.ws.readyState === WebSocket.OPEN) {
      list.push(session.presence);
    }
  }
  return list;
}

function broadcastToStoreKey(storeKey: string, payload: unknown): void {
  const encoded = JSON.stringify(payload);
  for (const session of clientsBySocket.values()) {
    if (session.storeKey === storeKey && session.ws.readyState === WebSocket.OPEN) {
      session.ws.send(encoded);
    }
  }
}

function broadcastPresence(storeKey: string): void {
  broadcastToStoreKey(storeKey, {
    type: 'presence:sync',
    clients: getRoomPresence(storeKey),
  });
}

function sanitizeMembers(raw: unknown, fallback: TeamMember[]): TeamMember[] {
  if (!Array.isArray(raw) || raw.length < MIN_MEMBERS || raw.length > MAX_MEMBERS) {
    return fallback;
  }
  const seen = new Set<string>();
  const result: TeamMember[] = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const obj = entry as Record<string, unknown>;
    const rawId = isValidMemberId(obj.id) ? obj.id : `m${idx + 1}`;
    if (seen.has(rawId)) return;
    seen.add(rawId);
    const rawName = typeof obj.name === 'string' ? obj.name.trim().slice(0, 40) : '';
    const rawRole = typeof obj.role === 'string' ? obj.role.trim().slice(0, 40) : '';
    const name = rawName || `สมาชิกคนที่ ${result.length + 1}`;
    result.push({
      id: rawId,
      name,
      role: rawRole || 'ทีมงาน',
      shortLabel: name.slice(0, 14),
    });
  });
  return result.length >= MIN_MEMBERS ? result : fallback;
}

function syncTeamProfileToOpenWeeks(roomId: string, profile: TeamProfile): void {
  teamProfiles.set(roomId, {
    teamName: profile.teamName,
    members: profile.members.map((m) => ({ ...m })),
  });
  for (const [key, wsState] of workspaces.entries()) {
    if (wsState.roomId !== roomId) continue;
    wsState.teamName = profile.teamName;
    wsState.members = profile.members.map((m) => ({ ...m }));
    const validIds = new Set(profile.members.map((m) => m.id));
    for (const day of DAYS) {
      for (const slot of TIME_SLOTS) {
        const cell = wsState.availability[day.key][slot.id];
        const nextCell: Record<string, boolean> = {};
        for (const id of validIds) {
          nextCell[id] = Boolean(cell[id]);
        }
        wsState.availability[day.key][slot.id] = nextCell;
      }
    }
    wsState.updatedAt = new Date().toISOString();
    wsState.version += 1;
    broadcastToStoreKey(key, { type: 'state:sync', state: wsState });
  }
}

async function startServer(): Promise<void> {
  loadStoreFromDisk();

  const app = express();
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'realtime-server', timestamp: new Date().toISOString() });
  });

  app.post('/api/teams', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const rawName = typeof body?.teamName === 'string' ? body.teamName.trim().slice(0, 60) : '';
    const teamName = rawName || 'ทีมใหม่';
    const rawCount = Number(body?.memberCount ?? 3);
    const memberCount = Number.isFinite(rawCount)
      ? Math.min(MAX_MEMBERS, Math.max(MIN_MEMBERS, Math.floor(rawCount)))
      : 3;

    const roomId = body?.roomId
      ? sanitizeRoomId(body.roomId)
      : `team-${Math.random().toString(36).slice(2, 8)}`;

    const weekStart = isValidIsoDate(body?.weekStart) ? body.weekStart : getMondayIso();
    const members = createDefaultMembers(memberCount);
    const state = createInitialWorkspaceState(roomId, weekStart, teamName, members);
    const key = makeStoreKey(roomId, weekStart);

    workspaces.set(key, state);
    teamProfiles.set(roomId, {
      teamName,
      members: members.map((m) => ({ ...m })),
    });
    scheduleSaveToDisk();

    res.status(201).json({ roomId, teamName, memberCount, state });
  });

  app.get('/api/workspace/:roomId', (req, res) => {
    const roomId = sanitizeRoomId(req.params.roomId);
    const weekStart = isValidIsoDate(req.query.weekStart)
      ? req.query.weekStart
      : getMondayIso();
    res.json(getOrCreateWorkspace(roomId, weekStart));
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    ws.on('message', (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;
      if (type === 'join') {
        const roomId = sanitizeRoomId(msg.roomId);
        const weekStart = isValidIsoDate(msg.weekStart) ? msg.weekStart : getMondayIso();
        const storeKey = makeStoreKey(roomId, weekStart);
        const clientId =
          typeof msg.clientId === 'string' && msg.clientId.trim()
            ? msg.clientId.trim().slice(0, 64)
            : `client-${Math.random().toString(36).slice(2, 10)}`;
        const displayName =
          typeof msg.displayName === 'string' && msg.displayName.trim()
            ? msg.displayName.trim().slice(0, 50)
            : 'สมาชิกทีม';
        const activeActor =
          typeof msg.activeActor === 'string' ? msg.activeActor.slice(0, 24) : 'm1';

        const prevSession = clientsBySocket.get(ws);
        const prevStoreKey = prevSession?.storeKey;
        clientsBySocket.set(ws, {
          ws,
          roomId,
          storeKey,
          presence: { clientId, displayName, activeActor, joinedAt: new Date().toISOString() },
        });
        if (prevStoreKey && prevStoreKey !== storeKey) {
          broadcastPresence(prevStoreKey);
        }
        ws.send(JSON.stringify({ type: 'state:sync', state: getOrCreateWorkspace(roomId, weekStart) }));
        broadcastPresence(storeKey);
        return;
      }

      const session = clientsBySocket.get(ws);
      if (!session) return;

      const roomId = sanitizeRoomId(msg.roomId);
      const weekStart = isValidIsoDate(msg.weekStart) ? msg.weekStart : getMondayIso();
      if (makeStoreKey(roomId, weekStart) !== session.storeKey) return;

      const state = getOrCreateWorkspace(roomId, weekStart);

      if (type === 'availability:toggle') {
        if (
          !isValidDayKey(msg.day) ||
          !isValidTimeSlotId(msg.slot) ||
          !isValidMemberId(msg.memberId) ||
          typeof msg.available !== 'boolean'
        ) {
          return;
        }
        if (!state.members.some((m) => m.id === msg.memberId)) return;
        state.availability[msg.day][msg.slot][msg.memberId] = msg.available;
        state.updatedAt = new Date().toISOString();
        state.version += 1;
        scheduleSaveToDisk();
        broadcastToStoreKey(session.storeKey, {
          type: 'availability:updated',
          day: msg.day,
          slot: msg.slot,
          memberId: msg.memberId,
          available: msg.available,
          updatedAt: state.updatedAt,
          version: state.version,
        });
        return;
      }

      if (type === 'availability:bulk') {
        if (!isValidMemberId(msg.memberId) || !Array.isArray(msg.updates)) return;
        if (!state.members.some((m) => m.id === msg.memberId)) return;
        for (const item of msg.updates.slice(0, 63)) {
          if (!item || typeof item !== 'object') continue;
          const entry = item as Record<string, unknown>;
          if (
            isValidDayKey(entry.day) &&
            isValidTimeSlotId(entry.slot) &&
            typeof entry.available === 'boolean'
          ) {
            state.availability[entry.day][entry.slot][msg.memberId] = entry.available;
          }
        }
        state.updatedAt = new Date().toISOString();
        state.version += 1;
        scheduleSaveToDisk();
        broadcastToStoreKey(session.storeKey, { type: 'state:sync', state });
        return;
      }

      if (type === 'approval:update') {
        if (!isValidDayKey(msg.day) || !isValidApprovalStatus(msg.status)) return;
        const approvedSlot = isValidTimeSlotId(msg.approvedSlot) ? msg.approvedSlot : '';
        const approverName =
          typeof msg.approverName === 'string' ? msg.approverName.trim().slice(0, 60) : '';
        const note = typeof msg.note === 'string' ? msg.note.trim().slice(0, 200) : '';
        const updatedApproval: DayApproval = {
          status: msg.status,
          approvedSlot,
          approverName,
          note,
          updatedAt: new Date().toISOString(),
        };
        state.approvals[msg.day] = updatedApproval;
        state.updatedAt = updatedApproval.updatedAt!;
        state.version += 1;
        scheduleSaveToDisk();
        broadcastToStoreKey(session.storeKey, {
          type: 'approval:updated',
          day: msg.day,
          approval: updatedApproval,
          updatedAt: state.updatedAt,
          version: state.version,
        });
        return;
      }

      if (type === 'members:update') {
        const nextMembers = sanitizeMembers(msg.members, state.members);
        syncTeamProfileToOpenWeeks(roomId, { teamName: state.teamName, members: nextMembers });
        scheduleSaveToDisk();
        return;
      }

      if (type === 'team:rename') {
        const nextName =
          typeof msg.teamName === 'string' && msg.teamName.trim()
            ? msg.teamName.trim().slice(0, 60)
            : state.teamName;
        syncTeamProfileToOpenWeeks(roomId, { teamName: nextName, members: state.members });
        scheduleSaveToDisk();
        return;
      }

      if (type === 'workspace:clear') {
        const scope = msg.scope as ClearScope;
        if (
          scope !== 'member-availability' &&
          scope !== 'all-availability' &&
          scope !== 'approvals' &&
          scope !== 'all'
        ) {
          return;
        }
        if (scope === 'member-availability') {
          if (!isValidMemberId(msg.memberId)) return;
          for (const day of DAYS) {
            for (const slot of TIME_SLOTS) {
              state.availability[day.key][slot.id][msg.memberId] = false;
            }
          }
        } else if (scope === 'all-availability') {
          state.availability = createEmptyAvailability(state.members);
        } else if (scope === 'approvals') {
          state.approvals = createDefaultApprovals();
        } else {
          if (Boolean(msg.resetMembersToDefault)) {
            const defaultMembers = createDefaultMembers(3);
            state.members = defaultMembers;
            teamProfiles.set(roomId, {
              teamName: state.teamName,
              members: defaultMembers.map((m) => ({ ...m })),
            });
          }
          state.availability = createEmptyAvailability(state.members);
          state.approvals = createDefaultApprovals();
        }
        state.updatedAt = new Date().toISOString();
        state.version += 1;
        scheduleSaveToDisk();
        broadcastToStoreKey(session.storeKey, { type: 'state:sync', state });
      }
    });

    ws.on('close', () => {
      const session = clientsBySocket.get(ws);
      if (session) {
        clientsBySocket.delete(ws);
        broadcastPresence(session.storeKey);
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TeamSync server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
