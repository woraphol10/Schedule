import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import {
  createDefaultApprovals,
  createDefaultMembers,
  createEmptyAvailability,
  createInitialWorkspaceState,
  DAYS,
  getMondayIso,
  MAX_MEMBERS,
  MIN_MEMBERS,
  sanitizeRoomId,
  TIME_SLOTS,
} from '../shared/schedule.ts';
import type {
  ApprovalStatus,
  AvailabilityMap,
  ClearScope,
  DayApproval,
  DayKey,
  MemberId,
  TeamMember,
  TimeSlotId,
  WorkspaceState,
} from '../shared/schedule.ts';

export type SyncStatus = 'connecting' | 'connected' | 'error';

export interface OwnedTeamSummary {
  roomId: string;
  teamName: string;
}

function generateTeamId(name: string): string {
  const asciiSlug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  const rand = Math.random().toString(36).slice(2, 8);
  return asciiSlug ? `${asciiSlug}-${rand}` : `team-${rand}`;
}

function sanitizeMembersForFirestore(members: TeamMember[]): TeamMember[] {
  const clamped = members.slice(0, MAX_MEMBERS);
  if (clamped.length < MIN_MEMBERS) return createDefaultMembers(3);
  return clamped.map((m, idx) => {
    const cleanId = m.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || `m${idx + 1}`;
    const cleanName = (m.name.trim() || `สมาชิกคนที่ ${idx + 1}`).slice(0, 40);
    const cleanRole = (m.role?.trim() || 'ทีมงาน').slice(0, 40);
    return {
      id: cleanId,
      name: cleanName,
      role: cleanRole,
      shortLabel: cleanName.slice(0, 14),
    };
  });
}

