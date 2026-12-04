import React from 'react';
import { ToastItem } from '../types/attendmark';

interface ToastContainerProps {
  toasts: ToastItem[];
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts }) => {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed top-4 right-4 z-[70] flex flex-col gap-2 pointer-events-none no-print">
      {toasts.map((toast) => {
        const bg =
          toast.type === 'success'
            ? 'bg-emerald-600'
            : toast.type === 'error'
              ? 'bg-rose-600'
              : toast.type === 'warning'
                ? 'bg-amber-600'
                : 'bg-indigo-600';
        return (
          <div
            key={toast.id}
            className={`${bg} text-white px-4 py-2.5 rounded-xl shadow-lg text-xs font-semibold flex items-center space-x-2 transform transition-all duration-300 pointer-events-auto`}
          >
            <span>{toast.message}</span>
          </div>
        );
      })}
    </div>
  );
};
