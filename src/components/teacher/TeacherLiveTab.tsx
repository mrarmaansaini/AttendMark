import React, { useEffect, useState } from 'react';
import {
  CalendarCheck,
  Check,
  Clock,
  ExternalLink,
  Lock,
  Radio,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
  X
} from 'lucide-react';
import {
  AttendanceStatus,
  AttendMarkDb,
  ClassRoom,
  LiveMeetingDoc,
  MeetingParticipant,
  MeetingAttendanceSummaryRow,
  Student,
  ToastType
} from '../../types/attendmark';
import { getTodayIsoDate } from '../../utils/attendmarkHelpers';
import {
  computeMeetingAttendanceSummary,
  createLiveMeeting,
  endLiveMeeting,
  getMeetingServerConfig,
  MeetingServerConfig
} from '../../utils/liveMeetingSync';

interface TeacherLiveTabProps {
  db: AttendMarkDb;
  activeClass: ClassRoom;
  classStudents: Student[];
  pinAuthProof: string;
  onStartLiveMeeting: (meeting: LiveMeetingDoc, pinAuthProof: string) => void;
  onCommitAttendance: (classId: string, date: string, attendanceMap: Record<string, AttendanceStatus>) => void;
  showToast: (message: string, type?: ToastType) => void;
}

export const TeacherLiveTab: React.FC<TeacherLiveTabProps> = ({
  db,
  activeClass,
  classStudents,
  pinAuthProof,
  onStartLiveMeeting,
  onCommitAttendance,
  showToast
}) => {
  const [serverCfg, setServerCfg] = useState<MeetingServerConfig | null>(null);
  const [title, setTitle] = useState('');
  const [waitingRoom, setWaitingRoom] = useState(true);
  const [lectureMode, setLectureMode] = useState(false);
  const [isLaunching, setIsLaunching] = useState(false);

  // Post-class attendance review state
  const [endedMeetingSummary, setEndedMeetingSummary] = useState<{
    meeting: LiveMeetingDoc;
    participants: MeetingParticipant[];
    startedAt: number;
    endedAt: number;
  } | null>(null);
  const [attendanceRows, setAttendanceRows] = useState<MeetingAttendanceSummaryRow[]>([]);

  useEffect(() => {
    void getMeetingServerConfig().then(setServerCfg);
  }, []);

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClass) {
      showToast('Select a valid class first.', 'error');
      return;
    }
    setIsLaunching(true);
    try {
      const { meeting, pinAuthProof: proof } = await createLiveMeeting({
        db,
        cls: activeClass,
        title: title.trim() || `${activeClass.name} Live Class`,
        waitingRoomEnabled: waitingRoom,
        lectureMode
      });
      showToast('Live classroom studio launched!', 'success');
      onStartLiveMeeting(meeting, proof);
    } catch (err) {
      showToast((err as Error).message || 'Failed to launch live class.', 'error');
    } finally {
      setIsLaunching(false);
    }
  };

  const handleOpenAttendanceReview = (
    meeting: LiveMeetingDoc,
    participants: MeetingParticipant[],
    startedAt: number,
    endedAt: number
  ) => {
    const rows = computeMeetingAttendanceSummary({
      students: classStudents,
      participants,
      startedAt,
      endedAt,
      minPct: meeting.minAttendancePct || 75
    });
    setEndedMeetingSummary({ meeting, participants, startedAt, endedAt });
    setAttendanceRows(rows);
  };

  const handleConfirmAttendanceCommit = () => {
    if (!endedMeetingSummary) return;
    const map: Record<string, AttendanceStatus> = {};
    attendanceRows.forEach((row) => {
      map[row.student.id] = row.selectedStatus;
    });
    onCommitAttendance(endedMeetingSummary.meeting.classId, getTodayIsoDate(), map);
    showToast('75% Auto-Attendance committed successfully!', 'success');
    setEndedMeetingSummary(null);
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Hero Banner */}
      <div className="bg-gradient-to-r from-indigo-900 via-slate-900 to-indigo-950 rounded-3xl p-6 sm:p-8 text-white shadow-xl border border-indigo-800/40 relative overflow-hidden">
        <div className="absolute right-4 -bottom-10 opacity-10 pointer-events-none">
          <Video className="w-64 h-64" />
        </div>
        <div className="relative z-10 max-w-2xl space-y-3">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 text-xs font-bold">
            <Radio className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
            <span>Advanced Live Classroom &amp; 75% Auto-Attendance</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
            Host Interactive Live Lectures
          </h1>
          <p className="text-sm text-indigo-200/90 leading-relaxed">
            Broadcast HD video, share screen and collaborative Konva whiteboards, moderate chat, polls,
            and Q&amp;A, and auto-reconcile student attendance for 75% compliance in real time.
          </p>
          <div className="flex items-center space-x-3 pt-2 text-xs font-medium text-indigo-300">
            <span className="flex items-center space-x-1.5 px-3 py-1.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 font-bold">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>AttendMark UltraCast™ Infinity (Unlimited Participants · Zero API Keys)</span>
            </span>
          </div>
        </div>
      </div>

      {/* Launch Form Card */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm p-6 sm:p-8 space-y-6">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Start New Live Class</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Class: <span className="font-semibold text-slate-800">{activeClass?.name || 'Selected Class'}</span> ({classStudents.length} enrolled students)
          </p>
        </div>

        <form onSubmit={handleLaunch} className="space-y-5">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Meeting Title &amp; Topic
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={`e.g. ${activeClass?.name || 'Class'} - Lecture on Calculus & Q&A`}
              className="w-full px-4 py-2.5 border border-slate-200 rounded-2xl text-sm font-medium focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="flex items-center space-x-3 p-4 rounded-2xl border border-slate-200 bg-slate-50/50 cursor-pointer hover:bg-slate-50 transition">
              <input
                type="checkbox"
                checked={waitingRoom}
                onChange={(e) => setWaitingRoom(e.target.checked)}
                className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
              />
              <div>
                <p className="text-xs font-bold text-slate-800">Waiting Room Lobby</p>
                <p className="text-[11px] text-slate-500">Students wait for teacher admittance before entering</p>
              </div>
            </label>

            <label className="flex items-center space-x-3 p-4 rounded-2xl border border-slate-200 bg-slate-50/50 cursor-pointer hover:bg-slate-50 transition">
              <input
                type="checkbox"
                checked={lectureMode}
                onChange={(e) => setLectureMode(e.target.checked)}
                className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
              />
              <div>
                <p className="text-xs font-bold text-slate-800">Lecture Mode (Muted By Default)</p>
                <p className="text-[11px] text-slate-500">Students join muted and can raise hand to speak</p>
              </div>
            </label>
          </div>

          <div className="pt-2 flex items-center justify-between">
            <span className="text-xs text-slate-500 font-medium">
              Auto-Attendance: <span className="font-mono font-bold text-emerald-600">75% duration threshold</span>
            </span>
            <button
              type="submit"
              disabled={isLaunching || !activeClass}
              className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold rounded-2xl shadow-lg shadow-indigo-600/20 transition disabled:opacity-50 flex items-center space-x-2"
            >
              <Video className="w-4 h-4" />
              <span>{isLaunching ? 'Launching...' : 'Go Live Now'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Post-Class Attendance Review Modal */}
      {endedMeetingSummary && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Post-Class 75% Attendance Reconciliation</h3>
                <p className="text-xs text-slate-300">
                  {endedMeetingSummary.meeting.title} · Duration: {Math.round((endedMeetingSummary.endedAt - endedMeetingSummary.startedAt) / 60000)} mins
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEndedMeetingSummary(null)}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-100 text-xs text-indigo-900 space-y-1">
                <p className="font-bold">Automatic 75% Threshold Calculation</p>
                <p>Students attending &gt;= 75% of class time are suggested as PRESENT. You can override any status before committing to the daily register.</p>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                {attendanceRows.map((row, idx) => (
                  <div key={row.student.id} className="p-3.5 flex items-center justify-between gap-3 bg-white hover:bg-slate-50">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {row.student.rollNo} · {row.student.name}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">
                        Active: {Math.round(row.accumulatedSeconds / 60)} mins ({row.percentage}%) · Suggested: <span className="font-bold text-slate-700">{row.suggestedStatus}</span>
                      </p>
                    </div>

                    <select
                      value={row.selectedStatus}
                      onChange={(e) => {
                        const val = e.target.value as AttendanceStatus;
                        setAttendanceRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, selectedStatus: val } : r))
                        );
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border focus:outline-none ${
                        row.selectedStatus === 'PRESENT'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : row.selectedStatus === 'LATE'
                            ? 'bg-amber-50 border-amber-200 text-amber-700'
                            : 'bg-rose-50 border-rose-200 text-rose-700'
                      }`}
                    >
                      <option value="PRESENT">PRESENT</option>
                      <option value="LATE">LATE</option>
                      <option value="ABSENT">ABSENT</option>
                      <option value="EXCUSED">EXCUSED</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end space-x-3">
              <button
                type="button"
                onClick={() => setEndedMeetingSummary(null)}
                className="px-4 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold rounded-xl"
              >
                Skip / Dismiss
              </button>
              <button
                type="button"
                onClick={handleConfirmAttendanceCommit}
                className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-md"
              >
                Commit Attendance to Register
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
