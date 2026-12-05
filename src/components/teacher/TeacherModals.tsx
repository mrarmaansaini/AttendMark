import React, { useEffect, useState } from 'react';
import { Check, Database, Download, X } from 'lucide-react';
import { ExamType, NoticeCategory, Student, ToastType } from '../../types/attendmark';
import {
  COUNTRY_DIAL_CODES,
  downloadTextFile,
  generateUniqueStudentCode,
  ParsedCsvStudent,
  parseStudentsCsv
} from '../../utils/attendmarkHelpers';
import { getStoredFirebaseConfig } from '../../utils/storage';

/* ---------------- Confirm Dialog Modal ---------------- */
interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = true,
  onConfirm,
  onCancel
}) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
        <h3 className="font-bold text-lg text-slate-900">{title}</h3>
        <p className="text-xs text-slate-600 leading-relaxed">{message}</p>
        <div className="flex items-center justify-end space-x-2 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 text-xs font-bold text-white rounded-xl shadow-sm ${
              danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------------- Create Class Modal ---------------- */
interface CreateClassModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, section: string, academicYear: string) => void;
}

export const CreateClassModal: React.FC<CreateClassModalProps> = ({
  open,
  onClose,
  onCreate
}) => {
  const [name, setName] = useState('');
  const [section, setSection] = useState('');
  const [year, setYear] = useState('2024-2025');

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onCreate(name.trim(), section.trim(), year.trim() || '2024-2025');
    setName('');
    setSection('');
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg text-slate-900">Create New Class</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Class Name *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Grade 10 - Science"
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Section</label>
            <input
              type="text"
              value={section}
              onChange={(e) => setSection(e.target.value)}
              placeholder="e.g. A or Room 204"
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Academic Year
            </label>
            <input
              type="text"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end space-x-2 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-sm"
            >
              Save Class
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ---------------- Add / Edit Student Modal ---------------- */
interface StudentFormModalProps {
  open: boolean;
  editingStudent: Student | null;
  existingCodes: Set<string>;
  onClose: () => void;
  onSave: (data: {
    id?: string;
    name: string;
    rollNo: string;
    uniqueCode: string;
    guardianName: string;
    guardianPhoneE164: string;
    whatsappConsent: boolean;
    notes: string;
  }) => void;
  showToast: (message: string, type?: ToastType) => void;
}

export const StudentFormModal: React.FC<StudentFormModalProps> = ({
  open,
  editingStudent,
  existingCodes,
  onClose,
  onSave,
  showToast
}) => {
  const [name, setName] = useState('');
  const [rollNo, setRollNo] = useState('');
  const [uniqueCode, setUniqueCode] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [dialCode, setDialCode] = useState('+91');
  const [phoneRaw, setPhoneRaw] = useState('');
  const [whatsappConsent, setWhatsappConsent] = useState(true);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (editingStudent) {
      setName(editingStudent.name);
      setRollNo(editingStudent.rollNo);
      setUniqueCode(editingStudent.uniqueCode);
      setGuardianName(editingStudent.guardianName);
      setPhoneRaw(editingStudent.guardianPhoneE164);
      setWhatsappConsent(editingStudent.whatsappConsent);
      setNotes(editingStudent.notes);
    } else {
      setName('');
      setRollNo('');
      setUniqueCode('');
      setGuardianName('');
      setPhoneRaw('');
      setWhatsappConsent(true);
      setNotes('');
    }
  }, [editingStudent, open]);

  if (!open) return null;

  const isCodeLocked = Boolean(editingStudent?.uniqueCode?.trim());

  const handleGenerateCode = () => {
    if (isCodeLocked) return;
    setUniqueCode(generateUniqueStudentCode(new Set(existingCodes)));
  };

  const handleCopyLockedCode = () => {
    const clean = uniqueCode.trim().toUpperCase();
    if (!clean) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(clean)
        .then(() => showToast(`Copied Permanent ID: ${clean}`, 'success'))
        .catch(() => showToast(`Permanent ID: ${clean}`, 'info'));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !rollNo.trim() || !phoneRaw.trim()) return;

    const lockedCode = editingStudent?.uniqueCode?.trim().toUpperCase();
    const cleanCode = lockedCode || uniqueCode.trim().toUpperCase();
    if (
      cleanCode &&
      existingCodes.has(cleanCode) &&
      (!editingStudent || editingStudent.uniqueCode !== cleanCode)
    ) {
      showToast(`Unique No. "${cleanCode}" is already assigned to another student`, 'error');
      return;
    }

    const trimmedPhone = phoneRaw.trim();
    const formattedPhone = trimmedPhone.startsWith('+')
      ? trimmedPhone
      : `${dialCode}${trimmedPhone.replace(/^0+/, '')}`;

    onSave({
      id: editingStudent?.id,
      name: name.trim(),
      rollNo: rollNo.trim(),
      uniqueCode: cleanCode || generateUniqueStudentCode(new Set(existingCodes)),
      guardianName: guardianName.trim(),
      guardianPhoneE164: formattedPhone,
      whatsappConsent,
      notes: notes.trim()
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg text-slate-900">
            {editingStudent ? 'Edit Student' : 'Add New Student'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Student Full Name *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Maya Johnson"
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Roll / Seat Number *
            </label>
            <input
              type="text"
              required
              value={rollNo}
              onChange={(e) => setRollNo(e.target.value)}
              placeholder="e.g. 101"
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              {isCodeLocked
                ? 'Student Unique Access No. (Permanent · Cannot be recreated)'
                : 'Student Unique Access No. (Auto-generated, or paste existing ID to link teacher)'}
            </label>
            <div className="flex space-x-2">
              <input
                type="text"
                value={uniqueCode}
                readOnly={isCodeLocked}
                onChange={(e) => {
                  if (!isCodeLocked) setUniqueCode(e.target.value);
                }}
                placeholder="Auto or paste existing AM-XXXXXX"
                className={`flex-1 px-3.5 py-2 border border-slate-200 rounded-xl font-mono uppercase focus:outline-none ${
                  isCodeLocked
                    ? 'bg-slate-100 text-slate-600 cursor-not-allowed'
                    : 'focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500'
                }`}
              />
              {isCodeLocked ? (
                <button
                  type="button"
                  onClick={handleCopyLockedCode}
                  className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-bold transition whitespace-nowrap"
                >
                  Copy ID
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleGenerateCode}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition whitespace-nowrap"
                >
                  Generate
                </button>
              )}
            </div>
            {!isCodeLocked && (
              <p className="text-[11px] text-slate-500 mt-1">
                If this student already has an AttendMark ID from another teacher, paste it here to
                link both teachers to the same student account without changing their Security Code.
              </p>
            )}
          </div>

          {editingStudent?.linkedExisting ? (
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900">
              <p className="font-bold">Shared Multi-Teacher Student ID</p>
              <p className="text-[11px] text-sky-800 mt-0.5">
                This student already exists under another teacher. Their Security Code stays
                permanent and unchanged across all teachers.
              </p>
            </div>
          ) : (
            editingStudent?.setupCode && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Permanent Security Code (Unchanged across logins &amp; resets)
                </label>
                <div className="flex space-x-2">
                  <input
                    type="text"
                    readOnly
                    value={editingStudent.setupCode}
                    className="flex-1 px-3.5 py-2 border border-slate-200 rounded-xl font-mono font-bold uppercase bg-slate-100 text-slate-700 cursor-not-allowed focus:outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const code = editingStudent.setupCode || '';
                      if (code && navigator.clipboard?.writeText) {
                        navigator.clipboard
                          .writeText(code)
                          .then(() => showToast(`Copied Security Code: ${code}`, 'success'))
                          .catch(() => showToast(`Security Code: ${code}`, 'info'));
                      }
                    }}
                    className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-bold transition whitespace-nowrap"
                  >
                    Copy Code
                  </button>
                </div>
              </div>
            )
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Guardian / Parent Name
            </label>
            <input
              type="text"
              value={guardianName}
              onChange={(e) => setGuardianName(e.target.value)}
              placeholder="e.g. Sarah Johnson"
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Guardian Phone (with Country Code) *
            </label>
            <div className="flex space-x-2">
              {!phoneRaw.trim().startsWith('+') && (
                <select
                  value={dialCode}
                  onChange={(e) => setDialCode(e.target.value)}
                  className="px-2.5 py-2 border border-slate-200 rounded-xl bg-slate-50 text-xs font-semibold focus:outline-none focus:border-indigo-500"
                >
                  {COUNTRY_DIAL_CODES.map((c) => (
                    <option key={c.code} value={c.dialCode}>
                      {c.code} ({c.dialCode})
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                required
                value={phoneRaw}
                onChange={(e) => setPhoneRaw(e.target.value)}
                placeholder="e.g. +14155552671"
                className="flex-1 px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center space-x-2 pt-1">
            <input
              type="checkbox"
              id="new-stu-consent-chk"
              checked={whatsappConsent}
              onChange={(e) => setWhatsappConsent(e.target.checked)}
              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 cursor-pointer"
            />
            <label htmlFor="new-stu-consent-chk" className="text-xs text-slate-600 cursor-pointer">
              Guardian consented to WhatsApp updates
            </label>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Notes / Remarks (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Special requirements, bus route, etc."
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end space-x-2 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-sm"
            >
              {editingStudent ? 'Save Changes' : 'Add Student'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ---------------- Create Exam Modal ---------------- */
interface CreateExamModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, maxMarks: number, examType: ExamType) => void;
}

export const CreateExamModal: React.FC<CreateExamModalProps> = ({
  open,
  onClose,
  onCreate
}) => {
  const [name, setName] = useState('');
  const [maxMarks, setMaxMarks] = useState('100');
  const [examType, setExamType] = useState<ExamType>('UNIT_TEST');

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const maxNum = parseFloat(maxMarks);
    if (!name.trim() || isNaN(maxNum) || maxNum <= 0) return;
    onCreate(name.trim(), maxNum, examType);
    setName('');
    setMaxMarks('100');
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg text-slate-900">Add Subject / Exam</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Subject / Exam Name *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Mathematics"
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Max Marks *
            </label>
            <input
              type="number"
              required
              min={1}
              value={maxMarks}
              onChange={(e) => setMaxMarks(e.target.value)}
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Exam Type</label>
            <select
              value={examType}
              onChange={(e) => setExamType(e.target.value as ExamType)}
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none bg-white"
            >
              <option value="UNIT_TEST">Unit Test</option>
              <option value="MIDTERM">Midterm</option>
              <option value="FINAL">Final Exam</option>
              <option value="QUIZ">Quiz / Assignment</option>
            </select>
          </div>

          <div className="flex items-center justify-end space-x-2 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-sm"
            >
              Save Exam
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ---------------- CSV Import Modal ---------------- */
interface CsvImportModalProps {
  open: boolean;
  onClose: () => void;
  onImport: (parsed: ParsedCsvStudent[]) => void;
  showToast: (message: string, type?: ToastType) => void;
}

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  open,
  onClose,
  onImport,
  showToast
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  if (!open) return null;

  const handleDownloadTemplate = () => {
    const sample =
      'name,roll_no,guardian_name,guardian_phone,notes,unique_code\nJohn Doe,101,Jane Doe,+14155552671,Bus route 4,AM-101A\nAlice Smith,102,Bob Smith,+14155552672,Prefers evening calls,';
    downloadTextFile(sample, 'student_import_template.csv');
    showToast('Sample CSV template downloaded', 'success');
  };

  const handleProcess = () => {
    if (!selectedFile) {
      showToast('Please choose a CSV file first', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = String(e.target?.result || '');
        const parsed = parseStudentsCsv(text);
        if (parsed.length === 0) {
          showToast('CSV file is empty or missing valid student rows', 'error');
          return;
        }
        onImport(parsed);
        setSelectedFile(null);
        onClose();
      } catch (err) {
        showToast('Failed to parse CSV: ' + (err as Error).message, 'error');
      }
    };
    reader.readAsText(selectedFile);
  };

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg text-slate-900">Import Students via CSV</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3 text-xs text-slate-600">
          <p>
            Upload a standard CSV file. Expected columns:{' '}
            <strong>name, roll_no, guardian_name, guardian_phone, notes</strong>.
          </p>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
            <span>Need a starter template?</span>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="text-indigo-600 font-semibold hover:underline flex items-center space-x-1"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download CSV Template</span>
            </button>
          </div>

          <div className="pt-2">
            <input
              type="file"
              accept=".csv"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
              className="w-full text-xs text-slate-500 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 cursor-pointer"
            />
          </div>

          <div className="flex items-center justify-end space-x-2 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleProcess}
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-sm"
            >
              Import Now
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ---------------- Create Notice Modal ---------------- */
interface CreateNoticeModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (category: NoticeCategory, title: string, message: string) => void;
}

export const CreateNoticeModal: React.FC<CreateNoticeModalProps> = ({
  open,
  onClose,
  onCreate
}) => {
  const [category, setCategory] = useState<NoticeCategory>('NOTICE');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) return;
    onCreate(category, title.trim(), message.trim());
    setTitle('');
    setMessage('');
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-lg text-slate-900">Publish Notice / Homework</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as NoticeCategory)}
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl bg-white focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            >
              <option value="NOTICE">Class Notice</option>
              <option value="HOMEWORK">Homework / Assignment</option>
              <option value="EXAM">Exam / Schedule Alert</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Title *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Chapter 4 Algebra Homework"
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Message / Details *
            </label>
            <textarea
              required
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write instructions, due date, or announcement..."
              className="w-full px-3.5 py-2 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end space-x-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-sm"
            >
              Publish Now
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ---------------- Cloud Sync Modal ---------------- */
interface CloudSyncModalProps {
  open: boolean;
  onClose: () => void;
  onActivate: (projectId: string, apiKey: string) => Promise<void>;
  statusText: string;
}

export const CloudSyncModal: React.FC<CloudSyncModalProps> = ({
  open,
  onClose,
  onActivate,
  statusText
}) => {
  const [projectId, setProjectId] = useState(() => getStoredFirebaseConfig().projectId);
  const [apiKey, setApiKey] = useState(() => getStoredFirebaseConfig().apiKey);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      const stored = getStoredFirebaseConfig();
      setProjectId(stored.projectId);
      setApiKey(stored.apiKey);
    }
  }, [open]);

  if (!open) return null;

  const handleSave = async () => {
    setBusy(true);
    try {
      await onActivate(projectId, apiKey);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4 no-print">
      <div className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center">
              <Database className="w-4 h-4" />
            </div>
            <h3 className="font-bold text-base text-slate-900">Firebase Firestore Sync</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-3 text-xs text-slate-600">
          <p>
            Sync your phone and web app using your <strong>Firebase Project ID</strong>:
          </p>

          <div className="space-y-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                Firebase Project ID
              </label>
              <input
                type="text"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                placeholder="e.g. attendmark-84321"
                className="w-full font-mono font-bold text-sm px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                Web API Key (Optional)
              </label>
              <input
                type="text"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="e.g. AIzaSy..."
                className="w-full font-mono text-xs px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <p className="text-[11px] text-slate-500 text-center">
            {statusText || 'Free real-time two-way Firestore synchronization.'}
          </p>

          <div className="space-y-2 pt-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleSave}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold text-xs rounded-xl transition flex items-center justify-center space-x-1.5 shadow-sm"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{busy ? 'Activating...' : 'Save & Activate Direct Sync'}</span>
            </button>

            <div className="text-[10px] text-emerald-700 font-semibold text-center bg-emerald-50 border border-emerald-100 p-2 rounded-xl">
              Local edits auto-upload. Remote edits auto-poll every 8 seconds.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
