import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let displayMessage = error.message || 'เกิดข้อผิดพลาดที่ไม่คาดคิด';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; path?: string };
      if (parsed?.error) {
        if (parsed.error.includes('Quota exceeded')) {
          displayMessage = 'เกินโควตาการใช้งาน Firestore ประจำวัน กรุณาลองใหม่ในวันถัดไป';
        } else if (parsed.error.includes('permission') || parsed.error.includes('PERMISSION_DENIED')) {
          displayMessage =
            'ไม่มีสิทธิ์เข้าถึงข้อมูลห้องทีมนี้ กรุณาตรวจสอบลิงก์ทีมหรือเข้าสู่ระบบใหม่อีกครั้ง';
        } else {
          displayMessage = parsed.error;
        }
      }
    } catch {
      // plain text error message
    }
    return { hasError: true, message: displayMessage };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-700">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h1 className="mt-4 font-display text-lg font-semibold text-slate-900">
              เกิดข้อผิดพลาดในการเชื่อมต่อข้อมูล
            </h1>
            <p className="mt-2 text-sm text-slate-600">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <RotateCcw className="h-4 w-4" />
              <span>โหลดหน้าใหม่</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
