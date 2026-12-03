import React from 'react';
import { CalendarCheck2, CheckCircle2, Clock, XCircle } from 'lucide-react';
import {
  APPROVAL_STATUS_META,
  formatApprovedSlotsThai,
  serializeApprovedSlots,
} from '../shared/schedule.ts';
import type {
  ApprovalStatus,
  DayKey,
  DayMatchSummary,
} from '../shared/schedule.ts';

interface BestMatchSummaryProps {
  summaries: DayMatchSummary[];
  totalMembers: number;
  defaultApproverName: string;
  isApprover: boolean;
  onSwitchToApprover: () => void;
  onUpdateApproval: (
    day: DayKey,
    status: ApprovalStatus,
    approvedSlot: string,
    approverName: string,
    note: string
  ) => void;
}

export const BestMatchSummary: React.FC<BestMatchSummaryProps> = ({
  summaries,
  totalMembers,
  defaultApproverName,
  isApprover,
  onSwitchToApprover,
  onUpdateApproval,
}) => {
  const ranked = [...summaries].sort((a, b) => {
    if (a.rank === 0 && b.rank === 0) return 0;
    if (a.rank === 0) return 1;
    if (b.rank === 0) return -1;
    return a.rank - b.rank;
  });

  const bestDay = ranked.find((item) => item.rank === 1);

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              วิเคราะห์วันที่สมาชิกว่างตรงกันมากที่สุด
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              จัดอันดับวันจันทร์ถึงวันอาทิตย์ตามจำนวนชั่วโมงที่สมาชิกทั้งหมด ({totalMembers} คน) ว่างพร้อมกัน
            </p>
            {!isApprover && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <span>
                  โหมดดูข้อมูลอย่างเดียว — เฉพาะบทบาท <strong>ผู้อนุมัติ</strong> จึงจะกดอนุมัติหรือลงความเห็นได้
                </span>
                <button
                  type="button"
                  onClick={onSwitchToApprover}
                  className="font-semibold text-emerald-800 underline hover:text-emerald-900 whitespace-nowrap shrink-0"
                >
                  สลับเป็นบทบาทผู้อนุมัติ
                </button>
              </div>
            )}
          </div>
          {bestDay && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-right">
              <div className="text-xs font-medium text-emerald-700">วันแนะนำอันดับ 1</div>
              <div className="font-display text-base font-semibold text-emerald-900">
                {bestDay.label} ({bestDay.dateDisplay})
              </div>
              <div className="font-mono-tabular text-xs text-emerald-800">
                ตรงกันครบ {totalMembers}/{totalMembers} จำนวน {bestDay.fullMatchSlots.length} ช่วงเวลา
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-2.5 pr-4">อันดับ</th>
                <th className="py-2.5 pr-4">วัน / วันที่</th>
                <th className="py-2.5 pr-4 text-right">
                  ว่างครบ {totalMembers}/{totalMembers}
                </th>
                <th className="py-2.5 pr-4 text-right">ว่างส่วนใหญ่</th>
                <th className="py-2.5 pr-4">ช่วงเวลาที่ตรงกัน</th>
                <th className="py-2.5 pr-4">สถานะอนุมัติปัจจุบัน</th>
                <th className="py-2.5 text-right">จัดการ (ผู้อนุมัติ)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 text-sm">
              {ranked.map((item) => {
                const isReady = item.approval.status === 'ready';
                const isUnavailable = item.approval.status === 'unavailable';

                return (
                  <tr key={item.day} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4 font-mono-tabular text-sm font-semibold text-slate-700">
                      {item.rank > 0 ? `#${item.rank}` : '—'}
                    </td>
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-900">{item.label}</div>
                      <div className="font-mono-tabular text-xs text-slate-500">
                        {item.dateDisplay}
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-right font-mono-tabular font-semibold text-emerald-700">
                      {item.fullMatchSlots.length} ชม.
                    </td>
                    <td className="py-3 pr-4 text-right font-mono-tabular text-amber-700">
                      {item.nearMatchSlots.length} ชม.
                    </td>
                    <td className="py-3 pr-4">
                      {item.fullMatchSlots.length > 0 ? (
                        <div className="font-mono-tabular text-xs text-slate-800">
                          {item.fullMatchSlots.join(' · ')}
                        </div>
                      ) : item.nearMatchSlots.length > 0 ? (
                        <div className="font-mono-tabular text-xs text-slate-500">
                          ว่างส่วนใหญ่: {item.nearMatchSlots.join(' · ')}
                        </div>
                      ) : item.bestSlot ? (
                        <div className="font-mono-tabular text-xs text-slate-500">
                          สูงสุด {item.bestSlot} ({item.bestSlotCount}/{totalMembers})
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">ยังไม่มีช่วงเวลาว่างตรงกัน</span>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          isReady
                            ? 'text-emerald-700'
                            : isUnavailable
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {isReady ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : isUnavailable ? (
                          <XCircle className="h-3.5 w-3.5" />
                        ) : (
                          <Clock className="h-3.5 w-3.5" />
                        )}
                        <span>{APPROVAL_STATUS_META[item.approval.status].shortLabel}</span>
                      </span>
                      {item.approval.approvedSlot && (
                        <div className="mt-0.5 font-mono-tabular text-[11px] text-slate-500">
                          {formatApprovedSlotsThai(item.approval.approvedSlot)}
                        </div>
                      )}
                      {item.approval.note && (
                        <div className="mt-0.5 max-w-[200px] truncate text-[11px] text-slate-500">
                          “{item.approval.note}”
                        </div>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      {isApprover ? (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateApproval(
                              item.day,
                              isReady ? 'pending' : 'ready',
                              isReady
                                ? ''
                                : item.approval.approvedSlot ||
                                    serializeApprovedSlots(item.fullMatchSlots) ||
                                    item.bestSlot ||
                                    '',
                              isReady
                                ? ''
                                : item.approval.approverName || defaultApproverName || 'ผู้อนุมัติ',
                              item.approval.note
                            )
                          }
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            isReady
                              ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              : 'bg-emerald-700 text-white hover:bg-emerald-800'
                          }`}
                        >
                          <CalendarCheck2 className="h-3.5 w-3.5" />
                          <span>{isReady ? 'ยกเลิกพร้อมนัดหมาย' : 'อนุมัติพร้อมนัดหมาย'}</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400 whitespace-nowrap">
                          เฉพาะผู้อนุมัติ
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
