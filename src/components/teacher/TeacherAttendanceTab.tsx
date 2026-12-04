import React from 'react';
import { Calendar, CheckCheck, Download, Send } from 'lucide-react';
import {
  AttendanceStatus,
  ClassRoom,
  SendQueueItem,
  Student,
  TeacherProfile,
  ToastType
} from '../../types/attendmark';
import { downloadTextFile, getTodayIsoDate, openWhatsAppLink } from '../../utils/attendmarkHelpers';

interface TeacherAttendanceTabProps {
  profile: TeacherProfile;
  activeClass: ClassRoom | undefined;
  students: Student[];
  selectedDate: string;
  onChangeDate: (date: string) => void;
  attendance: Record<string, Record<string, AttendanceStatus>>;
  onSetStudentAttendance: (studentId: string, status: AttendanceStatus) => void;
  onMarkAllPresent: () => void;
  onOpenSendQueue: (title: string, items: SendQueueItem[]) => void;
  showToast: (message: string, type?: ToastType) => void;
}

export const TeacherAttendanceTab: React.FC<TeacherAttendanceTabProps> = ({
  profile,
  activeClass,
  students,
  selectedDate,
  onChangeDate,
  attendance,
  onSetStudentAttendance,
  onMarkAllPresent,
  onOpenSendQueue,
  showToast
}) => {
  const attKey = activeClass ? `${selectedDate}_${activeClass.id}` : '';
  const dayLog = attKey ? attendance[attKey] || {} : {};

  let present = 0;
  let absent = 0;
  let late = 0;
  let excused = 0;

  students.forEach((s) => {
    const st = dayLog[s.id] || 'PRESENT';
    if (st === 'PRESENT') present++;
    else if (st === 'ABSENT') absent++;
    else if (st === 'LATE') late++;
    else if (st === 'EXCUSED') excused++;
  });

  const handleExportCsv = () => {
    if (!activeClass) {
      showToast('Create or select a class first', 'warning');
      return;
    }
    let csv = 'Roll No,Student Name,Guardian Name,Guardian Phone,Status,Date,Class\n';
    students.forEach((s) => {
      const st = dayLog[s.id] || 'PRESENT';
      csv += `"${s.rollNo}","${s.name}","${s.guardianName}","${s.guardianPhoneE164}","${st}","${selectedDate}","${activeClass.name}"\n`;
    });
    downloadTextFile(
      csv,
      `attendance_${activeClass.name.replace(/\s+/g, '_')}_${selectedDate}.csv`
    );
    showToast('Attendance CSV downloaded', 'success');
  };

  const handleNotifyAbsentees = () => {
    if (!activeClass) return;
    const absentees = students.filter((s) => dayLog[s.id] === 'ABSENT');
    if (absentees.length === 0) {
      showToast('No students marked ABSENT for this date', 'info');
      return;
    }
    const queueItems: SendQueueItem[] = absentees.map((s) => {
      const isValid = Boolean(s.guardianPhoneE164 && s.whatsappConsent);
      const msg = `Dear Guardian, this is an attendance notice from ${
        profile.fullName || 'Class Teacher'
      }, ${profile.schoolName || 'AttendMark'}.\n\nYour ward *${s.name}* (Roll: ${
        s.rollNo
      }) was marked *ABSENT* on ${selectedDate} for ${
        activeClass.name
      }.\n\nPlease contact the school if this is an error.`;
      return {
        id: `q_${s.id}`,
        studentId: s.id,
        studentName: s.name,
        rollNo: s.rollNo,
        recipientName: s.guardianName || 'Guardian',
        recipientPhoneE164: s.guardianPhoneE164,
        messageText: msg,
        status: isValid ? 'PENDING' : 'SKIPPED',
        skipReason: isValid ? undefined : 'No valid phone number or WhatsApp consent opted out'
      };
    });
    onOpenSendQueue(`Absence Alerts (${selectedDate})`, queueItems);
  };

  const handleSingleAbsentWhatsApp = (student: Student) => {
    if (!activeClass || !student.guardianPhoneE164) {
      showToast('Guardian phone missing', 'error');
      return;
    }
    const msg = `Dear Guardian, notice from ${profile.fullName || 'Class Teacher'}, ${
      profile.schoolName || 'AttendMark'
    }.\n\nYour ward *${student.name}* (Roll: ${
      student.rollNo
    }) was marked *ABSENT* on ${selectedDate} for ${activeClass.name}.\n\nRegards,\n${
      profile.fullName || 'Teacher'
    }`;
    if (!openWhatsAppLink(student.guardianPhoneE164, msg)) {
      showToast('Invalid guardian phone number', 'error');
    }
  };

  return (
    <section className="space-y-5">
      {/* Action & Date Bar */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center space-x-3">
          <div className="flex items-center space-x-2 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl text-sm font-semibold">
            <Calendar className="w-4 h-4 text-indigo-600" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => onChangeDate(e.target.value)}
              className="bg-transparent focus:outline-none cursor-pointer text-slate-800"
            />
          </div>
          <button
            type="button"
            onClick={() => onChangeDate(getTodayIsoDate())}
            className="text-xs font-semibold px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition"
          >
            Today
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition flex items-center space-x-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={handleNotifyAbsentees}
            className="px-3 py-2 text-xs font-semibold text-white bg-[#25D366] hover:brightness-105 rounded-xl transition flex items-center space-x-1.5 shadow-sm"
          >
            <Send className="w-3.5 h-3.5" />
            <span>WhatsApp Absentees</span>
          </button>

          <button
            type="button"
            onClick={onMarkAllPresent}
            className="px-4 py-2 text-xs font-bold text-white bg-[#16A34A] hover:brightness-105 rounded-xl transition flex items-center space-x-1.5 shadow-sm"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>All Present</span>
          </button>
        </div>
      </div>

      {/* Attendance Stats Bar */}
      <div className="grid grid-cols-4 gap-2 text-center">
        <div className="bg-emerald-50 border border-emerald-200/60 rounded-xl py-2 px-3">
          <span className="text-xs font-semibold text-emerald-800">Present</span>
          <p className="text-lg font-bold text-emerald-700 tabular-nums">{present}</p>
        </div>
        <div className="bg-rose-50 border border-rose-200/60 rounded-xl py-2 px-3">
          <span className="text-xs font-semibold text-rose-800">Absent</span>
          <p className="text-lg font-bold text-rose-700 tabular-nums">{absent}</p>
        </div>
        <div className="bg-amber-50 border border-amber-200/60 rounded-xl py-2 px-3">
          <span className="text-xs font-semibold text-amber-800">Late</span>
          <p className="text-lg font-bold text-amber-700 tabular-nums">{late}</p>
        </div>
        <div className="bg-purple-50 border border-purple-200/60 rounded-xl py-2 px-3">
          <span className="text-xs font-semibold text-purple-800">Excused</span>
          <p className="text-lg font-bold text-purple-700 tabular-nums">{excused}</p>
        </div>
      </div>

      {/* Attendance Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4 w-16">Roll</th>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4 hidden sm:table-cell">Guardian Contact</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-right">Direct Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {students.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-400">
                    No students found. Add students in the Roster tab first.
                  </td>
                </tr>
              ) : (
                students.map((s) => {
                  const status = dayLog[s.id] || 'PRESENT';
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/60 transition">
                      <td className="py-3 px-4 font-mono font-bold text-xs text-slate-500">
                        {s.rollNo}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-800">{s.name}</td>
                      <td className="py-3 px-4 hidden sm:table-cell text-xs text-slate-500">
                        {s.guardianName || 'Guardian'}
                        <br />
                        <span className="font-mono text-slate-400">
                          {s.guardianPhoneE164 || '-'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <div className="inline-flex rounded-xl p-1 bg-slate-100 border border-slate-200">
                          <button
                            type="button"
                            onClick={() => onSetStudentAttendance(s.id, 'PRESENT')}
                            className={`px-2.5 py-1 text-xs font-bold rounded-lg transition ${
                              status === 'PRESENT'
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            P
                          </button>
                          <button
                            type="button"
                            onClick={() => onSetStudentAttendance(s.id, 'ABSENT')}
                            className={`px-2.5 py-1 text-xs font-bold rounded-lg transition ${
                              status === 'ABSENT'
                                ? 'bg-rose-600 text-white shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            A
                          </button>
                          <button
                            type="button"
                            onClick={() => onSetStudentAttendance(s.id, 'LATE')}
                            className={`px-2.5 py-1 text-xs font-bold rounded-lg transition ${
                              status === 'LATE'
                                ? 'bg-amber-500 text-white shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            L
                          </button>
                          <button
                            type="button"
                            onClick={() => onSetStudentAttendance(s.id, 'EXCUSED')}
                            className={`px-2.5 py-1 text-xs font-bold rounded-lg transition ${
                              status === 'EXCUSED'
                                ? 'bg-purple-600 text-white shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            E
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {status === 'ABSENT' ? (
                          <button
                            type="button"
                            onClick={() => handleSingleAbsentWhatsApp(s)}
                            className="inline-flex items-center space-x-1 text-xs font-bold text-[#25D366] hover:underline"
                            title="Send WhatsApp absentee alert"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>Alert</span>
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">&bull;</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