function timestampToIso(ts: unknown): string | null {
  if (!ts) return null;
  if (typeof ts === 'string') return ts;
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

export function useFirestoreWorkspace(
  user: User | null,
  authReady: boolean,
  roomId: string,
  weekStart: string
) {
  const safeRoomId = sanitizeRoomId(roomId);
  const safeWeek = weekStart || getMondayIso();

  const [state, setState] = useState<WorkspaceState>(() =>
    createInitialWorkspaceState(safeRoomId, safeWeek)
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('connecting');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [ownedTeams, setOwnedTeams] = useState<OwnedTeamSummary[]>([]);

  const stateRef = useRef(state);
  stateRef.current = state;

  // Listen to owned teams for cross-device team list
  useEffect(() => {
    if (!authReady || !user) {
      setOwnedTeams([]);
      return;
    }

    const q = query(collection(db, 'teams'), where('ownerId', '==', user.uid));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const items: OwnedTeamSummary[] = snapshot.docs.map((d) => {
          const data = d.data() as { roomId?: string; teamName?: string };
          return {
            roomId: data.roomId || d.id,
            teamName: data.teamName || d.id,
          };
        });
        setOwnedTeams(items);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'teams');
      }
    );

    return unsub;
  }, [authReady, user]);

  // Bootstrap team membership and attach real-time onSnapshot listeners
  useEffect(() => {
    if (!authReady || !user) {
      setIsLoading(false);
      setSyncStatus('connecting');
      return;
    }

    let cancelled = false;
    let unsubTeam: (() => void) | undefined;
    let unsubWeek: (() => void) | undefined;

    setIsLoading(true);
    setRoomError(null);
    setSyncStatus('connecting');

    const teamPath = `teams/${safeRoomId}`;
    const collabPath = `teams/${safeRoomId}/collaborators/${user.uid}`;
    const weekPath = `teams/${safeRoomId}/weeks/${safeWeek}`;
    const personalRoomId = `team_${user.uid}`;

    async function ensureAccessAndSubscribe() {
      if (!user) return;
      try {
        const collabRef = doc(db, 'teams', safeRoomId, 'collaborators', user.uid);
        const teamRef = doc(db, 'teams', safeRoomId);

        if (safeRoomId === personalRoomId) {
          let teamSnap;
          try {
            teamSnap = await getDoc(teamRef);
          } catch (err) {
            handleFirestoreError(err, OperationType.GET, teamPath);
          }

          if (!teamSnap.exists()) {
            const batch = writeBatch(db);
            const defaultMembers = createDefaultMembers(3);
            batch.set(teamRef, {
              roomId: safeRoomId,
              teamName: 'ทีมหลักของฉัน',
              ownerId: user.uid,
              members: defaultMembers,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            batch.set(collabRef, {
              uid: user.uid,
              role: 'owner',
              joinedAt: serverTimestamp(),
            });
            try {
              await batch.commit();
            } catch (err) {
              handleFirestoreError(err, OperationType.CREATE, teamPath);
            }
          } else {
            let collabSnap;
            try {
              collabSnap = await getDoc(collabRef);
            } catch (err) {
              handleFirestoreError(err, OperationType.GET, collabPath);
            }
            if (!collabSnap.exists()) {
              try {
                await setDoc(collabRef, {
                  uid: user.uid,
                  role: 'owner',
                  joinedAt: serverTimestamp(),
                });
              } catch (err) {
                handleFirestoreError(err, OperationType.CREATE, collabPath);
              }
            }
          }
        } else {
          // Joining an existing / shared team room
          let collabSnap;
          try {
            collabSnap = await getDoc(collabRef);
          } catch (err) {
            handleFirestoreError(err, OperationType.GET, collabPath);
          }

          if (!collabSnap.exists()) {
            try {
              await setDoc(collabRef, {
                uid: user.uid,
                role: 'member',
                joinedAt: serverTimestamp(),
              });
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
                if (!cancelled) {
                  setRoomError('ไม่พบห้องทีมนี้ หรือรหัสห้องทีมไม่ถูกต้อง');
                  setSyncStatus('error');
                  setIsLoading(false);
                }
                return;
              }
              handleFirestoreError(err, OperationType.CREATE, collabPath);
            }
          }
        }

        if (cancelled) return;

        // Subscribe to Team document
        unsubTeam = onSnapshot(
          teamRef,
          (snap) => {
            if (cancelled || !snap.exists()) return;
            const data = snap.data() as {
              roomId: string;
              teamName: string;
              members: TeamMember[];
              updatedAt?: unknown;
            };
            const members = sanitizeMembersForFirestore(data.members ?? createDefaultMembers(3));
            setState((prev) => ({
              ...prev,
              roomId: data.roomId || safeRoomId,
              teamName: data.teamName || prev.teamName,
              members,
              updatedAt: timestampToIso(data.updatedAt) ?? prev.updatedAt,
            }));
          },
          (error) => {
            handleFirestoreError(error, OperationType.GET, teamPath);
          }
        );

        // Subscribe to active Week document
        const weekRef = doc(db, 'teams', safeRoomId, 'weeks', safeWeek);
        unsubWeek = onSnapshot(
          weekRef,
          (snap) => {
            if (cancelled) return;
            if (!snap.exists()) {
              setState((prev) => ({
                ...prev,
                roomId: safeRoomId,
                weekStart: safeWeek,
                availability: createEmptyAvailability(prev.members),
                approvals: createDefaultApprovals(),
              }));
            } else {
              const data = snap.data() as {
                weekStart: string;
                availability: AvailabilityMap;
                approvals: Record<DayKey, DayApproval>;
                updatedAt?: unknown;
              };
              setState((prev) => {
                const normalizedAvail = createEmptyAvailability(prev.members);
                for (const day of DAYS) {
                  for (const slot of TIME_SLOTS) {
                    const cell = data.availability?.[day.key]?.[slot.id] ?? {};
                    for (const m of prev.members) {
                      normalizedAvail[day.key][slot.id][m.id] = Boolean(cell[m.id]);
                    }
                  }
                }
                const normalizedApprovals = createDefaultApprovals();
                for (const day of DAYS) {
                  const appr = data.approvals?.[day.key];
                  if (appr) {
                    normalizedApprovals[day.key] = {
                      status: appr.status ?? 'pending',
                      approvedSlot: appr.approvedSlot ?? '',
                      approverName: appr.approverName ?? '',
                      note: appr.note ?? '',
                      updatedAt: timestampToIso(appr.updatedAt),
                    };
                  }
                }
                return {
                  ...prev,
                  weekStart: data.weekStart || safeWeek,
                  availability: normalizedAvail,
                  approvals: normalizedApprovals,
                  updatedAt: timestampToIso(data.updatedAt) ?? prev.updatedAt,
                };
              });
            }
            setSyncStatus('connected');
            setIsLoading(false);
          },
          (error) => {
            handleFirestoreError(error, OperationType.GET, weekPath);
          }
        );
      } catch (err) {
        if (!cancelled) {
          setSyncStatus('error');
          setIsLoading(false);
          throw err;
        }
      }
    }

    void ensureAccessAndSubscribe();

    return () => {
      cancelled = true;
      unsubTeam?.();
      unsubWeek?.();
    };
  }, [authReady, user, safeRoomId, safeWeek]);

  const persistWeekFields = useCallback(
    async (
      nextAvailability: AvailabilityMap,
      nextApprovals: Record<DayKey, DayApproval>,
      changed: 'availability' | 'approvals' | 'both'
    ) => {
      if (!user) return;
      const weekRef = doc(db, 'teams', safeRoomId, 'weeks', safeWeek);
      const weekPath = `teams/${safeRoomId}/weeks/${safeWeek}`;

      try {
        const existingSnap = await getDoc(weekRef);
        if (!existingSnap.exists()) {
          await setDoc(weekRef, {
            weekStart: safeWeek,
            availability: nextAvailability,
            approvals: nextApprovals,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
        } else if (changed === 'availability') {
          await updateDoc(weekRef, {
            availability: nextAvailability,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
        } else if (changed === 'approvals') {
          await updateDoc(weekRef, {
            approvals: nextApprovals,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
        } else {
          await updateDoc(weekRef, {
            availability: nextAvailability,
            approvals: nextApprovals,
            updatedAt: serverTimestamp(),
            updatedBy: user.uid,
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, weekPath);
      }
    },
    [user, safeRoomId, safeWeek]
  );

  const toggleAvailability = useCallback(
    (day: DayKey, slot: TimeSlotId, memberId: MemberId, available: boolean) => {
      const prev = stateRef.current;
      const nextAvailability: AvailabilityMap = {
        ...prev.availability,
        [day]: {
          ...prev.availability[day],
          [slot]: {
            ...prev.availability[day][slot],
            [memberId]: available,
          },
        },
      };
      setState((curr) => ({
        ...curr,
        availability: nextAvailability,
        updatedAt: new Date().toISOString(),
      }));
      void persistWeekFields(nextAvailability, prev.approvals, 'availability');
    },
    [persistWeekFields]
  );

  const bulkSetAvailability = useCallback(
    (memberId: MemberId, updates: Array<{ day: DayKey; slot: TimeSlotId; available: boolean }>) => {
      const prev = stateRef.current;
      const nextAvailability: AvailabilityMap = { ...prev.availability };
      for (const item of updates) {
        nextAvailability[item.day] = {
          ...nextAvailability[item.day],
          [item.slot]: {
            ...nextAvailability[item.day][item.slot],
            [memberId]: item.available,
          },
        };
      }
      setState((curr) => ({
        ...curr,
        availability: nextAvailability,
        updatedAt: new Date().toISOString(),
      }));
      void persistWeekFields(nextAvailability, prev.approvals, 'availability');
    },
    [persistWeekFields]
  );

  const updateApproval = useCallback(
    (
      day: DayKey,
      status: ApprovalStatus,
      approvedSlot: TimeSlotId | '',
      approverName: string,
      note: string
    ) => {
      const prev = stateRef.current;
      const nextApproval: DayApproval = {
        status,
        approvedSlot,
        approverName: approverName.trim().slice(0, 60),
        note: note.trim().slice(0, 200),
        updatedAt: new Date().toISOString(),
      };
      const nextApprovals: Record<DayKey, DayApproval> = {
        ...prev.approvals,
        [day]: nextApproval,
      };
      setState((curr) => ({
        ...curr,
        approvals: nextApprovals,
        updatedAt: nextApproval.updatedAt!,
      }));
      void persistWeekFields(prev.availability, nextApprovals, 'approvals');
    },
    [persistWeekFields]
  );

  const updateMembers = useCallback(
    async (members: TeamMember[]) => {
      if (!user) return;
      const sanitized = sanitizeMembersForFirestore(members);
      const teamRef = doc(db, 'teams', safeRoomId);
      const teamPath = `teams/${safeRoomId}`;

      setState((curr) => {
        const nextAvailability = createEmptyAvailability(sanitized);
        for (const day of DAYS) {
          for (const slot of TIME_SLOTS) {
            for (const m of sanitized) {
              nextAvailability[day.key][slot.id][m.id] = Boolean(
                curr.availability[day.key]?.[slot.id]?.[m.id]
              );
            }
          }
        }
        return {
          ...curr,
          members: sanitized,
          availability: nextAvailability,
          updatedAt: new Date().toISOString(),
        };
      });

      try {
        await updateDoc(teamRef, {
          members: sanitized,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, teamPath);
      }
    },
    [user, safeRoomId]
  );

  const renameTeam = useCallback(
    async (teamName: string) => {
      if (!user) return;
      const cleanName = (teamName.trim() || stateRef.current.teamName).slice(0, 60);
      const teamRef = doc(db, 'teams', safeRoomId);
      const teamPath = `teams/${safeRoomId}`;

      setState((curr) => ({
        ...curr,
        teamName: cleanName,
        updatedAt: new Date().toISOString(),
      }));

      try {
        await updateDoc(teamRef, {
          teamName: cleanName,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, teamPath);
      }
    },
    [user, safeRoomId]
  );

  const clearWorkspace = useCallback(
    async (
      scope: ClearScope,
      options?: { memberId?: MemberId; resetMembersToDefault?: boolean }
    ) => {
      if (!user) return;
      const prev = stateRef.current;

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
        setState((curr) => ({
          ...curr,
          availability: nextAvailability,
          updatedAt: new Date().toISOString(),
        }));
        await persistWeekFields(nextAvailability, prev.approvals, 'availability');
        return;
      }

      if (scope === 'all-availability') {
        const nextAvailability = createEmptyAvailability(prev.members);
        setState((curr) => ({
          ...curr,
          availability: nextAvailability,
          updatedAt: new Date().toISOString(),
        }));
        await persistWeekFields(nextAvailability, prev.approvals, 'availability');
        return;
      }

      if (scope === 'approvals') {
        const nextApprovals = createDefaultApprovals();
        setState((curr) => ({
          ...curr,
          approvals: nextApprovals,
          updatedAt: new Date().toISOString(),
        }));
        await persistWeekFields(prev.availability, nextApprovals, 'approvals');
        return;
      }

      const nextMembers = options?.resetMembersToDefault
        ? createDefaultMembers(3)
        : prev.members;
      const nextAvailability = createEmptyAvailability(nextMembers);
      const nextApprovals = createDefaultApprovals();

      setState((curr) => ({
        ...curr,
        members: nextMembers,
        availability: nextAvailability,
        approvals: nextApprovals,
        updatedAt: new Date().toISOString(),
      }));

      if (options?.resetMembersToDefault) {
        const teamRef = doc(db, 'teams', safeRoomId);
        try {
          await updateDoc(teamRef, {
            members: nextMembers,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `teams/${safeRoomId}`);
        }
      }
      await persistWeekFields(nextAvailability, nextApprovals, 'both');
    },
    [user, safeRoomId, persistWeekFields]
  );

  const createNewTeam = useCallback(
    async (teamName: string, memberCount: number): Promise<{ roomId: string; teamName: string }> => {
      if (!user) {
        throw new Error('กรุณาเข้าสู่ระบบก่อนสร้างห้องทีมใหม่');
      }
      const cleanName = (teamName.trim() || 'ทีมใหม่').slice(0, 60);
      const newRoomId = generateTeamId(cleanName);
      const members = createDefaultMembers(memberCount);

      const batch = writeBatch(db);
      const teamRef = doc(db, 'teams', newRoomId);
      const collabRef = doc(db, 'teams', newRoomId, 'collaborators', user.uid);
      const weekRef = doc(db, 'teams', newRoomId, 'weeks', safeWeek);

      batch.set(teamRef, {
        roomId: newRoomId,
        teamName: cleanName,
        ownerId: user.uid,
        members,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(collabRef, {
        uid: user.uid,
        role: 'owner',
        joinedAt: serverTimestamp(),
      });
      batch.set(weekRef, {
        weekStart: safeWeek,
        availability: createEmptyAvailability(members),
        approvals: createDefaultApprovals(),
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      });

      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `teams/${newRoomId}`);
      }

      return { roomId: newRoomId, teamName: cleanName };
    },
    [user, safeWeek]
  );

  return {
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
  };
}
