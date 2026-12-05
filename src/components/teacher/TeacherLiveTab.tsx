import React, { useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Mic,
  Radio,
  Shield,
  Users,
  Video
} from 'lucide-react';
import {
  AttendanceStatus,
  AttendMarkDb,
  ClassRoom,
  LiveMeetingDoc,
  MeetingAttendanceSummaryRow,
  Student,
  ToastType
} from '../../types/attendmark';
import { getTodayIsoDate } from '../../utils/attendmarkHelpers';
import { buildMeetingAttendanceSummary, startLiveMeeting } from '../../utils/liveMeetingSync';

interface TeacherLiveTabProps {
  db: AttendMarkDb;
  activeClass: ClassRoom;
  classStudents: Student[];
  pinAuthProof: string;
  onStartLiveMeeting: (meeting: LiveMeetingDoc, proof: string) => void;
  onCommitAttendance: (
    classId: string,
    date: string,
    attendanceMap: Record<string, AttendanceStatus>
  ) => void;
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
  const [title, setTitle] = useState(`${activeClass.name} Live Lecture`);
  const [minAttendancePct, setMinAttendancePct] = useState(75);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(true);
  const [lectureMode, setLectureMode] = useState(false);
  const [allowWhiteboardDraw, setAllowWhiteboardDraw] = useState(false);
  const [starting, setStarting] = useState(false);
  const [mediaPermStatus, setMediaPermStatus] = useState<'idle' | 'granted' | 'denied'>('idle');

  const [lastMeeting, setLastMeeting] = useState<LiveMeetingDoc | null>(null);
  const [summaryRows, setSummaryRows] = useState<MeetingAttendanceSummaryRow[]>([]);

