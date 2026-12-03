import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  FolderPlus,
  Layers,
  Loader2,
  LogIn,
  Pencil,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { buildTeamRoomLink, buildTeamSnapshotLink } from '../lib/shareSnapshot.ts';
import { MAX_MEMBERS, MIN_MEMBERS, sanitizeRoomId } from '../shared/schedule.ts';
import type { ClearScope, WorkspaceState } from '../shared/schedule.ts';

export interface SavedTeamBookmark {
  roomId: string;
  teamName: string;
}

interface TeamWorkspaceModalProps {
  isOpen: boolean;
  currentState: WorkspaceState;
  savedTeams: SavedTeamBookmark[];
  onClose: () => void;
  onSwitchTeam: (roomId: string, teamName?: string) => void;
  onRenameCurrentTeam: (teamName: string) => void;
  onCreateTeam: (
    teamName: string,
    memberCount: number
  ) => Promise<{ roomId: string; teamName: string; initialState: WorkspaceState }>;
  onCreatedNewTeam: (roomId: string, teamName: string) => void;
  onDeleteSavedTeam: (roomId: string) => void;
  onRequestClear: (scope: ClearScope) => void;
}

function extractTeamId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.includes('http://') || trimmed.includes('https://') || trimmed.includes('?')) {
      const parsed = new URL(trimmed, window.location.origin);
      const param = parsed.searchParams.get('team') || parsed.searchParams.get('room');
      if (param) return sanitizeRoomId(param);
    }
  } catch {
    // fallback to raw room id
  }
  return sanitizeRoomId(trimmed);
}

