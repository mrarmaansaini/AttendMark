import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ClassRoom, Notice } from '../../types/attendmark';

interface TeacherNoticesTabProps {
  activeClass: ClassRoom | undefined;
  notices: Notice[];
  onOpenCreateNotice: () => void;
  onDeleteNotice: (notice: Notice) => void;
}

export const TeacherNoticesTab: React.FC<TeacherNoticesTabProps> = ({
  activeClass,
  notices,
  onOpenCreateNotice,
  onDeleteNotice
}) => {
  const filtered = notices
    .filter((n) => !activeClass || !n.classId || n.classId === activeClass.id)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  return (
    <section className="space-y-5">
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Class Notices &amp; Homework Board</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Publish announcements, homework, or exam alerts visible in Student Mode.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenCreateNotice}
          className="px-4 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition flex items-center space-x-1.5 shadow-sm self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Publish Notice / Homework</span>
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-400">
          No notices or homework posted for this class yet. Click &ldquo;Publish Notice /
          Homework&rdquo; above.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((n) => {
            const badgeColor =
              n.category === 'HOMEWORK'
                ? 'bg-amber-50 text-amber-700 border-amber-200'
                : n.category === 'EXAM'
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : 'bg-indigo-50 text-indigo-700 border-indigo-200';
            return (
              <div
                key={n.id}
                className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex items-start justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center space-x-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${badgeColor}`}
                    >
                      {n.category || 'NOTICE'}
                    </span>
                    <span className="text-[11px] text-slate-400 font-medium">
                      {n.date || n.dateIso || ''}
                    </span>
                  </div>
                  <h4 className="font-bold text-slate-900 text-sm">{n.title}</h4>
                  <p className="text-xs text-slate-600 whitespace-pre-line leading-relaxed">
                    {n.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteNotice(n)}
                  className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition shrink-0"
                  title="Delete Notice"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