  const handleRequestDevicePermissions = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Camera/Microphone access is not available in this browser.', 'warning');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      stream.getTracks().forEach((t) => t.stop());
      setMediaPermStatus('granted');
      showToast('Camera and Microphone permissions enabled!', 'success');
    } catch {
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        audioOnly.getTracks().forEach((t) => t.stop());
        setMediaPermStatus('granted');
        showToast('Microphone permission enabled (no camera detected).', 'info');
      } catch {
        setMediaPermStatus('denied');
        showToast(
          'Camera/Microphone permission was blocked. Allow access in your browser site settings.',
          'warning'
        );
      }
    }
  };

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!db.profile.workspaceCode) {
      showToast('Please sync your workspace to cloud in Settings first.', 'error');
      return;
    }
    setStarting(true);
    try {
      const { meeting, pinAuthProof: resolvedProof } = await startLiveMeeting({
        db,
        cls: activeClass,
        title,
        minAttendancePct,
        waitingRoomEnabled,
        lectureMode,
        allowWhiteboardDraw,
        rawPinOrProof: pinAuthProof
      });
      setLastMeeting(meeting);
      setSummaryRows([]);
      onStartLiveMeeting(meeting, resolvedProof);
      showToast('Live classroom started! Students can now join from Student Mode.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to start live classroom.', 'error');
    } finally {
      setStarting(false);
    }
  };

  const handleLoadAttendanceSummary = async () => {
    if (!lastMeeting) return;
    try {
      const rows = await buildMeetingAttendanceSummary({
        meeting: lastMeeting,
        enrolledStudents: classStudents
      });
      setSummaryRows(rows);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load attendance summary.', 'error');
    }
  };

  const handleCommit = () => {
    if (summaryRows.length === 0) return;
    const map: Record<string, AttendanceStatus> = {};
    summaryRows.forEach((r) => {
      map[r.student.id] = r.selectedStatus;
    });
    onCommitAttendance(activeClass.id, getTodayIsoDate(), map);
    showToast(`Saved live classroom attendance for ${summaryRows.length} students!`, 'success');
    setSummaryRows([]);
  };

  return (
    <section className="space-y-6 max-w-4xl">
      <div className="bg-gradient-to-r from-indigo-700 via-indigo-600 to-violet-700 rounded-3xl p-6 text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-white/15 text-xs font-semibold">
            <Radio className="w-3.5 h-3.5 text-emerald-300" />
            <span>Live Classroom &amp; Auto Attendance</span>
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight">
            {activeClass.name} ({activeClass.section || 'General'})
          </h1>
          <p className="text-xs text-indigo-100 max-w-xl">
            Host live video lectures with interactive whiteboard, polls, Q&amp;A, waiting room
            moderation, and automatic {minAttendancePct}% attendance tracking.
          </p>
        </div>

        <div className="bg-white/15 rounded-2xl px-4 py-3 text-center shrink-0">
          <p className="text-[11px] text-indigo-100 font-semibold">Enrolled Students</p>
          <p className="text-2xl font-extrabold tabular-nums">{classStudents.length}</p>
        </div>
      </div>

      <form
        onSubmit={handleLaunch}
        className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-5"
      >
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <Video className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-bold text-slate-900 text-base">Start New Live Class Session</h2>
            <p className="text-xs text-slate-500">
              Students in this class receive a one-tap Join Live Class banner automatically.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Session / Topic Title *
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Algebra Chapter 4 Review"
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Auto-Attendance Minimum Presence (%)
            </label>
            <input
              type="number"
              min={10}
              max={100}
              value={minAttendancePct}
              onChange={(e) => setMinAttendancePct(Number(e.target.value) || 75)}
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl text-sm font-mono focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <label className="flex items-start space-x-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer">
            <input
              type="checkbox"
              checked={waitingRoomEnabled}
              onChange={(e) => setWaitingRoomEnabled(e.target.checked)}
              className="mt-0.5 rounded text-indigo-600"
            />
            <div>
              <span className="font-bold text-slate-800 block">Waiting Room Gate</span>
              <span className="text-[11px] text-slate-500">Approve students before entry</span>
            </div>
          </label>

          <label className="flex items-start space-x-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer">
            <input
              type="checkbox"
              checked={lectureMode}
              onChange={(e) => setLectureMode(e.target.checked)}
              className="mt-0.5 rounded text-indigo-600"
            />
            <div>
              <span className="font-bold text-slate-800 block">Lecture Mode</span>
              <span className="text-[11px] text-slate-500">Students join muted by default</span>
            </div>
          </label>

          <label className="flex items-start space-x-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer">
            <input
              type="checkbox"
              checked={allowWhiteboardDraw}
              onChange={(e) => setAllowWhiteboardDraw(e.target.checked)}
              className="mt-0.5 rounded text-indigo-600"
            />
            <div>
              <span className="font-bold text-slate-800 block">Shared Whiteboard</span>
              <span className="text-[11px] text-slate-500">Allow students to draw</span>
            </div>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center space-x-2 text-xs text-slate-500">
            <Shield className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Only enrolled students with valid Unique IDs can join this room.</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRequestDevicePermissions()}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-bold border transition flex items-center space-x-1.5 ${
                mediaPermStatus === 'granted'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : mediaPermStatus === 'denied'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>
                {mediaPermStatus === 'granted'
                  ? 'Camera & Mic Ready'
                  : mediaPermStatus === 'denied'
                    ? 'Retry Cam/Mic Permission'
                    : 'Allow Camera & Mic'}
              </span>
            </button>

            <button
              type="submit"
              disabled={starting}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl shadow-sm transition flex items-center space-x-2"
            >
              <Video className="w-4 h-4" />
              <span>{starting ? 'Starting Classroom...' : 'Start Live Classroom'}</span>
            </button>
          </div>
        </div>
      </form>

      {lastMeeting && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center space-x-2.5">
              <ClipboardCheck className="w-5 h-5 text-emerald-600" />
              <div>
                <h3 className="font-bold text-slate-900 text-sm">
                  Live Session Attendance Review ({lastMeeting.title})
                </h3>
                <p className="text-xs text-slate-500">
                  Review calculated presence percentages and save directly to today&apos;s register.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleLoadAttendanceSummary()}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl transition flex items-center space-x-1.5"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Calculate Attendance</span>
            </button>
          </div>

          {summaryRows.length > 0 && (
            <div className="space-y-3">
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                      <th className="py-2.5 px-3">Roll</th>
                      <th className="py-2.5 px-3">Student</th>
                      <th className="py-2.5 px-3">Presence</th>
                      <th className="py-2.5 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summaryRows.map((row, idx) => (
                      <tr key={row.student.id}>
                        <td className="py-2 px-3 font-mono font-bold text-slate-500">
                          {row.student.rollNo}
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-800">
                          {row.student.name}
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-600">
                          {row.percentage}% ({Math.round(row.accumulatedSeconds / 60)}m)
                        </td>
                        <td className="py-2 px-3 text-right">
                          <select
                            value={row.selectedStatus}
                            onChange={(e) => {
                              const val = e.target.value as AttendanceStatus;
                              setSummaryRows((prev) =>
                                prev.map((r, rIdx) =>
                                  rIdx === idx ? { ...r, selectedStatus: val } : r
                                )
                              );
                            }}
                            className="px-2 py-1 border border-slate-200 rounded-lg text-xs font-bold bg-white"
                          >
                            <option value="PRESENT">PRESENT</option>
                            <option value="ABSENT">ABSENT</option>
                            <option value="LATE">LATE</option>
                            <option value="EXCUSED">EXCUSED</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleCommit}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm flex items-center space-x-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Save to Today&apos;s Register</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
