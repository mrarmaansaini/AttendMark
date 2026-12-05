import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Edit2,
  FileDown,
  IdCard,
  KeyRound,
  RefreshCw,
  Search,
  Send,
  Share2,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  X
} from 'lucide-react';
import { AttendMarkDb, ClassRoom, Student, ToastType } from '../../types/attendmark';
import { downloadTextFile, openWhatsAppLink } from '../../utils/attendmarkHelpers';
import { StudentSecuritySummary } from '../../utils/cloudSync';
import { buildStudentPassPayload } from '../../utils/storage';

interface TeacherStudentsTabProps {
  db: AttendMarkDb;
  activeClass: ClassRoom | undefined;
  students: Student[];
  securityMap: Record<string, StudentSecuritySummary>;
  securityLoading: boolean;
  onRefreshSecurity: () => void;
  onResetStudentSecurity: (student: Student) => void;
  onReleaseDeviceLock: (student: Student) => void;
  onOpenAddStudent: () => void;
  onOpenEditStudent: (student: Student) => void;
  onOpenImportCsv: () => void;
  onDeleteStudent: (student: Student) => void;
  showToast: (message: string, type?: ToastType) => void;
}

export const TeacherStudentsTab: React.FC<TeacherStudentsTabProps> = ({
  db,
  activeClass,
  students,
  securityMap,
  securityLoading,
  onRefreshSecurity,
  onResetStudentSecurity,
  onReleaseDeviceLock,
  onOpenAddStudent,
  onOpenEditStudent,
  onOpenImportCsv,
  onDeleteStudent,
  showToast
}) => {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.rollNo.toLowerCase().includes(q) ||
        (s.uniqueCode || '').toLowerCase().includes(q)
    );
  }, [students, search]);

  const handleDownloadSampleCsv = () => {
    const sample =
      'name,roll_no,guardian_name,guardian_phone,notes,unique_code\nJohn Doe,101,Jane Doe,+14155552671,Bus route 4,AM-101A\nAlice Smith,102,Bob Smith,+14155552672,Prefers evening calls,';
    downloadTextFile(sample, 'student_import_template.csv');
    showToast('Sample CSV template downloaded', 'success');
  };

  const handleExportRosterCsv = () => {
    let csv =
      'Roll No,Student Name,Unique Access No,Permanent Security Code,Guardian Name,Guardian Phone,WhatsApp Consent,Notes,Class\n';
    students.forEach((s) => {
      csv += `"${s.rollNo}","${s.name}","${s.uniqueCode || ''}","${s.setupCode || ''}","${
        s.guardianName
      }","${s.guardianPhoneE164}",${s.whatsappConsent ? 'YES' : 'NO'},"${s.notes}","${
        activeClass ? activeClass.name : ''
      }"\n`;
    });
    downloadTextFile(
      csv,
      `students_roster_${(activeClass ? activeClass.name : 'class').replace(/\s+/g, '_')}.csv`
    );
    showToast('Student Roster CSV downloaded', 'success');
  };

  const handleCopyValue = (value: string, label: string) => {
    if (!value || value === '-') return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(value)
        .then(() => showToast(`Copied ${label}: ${value}`, 'success'))
        .catch(() => showToast(`${label}: ${value}`, 'info'));
    } else {
      showToast(`${label}: ${value}`, 'info');
    }
  };

  const handleExportStudentPass = (student: Student) => {
    const payload = buildStudentPassPayload(db, student);
    downloadTextFile(
      JSON.stringify(payload, null, 2),
      `student_pass_${student.name.replace(/\s+/g, '_')}_${student.uniqueCode}.json`,
      'application/json'
    );
    showToast(`Student Pass downloaded for ${student.name} (${student.uniqueCode})`, 'success');
  };

  const handleShareStudentId = async (student: Student) => {
    const code = (student.uniqueCode || '').trim().toUpperCase();
    if (!code) return;
    const sec = securityMap[code];
    const cls = db.classes.find((c) => c.id === student.classId) || activeClass;
    const portalUrl = typeof window !== 'undefined' ? window.location.origin : '';
    const setupLine =
      !sLineMissing(student) && !sec?.activated && student.setupCode
        ? `Roll No: ${student.rollNo}\nPermanent Security Code: ${student.setupCode}\n`
        : '';
    const stepText =
      !student.linkedExisting && !sec?.activated && student.setupCode
        ? 'Open AttendMark -> Student Mode, enter your ID, verify with your Roll No + Security Code, and set your Passkey or Password.'
        : 'Open AttendMark -> Student Mode, enter your ID, and unlock with your registered Passkey or Password.';

    const shareText = `AttendMark v3.0 Student Access\nStudent: ${student.name} (Roll ${
      student.rollNo
    }, ${cls ? cls.name : 'Class'})\nPermanent Student ID: ${code}\n${setupLine}${
      portalUrl ? `Portal: ${portalUrl}\n` : ''
    }${stepText}`;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `AttendMark ID - ${student.name}`,
          text: shareText
        });
        return;
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }

    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(shareText)
        .then(() => showToast(`Shareable Student ID invite copied for ${student.name}`, 'success'))
        .catch(() => showToast(`Permanent ID: ${code}`, 'info'));
    } else {
      showToast(`Permanent ID: ${code}`, 'info');
    }
  };

  const sLineMissing = (student: Student) => Boolean(student.linkedExisting);

  const handleShareCodeWhatsApp = (student: Student) => {
    if (!student.guardianPhoneE164) {
      showToast('Guardian phone number is missing for this student', 'error');
      return;
    }
    const code = (student.uniqueCode || '').trim().toUpperCase();
    const sec = securityMap[code];
    const cls = db.classes.find((c) => c.id === student.classId) || activeClass;
    const setupBlock =
      !student.linkedExisting && !sec?.activated && student.setupCode
        ? `\nPermanent Security Code: *${student.setupCode}*\n_(Verify with Roll No ${student.rollNo} + this Security Code on first login to bind your Passkey or Password.)_`
        : `\n_(Sign in using your existing AttendMark Student ID and Passkey / Password.)_`;

    const msg = `Hello ${
      student.guardianName || 'Guardian'
    },\n\nHere is the AttendMark v3.0 Student Portal access for *${student.name}* (Roll: ${
      student.rollNo
    }, ${cls ? cls.name : 'Class'}):\n\nPermanent Student ID: *${code}*${setupBlock}\n\nOpen AttendMark, choose *Student Mode*, and sign in to view attendance, exam marks, report cards, notices, and join live classes.\n\nRegards,\n${
      db.profile.fullName || 'Teacher'
    }\n${db.profile.schoolName || 'AttendMark Academy'}`;
    if (!openWhatsAppLink(student.guardianPhoneE164, msg)) {
      showToast('Invalid guardian phone number', 'error');
    }
  };

  return (
    <section className="space-y-5">
      {/* Search and Action Bar */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student by name, roll number, or Unique ID..."
            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={securityLoading}
            onClick={onRefreshSecurity}
            className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-xl transition flex items-center space-x-1.5 whitespace-nowrap"
            title="Refresh student verification status and device locks from cloud"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${securityLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Security Status</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadSampleCsv}
            className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition flex items-center space-x-1.5 whitespace-nowrap"
            title="Download sample CSV for importing"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Sample CSV</span>
          </button>

          <button
            type="button"
            onClick={onOpenImportCsv}
            className="px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-xl transition flex items-center space-x-1.5 border border-indigo-100 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import CSV</span>
          </button>

          <button
            type="button"
            onClick={handleExportRosterCsv}
            className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition flex items-center space-x-1.5 whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Export Roster</span>
          </button>

          <button
            type="button"
            onClick={onOpenAddStudent}
            className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition flex items-center space-x-1.5 shadow-sm whitespace-nowrap"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Add Student</span>
          </button>
        </div>
      </div>

      {/* Student List */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4 w-16">Roll</th>
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">ID &amp; Security Status</th>
                <th className="py-3 px-4">Guardian Details</th>
                <th className="py-3 px-4">WhatsApp Consent</th>
                <th className="py-3 px-4">Remarks / Notes</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-400">
                    No students match your query.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const code = (s.uniqueCode || '').trim().toUpperCase();
                  const sec = securityMap[code];
                  const isActivated = Boolean(sec?.activated);
                  const activeDevice = sec?.activeDeviceLabel || null;

                  return (
                    <tr key={s.id} className="hover:bg-slate-50/60 transition">
                      <td className="py-3 px-4 font-mono font-bold text-xs text-slate-500 tabular-nums">
                        {s.rollNo}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-bold text-slate-800">{s.name}</p>
                      </td>
                      <td className="py-3 px-4 space-y-1">
                        <div className="flex items-center space-x-1.5">
                          <span className="font-mono font-extrabold text-xs text-sky-800 tabular-nums">
                            {code || '-'}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyValue(code, 'Permanent ID')}
                            className="p-1 text-slate-400 hover:text-indigo-600 rounded transition"
                            title="Copy Permanent Student ID"
                            aria-label="Copy Permanent Student ID"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleShareStudentId(s)}
                            className="p-1 text-slate-400 hover:text-sky-600 rounded transition"
                            title="Share Student ID Invite"
                            aria-label="Share Student ID Invite"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {s.linkedExisting ? (
                          <p className="text-[11px] text-slate-500 leading-snug">
                            <span className="font-semibold text-sky-700">Linked Multi-Teacher ID</span>
                            {isActivated ? (
                              <span className="font-semibold text-emerald-700">{` · Verified (${sec.lastMethodLabel})`}</span>
                            ) : (
                              <span> · Awaiting Primary Setup</span>
                            )}
                            {activeDevice && (
                              <span className="text-amber-700 font-medium">{` · Active: ${activeDevice}`}</span>
                            )}
                          </p>
                        ) : isActivated ? (
                          <div className="space-y-0.5">
                            <p className="text-[11px] text-slate-500 leading-snug">
                              <span className="font-semibold text-emerald-700">Verified</span>
                              {` · ${sec.lastMethodLabel}`}
                              {sec.isCooldownLocked && (
                                <span className="text-rose-600 font-semibold"> · Cooldown Locked</span>
                              )}
                              {activeDevice && (
                                <span className="text-amber-700 font-medium">{` · Active: ${activeDevice}`}</span>
                              )}
                            </p>
                            {s.setupCode && (
                              <div className="flex items-center space-x-1.5 text-[11px] text-slate-400">
                                <span>Security Code:</span>
                                <span className="font-mono font-bold text-slate-600 tabular-nums">
                                  {s.setupCode}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyValue(s.setupCode || '', 'Security Code')}
                                  className="text-indigo-600 hover:underline font-semibold"
                                  title="Copy Permanent Security Code"
                                >
                                  Copy
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                            <span>Unclaimed · Security Code</span>
                            <span className="font-mono font-bold text-indigo-700 tabular-nums">
                              {s.setupCode || '-'}
                            </span>
                            {s.setupCode && (
                              <button
                                type="button"
                                onClick={() => handleCopyValue(s.setupCode || '', 'Security Code')}
                                className="text-indigo-600 hover:underline font-semibold"
                                title="Copy Permanent Security Code"
                              >
                                Copy
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <p className="font-medium text-slate-700">
                          {s.guardianName || 'Guardian'}
                        </p>
                        <p className="font-mono text-slate-400 tabular-nums">
                          {s.guardianPhoneE164 || '-'}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center space-x-1 text-xs font-bold ${
                            s.whatsappConsent ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {s.whatsappConsent ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <X className="w-3.5 h-3.5" />
                          )}
                          <span>{s.whatsappConsent ? 'Consented' : 'Opt-Out'}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">{s.notes || '-'}</td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center space-x-1">
                          {!s.linkedExisting && (
                            <button
                              type="button"
                              onClick={() => onResetStudentSecurity(s)}
                              className="p-1.5 text-amber-600 hover:bg-amber-50 rounded-lg transition"
                              title="Unlock / Reset Student Login (Security Code stays unchanged)"
                              aria-label={`Unlock and reset login for ${s.name}`}
                            >
                              <KeyRound className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onReleaseDeviceLock(s)}
                            className={`p-1.5 rounded-lg transition ${
                              activeDevice
                                ? 'text-sky-700 bg-sky-50 hover:bg-sky-100'
                                : 'text-slate-400 hover:text-sky-700 hover:bg-slate-100'
                            }`}
                            title={
                              activeDevice
                                ? `Release Device Lock (${activeDevice})`
                                : 'Release Active Device Lock'
                            }
                            aria-label={`Release device lock for ${s.name}`}
                          >
                            <Unlock className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenEditStudent(s)}
                            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg transition"
                            title="Edit Student"
                            aria-label={`Edit ${s.name}`}
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportStudentPass(s)}
                            className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg transition"
                            title="Download Student Pass (.json)"
                            aria-label={`Download pass for ${s.name}`}
                          >
                            <IdCard className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShareCodeWhatsApp(s)}
                            className="p-1.5 text-[#25D366] hover:bg-emerald-50 rounded-lg transition"
                            title="Send ID & Setup Code via WhatsApp"
                            aria-label={`Send WhatsApp invite to ${s.name}`}
                          >
                            <Send className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteStudent(s)}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition"
                            title="Delete Student"
                            aria-label={`Delete ${s.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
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

