import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Users, X } from 'lucide-react';
import {
  getMemberColor,
  MAX_MEMBERS,
  MEMBER_COLOR_PALETTE,
  MIN_MEMBERS,
} from '../shared/schedule.ts';
import type { MemberId, TeamMember } from '../shared/schedule.ts';

interface MemberDetailsModalProps {
  isOpen: boolean;
  teamName: string;
  members: TeamMember[];
  onClose: () => void;
  onSaveMembers: (members: TeamMember[]) => void;
}

export const MemberDetailsModal: React.FC<MemberDetailsModalProps> = ({
  isOpen,
  teamName,
  members,
  onClose,
  onSaveMembers,
}) => {
  const [draft, setDraft] = useState<TeamMember[]>(members);

  useEffect(() => {
    if (isOpen) {
      setDraft(members);
    }
  }, [isOpen, members]);

  if (!isOpen) return null;

  const handleAddMember = () => {
    if (draft.length >= MAX_MEMBERS) return;
    const existingIds = new Set(draft.map((m) => m.id));
    let nextNum = draft.length + 1;
    while (existingIds.has(`m${nextNum}`)) {
      nextNum += 1;
    }
    const label = `สมาชิกคนที่ ${draft.length + 1}`;
    setDraft((prev) => [
      ...prev,
      {
        id: `m${nextNum}`,
        name: label,
        role: 'ทีมงาน',
        shortLabel: label.slice(0, 14),
        code: '',
      },
    ]);
  };

  const handleRemoveMember = (id: MemberId) => {
    if (draft.length <= MIN_MEMBERS) return;
    setDraft((prev) => prev.filter((m) => m.id !== id));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: TeamMember[] = draft.map((m, idx) => {
      const name = m.name.trim() || `สมาชิกคนที่ ${idx + 1}`;
      const role = m.role.trim() || 'ทีมงาน';
      const code = m.code?.trim().slice(0, 30) || '';
      return {
        id: m.id,
        name,
        role,
        shortLabel: name.slice(0, 14),
        ...(m.color ? { color: m.color } : {}),
        ...(code ? { code } : {}),
      };
    });
    onSaveMembers(cleaned);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="member-details-title"
    >
      <form
        onSubmit={handleSubmit}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2
              id="member-details-title"
              className="flex items-center gap-2 font-display text-lg font-semibold text-slate-900"
            >
              <Users className="h-5 w-5 text-blue-600" />
              <span>รายละเอียดสมาชิกในทีม — {teamName}</span>
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              กรอกชื่อ รหัสประจำตัว ตำแหน่ง และเลือกสีประจำตัวของสมาชิกแต่ละคน ({draft.length}/
              {MAX_MEMBERS} คน)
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

        <div className="mt-4 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-600">
            สมาชิกทั้งหมด {draft.length} คน
          </span>
          <button
            type="button"
            onClick={handleAddMember}
            disabled={draft.length >= MAX_MEMBERS}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>เพิ่มสมาชิกใหม่</span>
          </button>
        </div>

        <div className="mt-3 space-y-3">
          {draft.map((member, index) => {
            const palette = getMemberColor(member, index);
            return (
              <div
                key={member.id}
                className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <span className={`h-3 w-3 shrink-0 rounded-full ${palette.dot}`} />
                    <span>คนที่ {index + 1}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveMember(member.id)}
                    disabled={draft.length <= MIN_MEMBERS}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                    title="ลบสมาชิกคนนี้"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>ลบ</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      ชื่อสมาชิก
                    </label>
                    <input
                      type="text"
                      value={member.name}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraft((prev) =>
                          prev.map((item) =>
                            item.id === member.id ? { ...item, name: val } : item
                          )
                        );
                      }}
                      maxLength={40}
                      placeholder={`สมาชิกคนที่ ${index + 1}`}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      รหัส (เช่น รหัสพนักงาน/นักศึกษา)
                    </label>
                    <input
                      type="text"
                      value={member.code ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraft((prev) =>
                          prev.map((item) =>
                            item.id === member.id ? { ...item, code: val } : item
                          )
                        );
                      }}
                      maxLength={30}
                      placeholder="เช่น 001"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                      ตำแหน่ง / หน้าที่
                    </label>
                    <input
                      type="text"
                      value={member.role}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraft((prev) =>
                          prev.map((item) =>
                            item.id === member.id ? { ...item, role: val } : item
                          )
                        );
                      }}
                      maxLength={40}
                      placeholder="ทีมงาน"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] text-slate-500">สีประจำตัว:</span>
                  {MEMBER_COLOR_PALETTE.map((c) => {
                    const selected = palette.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        title={c.label}
                        onClick={() =>
                          setDraft((prev) =>
                            prev.map((item) =>
                              item.id === member.id ? { ...item, color: c.id } : item
                            )
                          )
                        }
                        className={`h-4 w-4 rounded-full transition-transform hover:scale-110 ${c.dot} ${
                          selected
                            ? 'ring-2 ring-slate-900 ring-offset-1 scale-110'
                            : 'opacity-75 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-6 flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            className="min-h-[38px] rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            บันทึกรายละเอียดสมาชิก
          </button>
        </div>
      </form>
    </div>
  );
};
