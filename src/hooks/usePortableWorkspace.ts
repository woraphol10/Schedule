import { useCallback, useEffect, useRef, useState } from 'react';
import { decodeWorkspaceSnapshot } from '../lib/shareSnapshot.ts';
import {
  createDefaultApprovals,
  createDefaultMembers,
  createEmptyAvailability,
  createInitialWorkspaceState,
  DAYS,
  getMondayIso,
  MAX_MEMBERS,
  MIN_MEMBERS,
  normalizeWorkspaceState,
  sanitizeRoomId,
  TIME_SLOTS,
} from '../shared/schedule.ts';
import type {
  ApprovalStatus,
  ClearScope,
  DayApproval,
  DayKey,
  MemberId,
  PresenceClient,
  TeamMember,
  TimeSlotId,
  WorkspaceState,
} from '../shared/schedule.ts';

export type SyncMode = 'local' | 'server-connecting' | 'server-connected';

interface StoredTeamProfile {
  teamName: string;
  members: TeamMember[];
}

function weekStorageKey(roomId: string, weekStart: string): string {
  return `teamsync_ws_v3::${sanitizeRoomId(roomId)}::${weekStart}`;
}

function profileStorageKey(roomId: string): string {
  return `teamsync_profile_v3::${sanitizeRoomId(roomId)}`;
}

