import React, { useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import type { ClearScope, MemberId } from '../shared/schedule.ts';

export interface ClearConfirmRequest {
  scope: ClearScope;
  title: string;
  description: string;
  memberId?: MemberId;
  confirmLabel: string;
}

interface ClearDataModalProps {
  request: ClearConfirmRequest | null;
  onCancel: () => void;
  onConfirm: (scope: ClearScope, options?: { memberId?: MemberId; resetMembersToDefault?: boolean }) => void;
}

export const ClearDataModal: React.FC<ClearDataModalProps> = ({
  request,
  onCancel,
  onConfirm,
}) => {
  const [resetMembers, setResetMembers] = useState(false);

  if (!request) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clear-data-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="clear-data-title"
                className="font-display text-base font-semibold text-slate-900"
              >
                {request.title}
              </h2>
              <p className="mt-1 text-sm text-slate-600">{request.description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {request.scope === 'all' && (
          <label className="mt-4 flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={resetMembers}
              onChange={(e) => setResetMembers(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-600"
            />
            <span>
              รีเซ็ตจำนวนและรายชื่อสมาชิกกลับเป็นค่าเริ่มต้น (3 คน) ด้วย
            </span>
          </label>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm(request.scope, {
                memberId: request.memberId,
                resetMembersToDefault: request.scope === 'all' ? resetMembers : false,
              });
              setResetMembers(false);
            }}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-4 w-4" />
            <span>{request.confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