export const TeamWorkspaceModal: React.FC<TeamWorkspaceModalProps> = ({
  isOpen,
  currentState,
  savedTeams,
  onClose,
  onSwitchTeam,
  onRenameCurrentTeam,
  onCreateTeam,
  onCreatedNewTeam,
  onDeleteSavedTeam,
  onRequestClear,
}) => {
  const [newTeamName, setNewTeamName] = useState('');
  const [newMemberCount, setNewMemberCount] = useState(3);
  const [creating, setCreating] = useState(false);
  const [createdShareLink, setCreatedShareLink] = useState<{
    roomId: string;
    teamName: string;
    url: string;
  } | null>(null);
  const [copiedCreated, setCopiedCreated] = useState(false);
  const [copiedCurrentType, setCopiedCurrentType] = useState<'room' | 'snapshot' | null>(null);

  const [renameValue, setRenameValue] = useState(currentState.teamName);
  const [joinInput, setJoinInput] = useState('');
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    setRenameValue(currentState.teamName);
  }, [currentState.teamName]);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteRoomId(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const currentRoomUrl = buildTeamRoomLink(currentState.roomId, currentState.weekStart);
  const currentSnapshotUrl = buildTeamSnapshotLink(currentState);

  const handleCopyCurrent = async (mode: 'room' | 'snapshot') => {
    setErrorText(null);
    const targetUrl = mode === 'room' ? currentRoomUrl : currentSnapshotUrl;
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopiedCurrentType(mode);
      window.setTimeout(() => setCopiedCurrentType(null), 1800);
    } catch {
      setErrorText('ไม่สามารถคัดลอกลิงก์อัตโนมัติได้ กรุณาคัดลอกจากช่องข้อความ');
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    const name = newTeamName.trim() || 'ทีมใหม่';
    setCreating(true);
    try {
      const data = await onCreateTeam(name, newMemberCount);
      const url = buildTeamRoomLink(data.roomId, data.initialState.weekStart);
      setCreatedShareLink({
        roomId: data.roomId,
        teamName: data.teamName,
        url,
      });
      setNewTeamName('');
      onCreatedNewTeam(data.roomId, data.teamName);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการสร้างห้องทีม');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyCreated = async () => {
    if (!createdShareLink) return;
    try {
      await navigator.clipboard.writeText(createdShareLink.url);
      setCopiedCreated(true);
      window.setTimeout(() => setCopiedCreated(false), 1800);
    } catch {
      setErrorText('ไม่สามารถคัดลอกลิงก์อัตโนมัติได้ กรุณาคัดลอกลิงก์ในช่องด้านบน');
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText(null);
    const trimmed = joinInput.trim();
    if (trimmed.includes('#s=')) {
      try {
        const parsed = new URL(trimmed, window.location.origin);
        window.location.href = parsed.toString();
        return;
      } catch {
        // fallback to room ID extraction
      }
    }
    const id = extractTeamId(trimmed);
    if (!id) {
      setErrorText('กรุณากรอกรหัสทีมหรือวางลิงก์ทีมให้ถูกต้อง');
      return;
    }
    setJoinInput('');
    onSwitchTeam(id);
    onClose();
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = renameValue.trim();
    if (!cleaned) return;
    onRenameCurrentTeam(cleaned);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="team-workspace-title"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2
              id="team-workspace-title"
              className="font-display text-lg font-semibold text-slate-900"
            >
              จัดการห้องทีมและแชร์ลิงก์
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              ข้อมูลทุกทีมถูกซิงค์แบบเรียลไทม์และบันทึกไว้อัตโนมัติโดยไม่ต้องล็อกอิน ส่งลิงก์ห้องให้สมาชิกทุกคนแก้ไขร่วมกันได้ทันที
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorText && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {errorText}
          </div>
        )}

        <div className="mt-5 space-y-5">
          {/* Instant Share Links for Current Team */}
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Share2 className="h-4 w-4 text-blue-600" />
              <span>คัดลอกลิงก์ของทีมปัจจุบัน ({currentState.teamName})</span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              ส่งลิงก์ห้องเรียลไทม์ให้สมาชิกหรือผู้อนุมัติเปิดใช้งานพร้อมกันจากทุกเครื่องได้ทันที
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCurrent('room')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                {copiedCurrentType === 'room' ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Share2 className="h-3.5 w-3.5" />
                )}
                <span>
                  {copiedCurrentType === 'room'
                    ? 'คัดลอกลิงก์เรียลไทม์แล้ว'
                    : 'คัดลอกลิงก์ทีมนี้'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyCurrent('snapshot')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                {copiedCurrentType === 'snapshot' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-slate-500" />
                )}
                <span>
                  {copiedCurrentType === 'snapshot'
                    ? 'คัดลอกลิงก์สำรองแล้ว'
                    : 'คัดลอกลิงก์สำรองข้อมูล'}
                </span>
              </button>
            </div>
          </div>

          {/* Current Team Rename */}
          <form onSubmit={handleRenameSubmit} className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-slate-700">
              ทีมที่กำลังใช้งานอยู่ — รหัสห้อง:{' '}
              <span className="font-mono-tabular text-slate-900">{currentState.roomId}</span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <input
                type="text"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                maxLength={60}
                placeholder="ตั้งชื่อทีมปัจจุบัน..."
                className="min-w-[200px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>เปลี่ยนชื่อทีมนี้</span>
              </button>
            </div>
          </form>

          {/* Create New Isolated Team Link */}
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FolderPlus className="h-4 w-4 text-blue-600" />
              <span>สร้างห้องใหม่ให้ทีมอื่นใช้งาน (แยกข้อมูลอิสระ)</span>
            </div>
            <form onSubmit={handleCreateTeam} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-6">
                <label className="mb-1 block text-xs font-medium text-slate-600">ชื่อทีมใหม่</label>
                <input
                  type="text"
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                  maxLength={60}
                  placeholder="เช่น ทีมออกแบบ, ทีมพัฒนาเว็บ"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  จำนวนสมาชิกเริ่มต้น
                </label>
                <select
                  value={newMemberCount}
                  onChange={(e) => setNewMemberCount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  {Array.from({ length: MAX_MEMBERS - MIN_MEMBERS + 1 }, (_, i) => i + MIN_MEMBERS).map(
                    (num) => (
                      <option key={num} value={num}>
                        {num} คน
                      </option>
                    )
                  )}
                </select>
              </div>
              <div className="flex items-end sm:col-span-3">
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
                >
                  {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>สร้างห้องทีมใหม่</span>
                </button>
              </div>
            </form>

            {createdShareLink && (
              <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5">
                <div className="text-xs font-semibold text-emerald-800">
                  สร้างห้อง “{createdShareLink.teamName}” เรียบร้อยแล้ว — คัดลอกลิงก์ส่งต่อได้ทันที
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={createdShareLink.url}
                    className="min-w-[200px] flex-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 font-mono-tabular text-xs text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={handleCopyCreated}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                  >
                    {copiedCreated ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedCreated ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSwitchTeam(createdShareLink.roomId, createdShareLink.teamName);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
                  >
                    <span>เข้าสู่ทีมนี้เลย</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Saved / Owned Teams + Join Existing */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-slate-600" />
                  <span>สลับไปยังทีมที่บันทึกไว้ในเครื่องนี้</span>
                </div>
                <span className="font-mono-tabular text-[11px] font-medium text-slate-500">
                  {savedTeams.length} ทีม
                </span>
              </div>
              <div className="mt-2.5 max-h-48 space-y-1.5 overflow-y-auto">
                {savedTeams.map((team) => {
                  const isCurrent = team.roomId === currentState.roomId;
                  const isConfirming = confirmDeleteRoomId === team.roomId;
                  const canDelete = savedTeams.length > 1;

                  if (isConfirming) {
                    return (
                      <div
                        key={team.roomId}
                        className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs"
                      >
                        <span className="min-w-0 truncate font-medium text-red-900">
                          ลบ “{team.teamName}”?
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteSavedTeam(team.roomId);
                              setConfirmDeleteRoomId(null);
                            }}
                            className="rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 whitespace-nowrap"
                          >
                            ยืนยันลบ
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRoomId(null)}
                            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            ยกเลิก
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={team.roomId} className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onSwitchTeam(team.roomId, team.teamName);
                          onClose();
                        }}
                        className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                          isCurrent
                            ? 'border-blue-600 bg-blue-50/70 font-semibold text-blue-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="truncate">{team.teamName}</span>
                        <span className="font-mono-tabular shrink-0 text-[11px] text-slate-500">
                          {isCurrent ? 'กำลังใช้งาน' : team.roomId}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={!canDelete}
                        onClick={() => setConfirmDeleteRoomId(team.roomId)}
                        title={
                          canDelete
                            ? `ลบ "${team.teamName}" ออกจากรายการที่บันทึกไว้`
                            : 'ต้องมีทีมที่บันทึกไว้อย่างน้อย 1 ทีม'
                        }
                        aria-label={`ลบทีม ${team.teamName}`}
                        className="shrink-0 rounded-lg border border-slate-200 bg-white p-2 text-slate-400 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <form
              onSubmit={handleJoinSubmit}
              className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4"
            >
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                  <LogIn className="h-4 w-4 text-slate-600" />
                  <span>เปิดห้องทีมจากรหัสหรือลิงก์</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  วางลิงก์ทีมหรือรหัสห้องที่ได้รับมา เพื่อเข้าไปกรอกเวลาว่างของทีมนั้นแบบเรียลไทม์
                </p>
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="เช่น team-abc123 หรือ URL ลิงก์ทีม..."
                  className="mt-3 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="mt-3 min-h-[36px] w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
              >
                สลับไปยังห้องนี้
              </button>
            </form>
          </div>

          {/* Hidden / Tucked-Away Clear-All Section to prevent accidental clicks */}
          <details className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5">
            <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-900">
              <span>ตัวเลือกขั้นสูง: ล้างข้อมูลทั้งหมดของสัปดาห์นี้</span>
              <ChevronDown className="h-4 w-4 text-slate-400" />
            </summary>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
              <p className="text-xs text-slate-600">
                ใช้เมื่อต้องการรีเซ็ตตารางเวลาว่างและสถานะอนุมัติทั้งหมดของทีมนี้ในสัปดาห์ที่เลือกกลับเป็นค่าเริ่มต้น
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestClear('all');
                }}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>ล้างข้อมูลทั้งหมด</span>
              </button>
            </div>
          </details>
        </div>
      </div>
    </div>
  );
};