function loadLocalProfile(roomId: string): StoredTeamProfile | null {
  try {
    const raw = window.localStorage.getItem(profileStorageKey(roomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredTeamProfile;
    if (!parsed || !Array.isArray(parsed.members) || parsed.members.length < MIN_MEMBERS) {
      return null;
    }
    return {
      teamName:
        typeof parsed.teamName === 'string' && parsed.teamName.trim()
          ? parsed.teamName.trim().slice(0, 60)
          : `ทีม ${roomId}`,
      members: parsed.members.slice(0, MAX_MEMBERS),
    };
  } catch {
    return null;
  }
}

function saveLocalWorkspace(state: WorkspaceState): void {
  try {
    window.localStorage.setItem(
      weekStorageKey(state.roomId, state.weekStart),
      JSON.stringify(state)
    );
    window.localStorage.setItem(
      profileStorageKey(state.roomId),
      JSON.stringify({
        teamName: state.teamName,
        members: state.members,
      })
    );
  } catch {
    // ignore storage quota
  }
}

function loadLocalWorkspace(roomId: string, weekStart: string): WorkspaceState {
  const safeRoom = sanitizeRoomId(roomId);
  const safeWeek = weekStart || getMondayIso();
  const profile = loadLocalProfile(safeRoom);

  try {
    const raw = window.localStorage.getItem(weekStorageKey(safeRoom, safeWeek));
    if (raw) {
      const parsed = JSON.parse(raw) as WorkspaceState;
      const normalized = normalizeWorkspaceState(parsed);
      if (profile) {
        normalized.teamName = profile.teamName;
        normalized.members = profile.members;
        normalized.availability = (() => {
          const next = createEmptyAvailability(profile.members);
          for (const day of DAYS) {
            for (const slot of TIME_SLOTS) {
              for (const m of profile.members) {
                next[day.key][slot.id][m.id] = Boolean(
                  normalized.availability[day.key]?.[slot.id]?.[m.id]
                );
              }
            }
          }
          return next;
        })();
      }
      return normalized;
    }
  } catch {
    // ignore corrupted cache
  }

  return createInitialWorkspaceState(
    safeRoom,
    safeWeek,
    profile?.teamName,
    profile?.members
  );
}

function generateTeamId(name: string): string {
  const asciiSlug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  const rand = Math.random().toString(36).slice(2, 7);
  return asciiSlug ? `${asciiSlug}-${rand}` : `team-${rand}`;
}

export function usePortableWorkspace(
  roomId: string,
  weekStart: string,
  activeActor: string
) {
  const safeRoomId = sanitizeRoomId(roomId);
  const safeWeek = weekStart || getMondayIso();

  const [state, setState] = useState<WorkspaceState>(() => {
    const snapshot = decodeWorkspaceSnapshot(window.location.hash);
    if (snapshot && snapshot.roomId === safeRoomId && snapshot.weekStart === safeWeek) {
      saveLocalWorkspace(snapshot);
      return snapshot;
    }
    return loadLocalWorkspace(safeRoomId, safeWeek);
  });

  const [syncMode, setSyncMode] = useState<SyncMode>('local');
  const [presenceClients, setPresenceClients] = useState<PresenceClient[]>([]);
  const [importedSnapshotNotice, setImportedSnapshotNotice] = useState<boolean>(false);

  const wsRef = useRef<WebSocket | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const clientIdRef = useRef<string>(
    `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  );
  const activeActorRef = useRef(activeActor);
  activeActorRef.current = activeActor;

  const sendWs = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const broadcastTabSync = useCallback((nextState: WorkspaceState) => {
    try {
      bcRef.current?.postMessage({ type: 'state:sync', state: nextState });
    } catch {
      // BroadcastChannel unsupported or closed
    }
  }, []);

  // Handle URL hash snapshot (#s=...) & initial local load on room/week change
  useEffect(() => {
    const snapshot = decodeWorkspaceSnapshot(window.location.hash);
    if (snapshot && snapshot.roomId === safeRoomId && snapshot.weekStart === safeWeek) {
      setState(snapshot);
      saveLocalWorkspace(snapshot);
      setImportedSnapshotNotice(true);
      // Clean hash after importing so subsequent local edits aren't overwritten on refresh
      const cleanUrl = `${window.location.pathname}?team=${encodeURIComponent(safeRoomId)}&week=${encodeURIComponent(safeWeek)}`;
      window.history.replaceState({}, '', cleanUrl);
    } else {
      const local = loadLocalWorkspace(safeRoomId, safeWeek);
      setState(local);
      saveLocalWorkspace(local);
      setImportedSnapshotNotice(false);
    }
  }, [safeRoomId, safeWeek]);

  // Same-browser cross-tab real-time sync via BroadcastChannel
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(`teamsync_bc_v3::${safeRoomId}::${safeWeek}`);
    bcRef.current = channel;
    channel.onmessage = (event) => {
      const msg = event.data as { type?: string; state?: WorkspaceState } | undefined;
      if (msg?.type === 'state:sync' && msg.state) {
        const normalized = normalizeWorkspaceState(msg.state);
        setState(normalized);
        saveLocalWorkspace(normalized);
      }
    };
    return () => {
      channel.close();
      bcRef.current = null;
    };
  }, [safeRoomId, safeWeek]);

  // Progressive enhancement: connect to Node WebSocket server ONLY if /api/health returns JSON mode: realtime-server
  useEffect(() => {
    let cancelled = false;
    let reconnectTimer: number | null = null;

    const tryAttachServer = async () => {
      try {
        const res = await fetch('/api/health');
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('application/json')) {
          if (!cancelled) setSyncMode('local');
          return;
        }
        const health = (await res.json()) as { ok?: boolean; mode?: string };
        if (!health?.ok || health?.mode !== 'realtime-server') {
          if (!cancelled) setSyncMode('local');
          return;
        }
      } catch {
        if (!cancelled) setSyncMode('local');
        return;
      }

      if (cancelled) return;
      setSyncMode('server-connecting');

      const connectWs = () => {
        if (cancelled) return;
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) {
            ws.close();
            return;
          }
          setSyncMode('server-connected');
          ws.send(
            JSON.stringify({
              type: 'join',
              roomId: safeRoomId,
              weekStart: safeWeek,
              clientId: clientIdRef.current,
              displayName: 'สมาชิกทีม',
              activeActor: activeActorRef.current,
            })
          );
        };

        ws.onmessage = (event) => {
          if (cancelled) return;
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          } catch {
            return;
          }

          if (msg.type === 'state:sync' && msg.state) {
            const incomingState = normalizeWorkspaceState(msg.state as WorkspaceState);
            setState((prev) => {
              // If local cache already has data and server is completely fresh empty v1, push local snapshot once?
              // Server wins when version > 1 or server has updates
              if (incomingState.version >= prev.version || incomingState.updatedAt >= prev.updatedAt) {
                saveLocalWorkspace(incomingState);
                return incomingState;
              }
              return prev;
            });
            return;
          }

          if (msg.type === 'presence:sync' && Array.isArray(msg.clients)) {
            setPresenceClients(msg.clients as PresenceClient[]);
            return;
          }

          if (msg.type === 'availability:updated') {
            const day = msg.day as DayKey;
            const slot = msg.slot as TimeSlotId;
            const memberId = msg.memberId as MemberId;
            const available = Boolean(msg.available);
            setState((prev) => {
              const next: WorkspaceState = {
                ...prev,
                availability: {
                  ...prev.availability,
                  [day]: {
                    ...prev.availability[day],
                    [slot]: {
                      ...prev.availability[day][slot],
                      [memberId]: available,
                    },
                  },
                },
                updatedAt: String(msg.updatedAt ?? new Date().toISOString()),
                version: Number(msg.version ?? prev.version + 1),
              };
              saveLocalWorkspace(next);
              return next;
            });
            return;
          }

          if (msg.type === 'approval:updated' && msg.approval) {
            const day = msg.day as DayKey;
            const approval = msg.approval as DayApproval;
            setState((prev) => {
              const next: WorkspaceState = {
                ...prev,
                approvals: {
                  ...prev.approvals,
                  [day]: approval,
                },
                updatedAt: String(msg.updatedAt ?? new Date().toISOString()),
                version: Number(msg.version ?? prev.version + 1),
              };
              saveLocalWorkspace(next);
              return next;
            });
          }
        };

        ws.onclose = () => {
          if (cancelled) return;
          setSyncMode('server-connecting');
          reconnectTimer = window.setTimeout(connectWs, 2000);
        };

        ws.onerror = () => {
          ws.close();
        };
      };

      connectWs();
    };

    void tryAttachServer();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [safeRoomId, safeWeek]);

  const toggleAvailability = useCallback(
    (day: DayKey, slot: TimeSlotId, memberId: MemberId, available: boolean) => {
      setState((prev) => {
        const next: WorkspaceState = {
          ...prev,
          availability: {
            ...prev.availability,
            [day]: {
              ...prev.availability[day],
              [slot]: {
                ...prev.availability[day][slot],
                [memberId]: available,
              },
            },
          },
          updatedAt: new Date().toISOString(),
          version: prev.version + 1,
        };
        saveLocalWorkspace(next);
        broadcastTabSync(next);
        return next;
      });

      sendWs({
        type: 'availability:toggle',
        roomId: safeRoomId,
        weekStart: safeWeek,
        day,
        slot,
        memberId,
        available,
      });
    },
    [safeRoomId, safeWeek, broadcastTabSync, sendWs]
  );

  const bulkSetAvailability = useCallback(
    (memberId: MemberId, updates: Array<{ day: DayKey; slot: TimeSlotId; available: boolean }>) => {
      setState((prev) => {
        const nextAvailability = { ...prev.availability };
        for (const item of updates) {
          nextAvailability[item.day] = {
            ...nextAvailability[item.day],
            [item.slot]: {
              ...nextAvailability[item.day][item.slot],
              [memberId]: item.available,
            },
          };
        }
        const next: WorkspaceState = {
          ...prev,
          availability: nextAvailability,
          updatedAt: new Date().toISOString(),
          version: prev.version + 1,
        };
        saveLocalWorkspace(next);
        broadcastTabSync(next);
        return next;
      });

      sendWs({
        type: 'availability:bulk',
        roomId: safeRoomId,
        weekStart: safeWeek,
        memberId,
        updates,
      });
    },
    [safeRoomId, safeWeek, broadcastTabSync, sendWs]
  );

  const updateApproval = useCallback(
    (
      day: DayKey,
      status: ApprovalStatus,
      approvedSlot: TimeSlotId | '',
      approverName: string,
      note: string
    ) => {
      const nextApproval: DayApproval = {
        status,
        approvedSlot,
        approverName: approverName.trim().slice(0, 60),
        note: note.trim().slice(0, 200),
        updatedAt: new Date().toISOString(),
      };

      setState((prev) => {
        const next: WorkspaceState = {
          ...prev,
          approvals: {
            ...prev.approvals,
            [day]: nextApproval,
          },
          updatedAt: nextApproval.updatedAt!,
          version: prev.version + 1,
        };
        saveLocalWorkspace(next);
        broadcastTabSync(next);
        return next;
      });

      sendWs({
        type: 'approval:update',
        roomId: safeRoomId,
        weekStart: safeWeek,
        day,
        status,
        approvedSlot,
        approverName,
        note,
      });
    },
    [safeRoomId, safeWeek, broadcastTabSync, sendWs]
  );

  const updateMembers = useCallback(
    (members: TeamMember[]) => {
      setState((prev) => {
        const nextAvailability = createEmptyAvailability(members);
        for (const day of DAYS) {
          for (const slot of TIME_SLOTS) {
            for (const m of members) {
              nextAvailability[day.key][slot.id][m.id] = Boolean(
                prev.availability[day.key]?.[slot.id]?.[m.id]
              );
            }
          }
        }
        const next: WorkspaceState = {
          ...prev,
          members,
          availability: nextAvailability,
          updatedAt: new Date().toISOString(),
          version: prev.version + 1,
        };
        saveLocalWorkspace(next);
        broadcastTabSync(next);
        return next;
      });

      sendWs({
        type: 'members:update',
        roomId: safeRoomId,
        weekStart: safeWeek,
        members,
      });
    },
    [safeRoomId, safeWeek, broadcastTabSync, sendWs]
  );

  const renameTeam = useCallback(
    (teamName: string) => {
      const cleanName = (teamName.trim() || state.teamName).slice(0, 60);
      setState((prev) => {
        const next: WorkspaceState = {
          ...prev,
          teamName: cleanName,
          updatedAt: new Date().toISOString(),
          version: prev.version + 1,
        };
        saveLocalWorkspace(next);
        broadcastTabSync(next);
        return next;
      });

      sendWs({
        type: 'team:rename',
        roomId: safeRoomId,
        weekStart: safeWeek,
        teamName: cleanName,
      });
    },
    [safeRoomId, safeWeek, state.teamName, broadcastTabSync, sendWs]
  );

  const clearWorkspace = useCallback(
    (scope: ClearScope, options?: { memberId?: MemberId; resetMembersToDefault?: boolean }) => {
      setState((prev) => {
        let next: WorkspaceState;
        if (scope === 'member-availability' && options?.memberId) {
          const nextAvailability = { ...prev.availability };
          for (const day of DAYS) {
            nextAvailability[day.key] = { ...nextAvailability[day.key] };
            for (const slot of TIME_SLOTS) {
              nextAvailability[day.key][slot.id] = {
                ...nextAvailability[day.key][slot.id],
                [options.memberId]: false,
              };
            }
          }
          next = {
            ...prev,
            availability: nextAvailability,
            updatedAt: new Date().toISOString(),
            version: prev.version + 1,
          };
        } else if (scope === 'all-availability') {
          next = {
            ...prev,
            availability: createEmptyAvailability(prev.members),
            updatedAt: new Date().toISOString(),
            version: prev.version + 1,
          };
        } else if (scope === 'approvals') {
          next = {
            ...prev,
            approvals: createDefaultApprovals(),
            updatedAt: new Date().toISOString(),
            version: prev.version + 1,
          };
        } else {
          const nextMembers = options?.resetMembersToDefault
            ? createDefaultMembers(3)
            : prev.members;
          next = {
            ...prev,
            members: nextMembers,
            availability: createEmptyAvailability(nextMembers),
            approvals: createDefaultApprovals(),
            updatedAt: new Date().toISOString(),
            version: prev.version + 1,
          };
        }
        saveLocalWorkspace(next);
        broadcastTabSync(next);
        return next;
      });

      sendWs({
        type: 'workspace:clear',
        roomId: safeRoomId,
        weekStart: safeWeek,
        scope,
        memberId: options?.memberId,
        resetMembersToDefault: options?.resetMembersToDefault,
      });
    },
    [safeRoomId, safeWeek, broadcastTabSync, sendWs]
  );

  const createNewTeam = useCallback(
    async (teamName: string, memberCount: number): Promise<{ roomId: string; teamName: string }> => {
      const cleanName = (teamName.trim() || 'ทีมใหม่').slice(0, 60);
      const newRoomId = generateTeamId(cleanName);
      const members = createDefaultMembers(memberCount);
      const initial = createInitialWorkspaceState(newRoomId, safeWeek, cleanName, members);
      saveLocalWorkspace(initial);

      // If Node server is available, register team there too
      if (syncMode === 'server-connected' || syncMode === 'server-connecting') {
        try {
          await fetch('/api/teams', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              roomId: newRoomId,
              teamName: cleanName,
              memberCount,
              weekStart: safeWeek,
            }),
          });
        } catch {
          // already saved in localStorage
        }
      }

      return { roomId: newRoomId, teamName: cleanName };
    },
    [safeWeek, syncMode]
  );

  return {
    state,
    syncMode,
    presenceClients,
    importedSnapshotNotice,
    dismissSnapshotNotice: () => setImportedSnapshotNotice(false),
    toggleAvailability,
    bulkSetAvailability,
    updateApproval,
    updateMembers,
    renameTeam,
    clearWorkspace,
    createNewTeam,
  };
}
