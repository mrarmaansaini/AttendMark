import React from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  FileCheck,
  PlusCircle,
  Sparkles,
  UserCheck,
  Users,
  UserX
} from 'lucide-react';
import {
  AttendanceStatus,
  ClassRoom,
  Exam,
  MarkEntry,
  Student,
  TeacherProfile,
  TeacherTab
} from '../../types/attendmark';
import { getTodayIsoDate } from '../../utils/attendmarkHelpers';

interface TeacherDashboardTabProps {
  profile: TeacherProfile;
  activeClass: ClassRoom | undefined;
  students: Student[];
  exams: Exam[];
  marks: MarkEntry[];
  attendance: Record<string, Record<string, AttendanceStatus>>;
  onSwitchTab: (tab: TeacherTab) => void;
  onMarkAllPresent: () => void;
  onOpenExam: (examId: string) => void;
}

export const TeacherDashboardTab: React.FC<TeacherDashboardTabProps> = ({
  profile,
  activeClass,
  students,
  exams,
  marks,
  attendance,
  onSwitchTab,
  onMarkAllPresent,
  onOpenExam
}) => {
  const today = getTodayIsoDate();
  const todayFormatted = new Date().toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });

  const attKey = activeClass ? `${today}_${activeClass.id}` : '';
  const dayLog = attKey ? attendance[attKey] || {} : {};
  let presentCount = 0;
  let absentCount = 0;

  students.forEach((s) => {
    const st = dayLog[s.id] || 'ABSENT';
    if (st === 'PRESENT') presentCount++;
    else if (st === 'ABSENT') absentCount++;
  });

  const presentPct =
    students.length > 0 ? Math.round((presentCount / students.length) * 100) : 0;

  return (
    <section className="space-y-6">
      {/* Welcome Banner */}
      <div className="bg-gradient-to-r from-indigo-700 via-indigo-600 to-violet-700 rounded-3xl p-6 sm:p-8 text-white shadow-lg shadow-indigo-100 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div>
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-sm text-xs font-medium mb-3">
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            <span>{todayFormatted}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
            Welcome back, <span>{profile.fullName || 'Teacher'}</span>
          </h1>
          <p className="mt-1 text-indigo-100 text-sm max-w-xl">
            Ready to record attendance, manage assessments, and communicate updates to parents.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5 sm:self-center">
          <button
            type="button"
            onClick={() => onSwitchTab('attendance')}
            className="bg-white text-indigo-700 hover:bg-indigo-50 px-4 py-2.5 rounded-xl font-semibold text-sm shadow transition flex items-center space-x-2"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Mark Attendance</span>
          </button>
          <button
            type="button"
            onClick={() => onSwitchTab('marks')}
            className="bg-indigo-800/60 hover:bg-indigo-800 text-white px-4 py-2.5 rounded-xl font-semibold text-sm border border-white/20 transition flex items-center space-x-2"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Add Marks</span>
          </button>
        </div>
      </div>

      {/* Metric Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center space-x-4">
          <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Students in Class</p>
            <h3 className="text-2xl font-bold text-slate-900 mt-0.5 tabular-nums">
              {students.length}
            </h3>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center space-x-4">
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <UserCheck className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Today&apos;s Present</p>
            <h3 className="text-2xl font-bold text-emerald-600 mt-0.5 tabular-nums">
              {presentPct}%
            </h3>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center space-x-4">
          <div className="w-12 h-12 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <UserX className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Today&apos;s Absentees</p>
            <h3 className="text-2xl font-bold text-rose-600 mt-0.5 tabular-nums">
              {absentCount}
            </h3>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center space-x-4">
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <FileCheck className="w-6 h-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Exams Recorded</p>
            <h3 className="text-2xl font-bold text-amber-600 mt-0.5 tabular-nums">
              {exams.length}
            </h3>
          </div>
        </div>
      </div>

      {/* Quick Action Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Attendance Overview Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-800 flex items-center space-x-2">
              <Calendar className="w-4 h-4 text-indigo-600" />
              <span>Today&apos;s Attendance Status</span>
            </h3>
            <button
              type="button"
              onClick={() => onSwitchTab('attendance')}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
            >
              Open Register &rarr;
            </button>
          </div>

          {students.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">
              No students added in this class yet.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs py-2 px-3 bg-slate-50 rounded-xl">
                <span className="text-slate-600 font-medium">Session marked:</span>
                <span
                  className={`font-bold ${
                    Object.keys(dayLog).length > 0 ? 'text-emerald-700' : 'text-amber-600'
                  }`}
                >
                  {Object.keys(dayLog).length > 0
                    ? `${presentCount} of ${students.length} Present`
                    : 'Not recorded yet'}
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onSwitchTab('attendance')}
                  className="flex-1 py-2 text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-xl transition"
                >
                  Record Today&apos;s Register
                </button>
                <button
                  type="button"
                  onClick={onMarkAllPresent}
                  className="px-3 py-2 text-xs font-bold text-white bg-[#16A34A] hover:brightness-105 rounded-xl transition"
                >
                  Mark All Present
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Exams & Marks Overview Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-800 flex items-center space-x-2">
              <Award className="w-4 h-4 text-amber-600" />
              <span>Recent Assessments</span>
            </h3>
            <button
              type="button"
              onClick={() => onSwitchTab('marks')}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
            >
              Manage Marks &rarr;
            </button>
          </div>

          {exams.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">
              No exams registered for this class.
            </p>
          ) : (
            <div className="space-y-2">
              {exams.slice(0, 3).map((ex) => {
                const scoredCount = marks.filter((m) => m.examId === ex.id).length;
                return (
                  <div
                    key={ex.id}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-800">{ex.name}</p>
                      <p className="text-[11px] text-slate-500">
                        Max: {ex.maxMarks} marks &bull; {scoredCount}/{students.length} recorded
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenExam(ex.id)}
                      className="text-xs text-indigo-600 font-semibold hover:underline"
                    >
                      View &rarr;
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
