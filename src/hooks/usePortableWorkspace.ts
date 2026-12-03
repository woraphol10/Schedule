import { useCallback, useEffect, useRef, useState } from 'react';
import {
  doc,
  getDoc,
  increment,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { Timestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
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
  parseApprovedSlots,
  sanitizeRoomId,
  serializeApprovedSlots,
  TIME_SLOTS,
} from '../shared/schedule.ts';
import type {
  ApprovalStatus,
  ClearScope,
  DayApproval,
  DayKey,
  MemberId,
  TeamMember,
  TimeSlotId,
  WorkspaceState,
} from '../shared/schedule.ts';

export type SyncMode = 'connecting' | 'cloud-synced' | 'offline';

interface StoredTeamProfile {
  teamName: string;
  members: TeamMember[];
}

interface FirestoreTeamDoc {
  roomId: string;
  teamName: string;
  members: TeamMember[];
  updatedAt?: Timestamp | string | null;
}

interface FirestoreWeekDoc {
  roomId: string;
  weekStart: string;
  availability: WorkspaceState['availability'];
  approvals: WorkspaceState['approvals'];
  version?: number;
  updatedAt?: Timestamp | string | null;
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
        const nextAvail = createEmptyAvailability(profile.members);
        for (const day of DAYS) {
          for (const slot of TIME_SLOTS) {
            for (const m of profile.members) {
              nextAvail[day.key][slot.id][m.id] = Boolean(
                normalized.availability[day.key]?.[slot.id]?.[m.id]
              );
            }
          }
        }
        normalized.availability = nextAvail;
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
  const rand = Math.random().toString(36).slice(2, 8);
  const candidate = asciiSlug ? `${asciiSlug}-${rand}` : `team-${rand}`;
  return candidate.length >= 6 ? candidate : `team-${rand}`;
}

function timestampToIso(ts: Timestamp | string | null | undefined): string {
  if (!ts) return new Date().toISOString();
  if (typeof ts === 'string') return ts;
  if (typeof (ts as Timestamp).toDate === 'function') {
    return (ts as Timestamp).toDate().toISOString();
  }
  return new Date().toISOString();
}

export function usePortableWorkspace(
  roomId: string,
  weekStart: string,
  _activeActor: string,
  preferredDefaultName?: string
) {
  const safeRoomId = sanitizeRoomId(roomId);
  const safeWeek = weekStart || getMondayIso();

  const [state, setState] = useState<WorkspaceState>(() => {
    const snapshot = decodeWorkspaceSnapshot(window.location.hash);
    if (snapshot && snapshot.roomId === safeRoomId && snapshot.weekStart === safeWeek) {
      saveLocalWorkspace(snapshot);
      return snapshot;
    }
    const local = loadLocalWorkspace(safeRoomId, safeWeek);
    if (preferredDefaultName && local.teamName === `ทีม ${safeRoomId}`) {
      local.teamName = preferredDefaultName;
    }
    return local;
  });

  const [syncMode, setSyncMode] = useState<SyncMode>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connecting'
  );
  const [importedSnapshotNotice, setImportedSnapshotNotice] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const stateRef = useRef<WorkspaceState>(state);
  stateRef.current = state;

  const teamPartRef = useRef<{ teamName: string; members: TeamMember[] } | null>(null);
  const weekPartRef = useRef<FirestoreWeekDoc | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const ensuringInitRef = useRef<string | null>(null);
  const importedSnapshotRef = useRef<WorkspaceState | null>(null);

  const broadcastTabSync = useCallback((nextState: WorkspaceState) => {
    try {
      bcRef.current?.postMessage({ type: 'state:sync', state: nextState });
    } catch {
      // BroadcastChannel unsupported or closed
    }
  }, []);

  // Handle URL hash snapshot (#s=...) & initial local cache on room/week change
  useEffect(() => {
    const snapshot = decodeWorkspaceSnapshot(window.location.hash);
    if (snapshot && snapshot.roomId === safeRoomId && snapshot.weekStart === safeWeek) {
      importedSnapshotRef.current = snapshot;
      setState(snapshot);
      saveLocalWorkspace(snapshot);
      setImportedSnapshotNotice(true);
      const cleanUrl = `${window.location.pathname}?team=${encodeURIComponent(safeRoomId)}&week=${encodeURIComponent(safeWeek)}`;
      window.history.replaceState({}, '', cleanUrl);
    } else {
      importedSnapshotRef.current = null;
      const local = loadLocalWorkspace(safeRoomId, safeWeek);
      if (preferredDefaultName && local.teamName === `ทีม ${safeRoomId}`) {
        local.teamName = preferredDefaultName;
      }
      stateRef.current = local;
      setState(local);
      saveLocalWorkspace(local);
      setImportedSnapshotNotice(false);
    }
    teamPartRef.current = null;
    weekPartRef.current = null;
    ensuringInitRef.current = null;
    setSyncMode(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connecting');
    setSyncError(null);
  }, [safeRoomId, safeWeek, preferredDefaultName]);

  // Same-browser cross-tab sync via BroadcastChannel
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

  // Track browser online/offline status
  useEffect(() => {
    const onOffline = () => setSyncMode('offline');
    const onOnline = () => setSyncMode('connecting');
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // Merge latest team + week documents from Firestore into React state
  const applyMergedFirestoreState = useCallback(() => {
    const base = stateRef.current;
    const teamPart = teamPartRef.current;
    const weekPart = weekPartRef.current;

    const merged = normalizeWorkspaceState({
      roomId: safeRoomId,
      weekStart: safeWeek,
      teamName: teamPart?.teamName ?? base.teamName,
      members: teamPart?.members ?? base.members,
      availability: weekPart?.availability ?? base.availability,
      approvals: weekPart?.approvals ?? base.approvals,
      updatedAt: weekPart?.updatedAt
        ? timestampToIso(weekPart.updatedAt)
        : teamPart
          ? base.updatedAt
          : base.updatedAt,
      version: typeof weekPart?.version === 'number' ? weekPart.version : base.version,
    });

    setState(merged);
    saveLocalWorkspace(merged);
  }, [safeRoomId, safeWeek]);

  // Ensure team & week documents exist in Firestore when opening a fresh room/week
  const ensureFirestoreDocs = useCallback(
    async (seedState: WorkspaceState) => {
      const initKey = `${safeRoomId}::${safeWeek}`;
      if (ensuringInitRef.current === initKey) return;
      ensuringInitRef.current = initKey;

      const teamRef = doc(db, 'teams', safeRoomId);
      const weekRef = doc(db, 'teams', safeRoomId, 'weeks', safeWeek);

      try {
        const [teamSnap, weekSnap] = await Promise.all([getDoc(teamRef), getDoc(weekRef)]);
        if (teamSnap.exists() && weekSnap.exists()) return;

        const batch = writeBatch(db);
        if (!teamSnap.exists()) {
          batch.set(teamRef, {
            roomId: safeRoomId,
            teamName: seedState.teamName.slice(0, 60) || `ทีม ${safeRoomId}`,
            members: seedState.members.slice(0, MAX_MEMBERS),
            updatedAt: serverTimestamp(),
          });
        }
        if (!weekSnap.exists()) {
          batch.set(weekRef, {
            roomId: safeRoomId,
            weekStart: safeWeek,
            availability: seedState.availability,
            approvals: seedState.approvals,
            version: Math.max(1, seedState.version || 1),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } catch (err) {
        ensuringInitRef.current = null;
        if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
          handleFirestoreError(err, OperationType.WRITE, `teams/${safeRoomId}/weeks/${safeWeek}`);
        }
      }
    },
    [safeRoomId, safeWeek]
  );

  // Real-time Firestore onSnapshot listeners for team profile & weekly schedule
  useEffect(() => {
    const teamPath = `teams/${safeRoomId}`;
    const weekPath = `teams/${safeRoomId}/weeks/${safeWeek}`;
    const teamRef = doc(db, 'teams', safeRoomId);
    const weekRef = doc(db, 'teams', safeRoomId, 'weeks', safeWeek);

    let teamLoaded = false;
    let weekLoaded = false;

    const unsubTeam = onSnapshot(
      teamRef,
      { includeMetadataChanges: true },
      (snap) => {
        teamLoaded = true;
        if (snap.exists()) {
          const data = snap.data() as FirestoreTeamDoc;
          teamPartRef.current = {
            teamName: data.teamName,
            members: data.members,
          };
          applyMergedFirestoreState();
        } else if (weekLoaded) {
          void ensureFirestoreDocs(importedSnapshotRef.current ?? stateRef.current);
        }

        if (!snap.metadata.fromCache) {
          setSyncMode('cloud-synced');
          setSyncError(null);
        } else if (navigator.onLine) {
          setSyncMode((prev) => (prev === 'cloud-synced' ? prev : 'connecting'));
        }
      },
      (err) => {
        setSyncMode('offline');
        setSyncError('ไม่สามารถซิงค์ข้อมูลห้องทีมนี้ได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต');
        try {
          handleFirestoreError(err, OperationType.GET, teamPath);
        } catch {
          // captured in syncError banner without crashing UI
        }
      }
    );

    const unsubWeek = onSnapshot(
      weekRef,
      { includeMetadataChanges: true },
      (snap) => {
        weekLoaded = true;
        if (snap.exists()) {
          const data = snap.data() as FirestoreWeekDoc;
          weekPartRef.current = data;
          applyMergedFirestoreState();
        } else if (teamLoaded) {
          void ensureFirestoreDocs(importedSnapshotRef.current ?? stateRef.current);
        }

        if (!snap.metadata.fromCache) {
          setSyncMode('cloud-synced');
          setSyncError(null);
        } else if (navigator.onLine) {
          setSyncMode((prev) => (prev === 'cloud-synced' ? prev : 'connecting'));
        }
      },
      (err) => {
        setSyncMode('offline');
        setSyncError('ไม่สามารถซิงค์ตารางเวลาสัปดาห์นี้ได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต');
        try {
          handleFirestoreError(err, OperationType.GET, weekPath);
        } catch {
          // captured in syncError banner without crashing UI
        }
      }
    );

    return () => {
      unsubTeam();
      unsubWeek();
    };
  }, [safeRoomId, safeWeek, applyMergedFirestoreState, ensureFirestoreDocs]);

  const persistWeekUpdate = useCallback(
    async (dotFields: Record<string, unknown>, fallbackState: WorkspaceState) => {
      const teamRef = doc(db, 'teams', safeRoomId);
      const weekRef = doc(db, 'teams', safeRoomId, 'weeks', safeWeek);
      try {
        await updateDoc(weekRef, {
          ...dotFields,
          version: increment(1),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code === 'not-found') {
          try {
            const batch = writeBatch(db);
            const teamSnap = await getDoc(teamRef);
            if (!teamSnap.exists()) {
              batch.set(teamRef, {
                roomId: safeRoomId,
                teamName: fallbackState.teamName.slice(0, 60) || `ทีม ${safeRoomId}`,
                members: fallbackState.members.slice(0, MAX_MEMBERS),
                updatedAt: serverTimestamp(),
              });
            }
            batch.set(weekRef, {
              roomId: safeRoomId,
              weekStart: safeWeek,
              availability: fallbackState.availability,
              approvals: fallbackState.approvals,
              version: Math.max(1, fallbackState.version || 1),
              updatedAt: serverTimestamp(),
            });
            await batch.commit();
            return;
          } catch (batchErr) {
            handleFirestoreError(batchErr, OperationType.WRITE, `teams/${safeRoomId}/weeks/${safeWeek}`);
          }
        }
        if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
          handleFirestoreError(err, OperationType.UPDATE, `teams/${safeRoomId}/weeks/${safeWeek}`);
        }
      }
    },
    [safeRoomId, safeWeek]
  );

  const syncLocalAndRefs = useCallback(
    (next: WorkspaceState, options?: { updateTeam?: boolean; updateWeek?: boolean }) => {
      stateRef.current = next;
      if (options?.updateTeam) {
        teamPartRef.current = {
          teamName: next.teamName,
          members: next.members,
        };
      }
      if (options?.updateWeek) {
        weekPartRef.current = {
          roomId: next.roomId,
          weekStart: next.weekStart,
          availability: next.availability,
          approvals: next.approvals,
          version: next.version,
          updatedAt: next.updatedAt,
        };
      }
      setState(next);
      saveLocalWorkspace(next);
      broadcastTabSync(next);
    },
    [broadcastTabSync]
  );

  const toggleAvailability = useCallback(
    (day: DayKey, slot: TimeSlotId, memberId: MemberId, available: boolean) => {
      const prev = stateRef.current;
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
      syncLocalAndRefs(next, { updateWeek: true });

      void persistWeekUpdate(
        { [`availability.${day}.${slot}.${memberId}`]: available },
        next
      );
    },
    [persistWeekUpdate, syncLocalAndRefs]
  );

  const bulkSetAvailability = useCallback(
    (memberId: MemberId, updates: Array<{ day: DayKey; slot: TimeSlotId; available: boolean }>) => {
      const prev = stateRef.current;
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
      syncLocalAndRefs(next, { updateWeek: true });

      const dotFields: Record<string, unknown> = {};
      for (const item of updates) {
        dotFields[`availability.${item.day}.${item.slot}.${memberId}`] = item.available;
      }
      void persistWeekUpdate(dotFields, next);
    },
    [persistWeekUpdate, syncLocalAndRefs]
  );

  const updateApproval = useCallback(
    (
      day: DayKey,
      status: ApprovalStatus,
      approvedSlot: string,
      approverName: string,
      note: string
    ) => {
      const prev = stateRef.current;
      const normalizedSlot = serializeApprovedSlots(parseApprovedSlots(approvedSlot));
      const nextApproval: DayApproval = {
        status,
        approvedSlot: normalizedSlot,
        approverName: approverName.trim().slice(0, 60),
        note: note.trim().slice(0, 200),
        updatedAt: new Date().toISOString(),
      };
      const next: WorkspaceState = {
        ...prev,
        approvals: {
          ...prev.approvals,
          [day]: nextApproval,
        },
        updatedAt: nextApproval.updatedAt!,
        version: prev.version + 1,
      };
      syncLocalAndRefs(next, { updateWeek: true });

      void persistWeekUpdate({ [`approvals.${day}`]: nextApproval }, next);
    },
    [persistWeekUpdate, syncLocalAndRefs]
  );

  const updateMembers = useCallback(
    (members: TeamMember[]) => {
      const prev = stateRef.current;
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
      syncLocalAndRefs(next, { updateTeam: true, updateWeek: true });

      void (async () => {
        const teamRef = doc(db, 'teams', safeRoomId);
        const weekRef = doc(db, 'teams', safeRoomId, 'weeks', safeWeek);
        try {
          const [teamSnap, weekSnap] = await Promise.all([getDoc(teamRef), getDoc(weekRef)]);
          const batch = writeBatch(db);
          if (!teamSnap.exists()) {
            batch.set(teamRef, {
              roomId: safeRoomId,
              teamName: next.teamName,
              members,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.update(teamRef, {
              members,
              updatedAt: serverTimestamp(),
            });
          }
          if (!weekSnap.exists()) {
            batch.set(weekRef, {
              roomId: safeRoomId,
              weekStart: safeWeek,
              availability: next.availability,
              approvals: next.approvals,
              version: Math.max(1, next.version),
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.update(weekRef, {
              availability: next.availability,
              version: increment(1),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        } catch (err) {
          if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
            handleFirestoreError(err, OperationType.WRITE, `teams/${safeRoomId}`);
          }
        }
      })();
    },
    [safeRoomId, safeWeek, syncLocalAndRefs]
  );

  const renameTeam = useCallback(
    (teamName: string) => {
      const prev = stateRef.current;
      const cleanName = (teamName.trim() || prev.teamName).slice(0, 60);
      const next: WorkspaceState = {
        ...prev,
        teamName: cleanName,
        updatedAt: new Date().toISOString(),
        version: prev.version + 1,
      };
      syncLocalAndRefs(next, { updateTeam: true });

      void (async () => {
        const teamRef = doc(db, 'teams', safeRoomId);
        try {
          await updateDoc(teamRef, {
            teamName: cleanName,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          const code = (err as { code?: string })?.code;
          if (code === 'not-found') {
            await ensureFirestoreDocs(next);
          }
        }
      })();
    },
    [safeRoomId, ensureFirestoreDocs, syncLocalAndRefs]
  );

  const clearWorkspace = useCallback(
    (scope: ClearScope, options?: { memberId?: MemberId; resetMembersToDefault?: boolean }) => {
      const prev = stateRef.current;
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

      syncLocalAndRefs(next, {
        updateTeam: scope === 'all' && Boolean(options?.resetMembersToDefault),
        updateWeek: true,
      });

      if (scope === 'member-availability' && options?.memberId) {
        const dotFields: Record<string, unknown> = {};
        for (const day of DAYS) {
          for (const slot of TIME_SLOTS) {
            dotFields[`availability.${day.key}.${slot.id}.${options.memberId}`] = false;
          }
        }
        void persistWeekUpdate(dotFields, next);
      } else if (scope === 'all-availability') {
        void persistWeekUpdate({ availability: next.availability }, next);
      } else if (scope === 'approvals') {
        void persistWeekUpdate({ approvals: next.approvals }, next);
      } else {
        void (async () => {
          const teamRef = doc(db, 'teams', safeRoomId);
          const weekRef = doc(db, 'teams', safeRoomId, 'weeks', safeWeek);
          try {
            const [teamSnap, weekSnap] = await Promise.all([getDoc(teamRef), getDoc(weekRef)]);
            const batch = writeBatch(db);
            if (!teamSnap.exists()) {
              batch.set(teamRef, {
                roomId: safeRoomId,
                teamName: next.teamName,
                members: next.members,
                updatedAt: serverTimestamp(),
              });
            } else if (options?.resetMembersToDefault) {
              batch.update(teamRef, {
                members: next.members,
                updatedAt: serverTimestamp(),
              });
            }
            if (weekSnap.exists()) {
              batch.update(weekRef, {
                availability: next.availability,
                approvals: next.approvals,
                version: increment(1),
                updatedAt: serverTimestamp(),
              });
            } else {
              batch.set(weekRef, {
                roomId: safeRoomId,
                weekStart: safeWeek,
                availability: next.availability,
                approvals: next.approvals,
                version: Math.max(1, next.version),
                updatedAt: serverTimestamp(),
              });
            }
            await batch.commit();
          } catch (err) {
            if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
              handleFirestoreError(err, OperationType.WRITE, `teams/${safeRoomId}/weeks/${safeWeek}`);
            }
          }
        })();
      }
    },
    [safeRoomId, safeWeek, persistWeekUpdate, syncLocalAndRefs]
  );

  const createNewTeam = useCallback(
    async (teamName: string, memberCount: number): Promise<{ roomId: string; teamName: string }> => {
      const cleanName = (teamName.trim() || 'ทีมใหม่').slice(0, 60);
      const newRoomId = generateTeamId(cleanName);
      const members = createDefaultMembers(memberCount);
      const initial = createInitialWorkspaceState(newRoomId, safeWeek, cleanName, members);
      saveLocalWorkspace(initial);

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'teams', newRoomId), {
          roomId: newRoomId,
          teamName: cleanName,
          members,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'teams', newRoomId, 'weeks', safeWeek), {
          roomId: newRoomId,
          weekStart: safeWeek,
          availability: initial.availability,
          approvals: initial.approvals,
          version: 1,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (err) {
        if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
          handleFirestoreError(err, OperationType.WRITE, `teams/${newRoomId}`);
        }
      }

      return { roomId: newRoomId, teamName: cleanName };
    },
    [safeWeek]
  );

  return {
    state,
    syncMode,
    syncError,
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
