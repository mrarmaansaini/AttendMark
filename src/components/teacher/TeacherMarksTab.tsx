import React, { useMemo } from 'react';
import { Award, Download, FileText, Plus, Send, Table2, Trash2 } from 'lucide-react';
import {
  ClassRoom,
  Exam,
  MarkEntry,
  ReportCardData,
  SendQueueItem,
  Student,
  TeacherProfile,
  ToastType
} from '../../types/attendmark';
import { computeExamRanks, downloadTextFile, getGrade } from '../../utils/attendmarkHelpers';

interface TeacherMarksTabProps {
  profile: TeacherProfile;
  activeClass: ClassRoom | undefined;
  students: Student[];
  exams: Exam[];
  marks: MarkEntry[];
  selectedExamId: string;
  onSelectExamId: (examId: string) => void;
  onOpenCreateExam: () => void;
  onDeleteExam: (exam: Exam) => void;
  onSaveMark: (examId: string, studentId: string, value: number) => void;
  onExportMasterCsv: () => void;
  onOpenReportCard: (report: ReportCardData) => void;
  onOpenSendQueue: (title: string, items: SendQueueItem[]) => void;
  showToast: (message: string, type?: ToastType) => void;
}

export const TeacherMarksTab: React.FC<TeacherMarksTabProps> = ({
  profile,
  activeClass,
  students,
  exams,
  marks,
  selectedExamId,
  onSelectExamId,
  onOpenCreateExam,
  onDeleteExam,
  onSaveMark,
  onExportMasterCsv,
  onOpenReportCard,
  onOpenSendQueue,
  showToast
}) => {
  const selectedExam = useMemo(() => {
    if (exams.length === 0) return undefined;
    return exams.find((e) => e.id === selectedExamId) || exams[0];
  }, [exams, selectedExamId]);

  const marksMap = useMemo(() => {
    const map: Record<string, number> = {};
    if (!selectedExam) return map;
    marks
      .filter((m) => m.examId === selectedExam.id)
      .forEach((m) => {
        map[m.studentId] = m.marksObtained;
      });
    return map;
  }, [marks, selectedExam]);

  const ranksMap = useMemo(() => {
    if (!selectedExam) return {};
    return computeExamRanks(students, marks, selectedExam);
  }, [students, marks, selectedExam]);

  const scoredStudents = useMemo(() => {
    if (!selectedExam) return [];
    return students.map((s) => {
      const obtained = marksMap[s.id] !== undefined ? marksMap[s.id] : 0;
      const pct = selectedExam.maxMarks > 0 ? (obtained / selectedExam.maxMarks) * 100 : 0;
      return {
        student: s,
        marks: obtained,
        pct: parseFloat(pct.toFixed(1)),
        grade: getGrade(pct),
        rank: ranksMap[s.id] || 1
      };
    });
  }, [students, marksMap, selectedExam, ranksMap]);

  const { avgPct, highestScore, passRate } = useMemo(() => {
    if (!selectedExam || scoredStudents.length === 0) {
      return { avgPct: 0, highestScore: 0, passRate: 0 };
    }
    let totalScore = 0;
    let highest = 0;
    let passed = 0;
    scoredStudents.forEach((item) => {
      totalScore += item.marks;
      if (item.marks > highest) highest = item.marks;
      if (item.pct >= 33.0) passed++;
    });
    return {
      avgPct: Math.round((totalScore / (scoredStudents.length * selectedExam.maxMarks)) * 100),
      highestScore: highest,
      passRate: Math.round((passed / scoredStudents.length) * 100)
    };
  }, [scoredStudents, selectedExam]);

  const handleExportCurrentExamCsv = () => {
    if (!selectedExam || !activeClass) return;
    let csv = 'Roll No,Student Name,Marks Obtained,Max Marks,Percentage,Grade,Class\n';
    scoredStudents.forEach((item) => {
      csv += `"${item.student.rollNo}","${item.student.name}",${item.marks},${selectedExam.maxMarks},${item.pct}%,${item.grade},"${activeClass.name}"\n`;
    });
    downloadTextFile(csv, `marks_${selectedExam.name.replace(/\s+/g, '_')}.csv`);
    showToast('Exam Marks CSV exported', 'success');
  };

  const handleWhatsAppResults = () => {
    if (!selectedExam || !activeClass) return;
    if (scoredStudents.length === 0) {
      showToast('No students in this class', 'info');
      return;
    }
    const queueItems: SendQueueItem[] = scoredStudents.map((item) => {
      const isValid = Boolean(item.student.guardianPhoneE164 && item.student.whatsappConsent);
      const msg = `Dear Guardian, result update from ${profile.fullName || 'Teacher'}, ${
        profile.schoolName || 'AttendMark'
      }.\n\n*${item.student.name}* (Roll: ${item.student.rollNo}) in ${selectedExam.name} (${
        activeClass.name
      }):\nMarks: ${item.marks}/${selectedExam.maxMarks} (${item.pct}%)\nGrade: ${
        item.grade
      } | Rank: #${item.rank}\n\nKeep supporting your ward!`;
      return {
        id: `mq_${item.student.id}`,
        studentId: item.student.id,
        studentName: item.student.name,
        rollNo: item.student.rollNo,
        recipientName: item.student.guardianName || 'Guardian',
        recipientPhoneE164: item.student.guardianPhoneE164,
        messageText: msg,
        status: isValid ? 'PENDING' : 'SKIPPED',
        skipReason: isValid ? undefined : 'No valid phone number or WhatsApp consent opted out'
      };
    });
    onOpenSendQueue(`WhatsApp Results (${selectedExam.name})`, queueItems);
  };

  const handleOpenConsolidatedReport = (student: Student) => {
    if (!activeClass) return;
    let totalMax = 0;
    let totalObtained = 0;
    const rows = exams.map((ex) => {
      const entry = marks.find((m) => m.examId === ex.id && m.studentId === student.id);
      const score = entry ? entry.marksObtained : 0;
      totalMax += ex.maxMarks;
      totalObtained += score;
      const pct = ex.maxMarks > 0 ? (score / ex.maxMarks) * 100 : 0;
      return {
        examName: ex.name,
        maxMarks: ex.maxMarks,
        marksObtained: score,
        percentage: pct,
        grade: getGrade(pct),
        passed: pct >= 33.0
      };
    });
    const overallPct = totalMax > 0 ? (totalObtained / totalMax) * 100 : 0;
    onOpenReportCard({
      schoolName: profile.schoolName || 'AttendMark Academy',
      academicYear: activeClass.academicYear || '2024-2025',
      studentName: student.name,
      rollNo: student.rollNo,
      className: `${activeClass.name} (${activeClass.section || 'Sec A'})`,
      guardianPhone: student.guardianPhoneE164 || '-',
      teacherName: profile.fullName || 'Class Teacher',
      rows,
      totalMax,
      totalObtained,
      overallPct,
      overallGrade: getGrade(overallPct),
      overallPassed: overallPct >= 33.0
    });
  };

  return (
    <section className="space-y-5">
      {/* Exam Switcher Header */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            {exams.length > 0 && selectedExam ? (
              <>
                <div className="flex items-center space-x-2">
                  <select
                    value={selectedExam.id}
                    onChange={(e) => onSelectExamId(e.target.value)}
                    className="text-base font-bold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                  >
                    {exams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.name} ({ex.examType})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => onDeleteExam(selectedExam)}
                    className="p-1 text-slate-400 hover:text-rose-600 rounded transition"
                    title="Delete selected exam"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-slate-500">
                  Max Marks: {selectedExam.maxMarks} | Type:{' '}
                  {selectedExam.examType.replace('_', ' ')} | Date:{' '}
                  {selectedExam.date || selectedExam.dateIso || 'N/A'}
                </p>
              </>
            ) : (
              <>
                <p className="text-base font-bold text-slate-900">No Exams Available</p>
                <p className="text-xs text-slate-500">Create an exam first to record marks</p>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenCreateExam}
            className="px-3 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition flex items-center space-x-1.5 shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Exam / Subject</span>
          </button>

          {selectedExam && (
            <>
              <button
                type="button"
                onClick={handleExportCurrentExamCsv}
                className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition flex items-center space-x-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Exam CSV</span>
              </button>

              <button
                type="button"
                onClick={onExportMasterCsv}
                className="px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-xl transition flex items-center space-x-1.5 border border-indigo-100"
              >
                <Table2 className="w-3.5 h-3.5" />
                <span>Master Sheet (All Subjects)</span>
              </button>

              <button
                type="button"
                onClick={handleWhatsAppResults}
                className="px-3 py-2 text-xs font-semibold text-white bg-[#25D366] hover:brightness-105 rounded-xl transition flex items-center space-x-1.5 shadow-sm"
              >
                <Send className="w-3.5 h-3.5" />
                <span>WhatsApp Results</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Marks Overview Metric Chips */}
      <div className="grid grid-cols-3 gap-3 text-center">
        <div className="bg-white border border-slate-200 rounded-xl py-2 px-3 shadow-sm">
          <span className="text-xs text-slate-500 font-medium">Class Average</span>
          <p className="text-lg font-bold text-indigo-600 mt-0.5 tabular-nums">{avgPct}%</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl py-2 px-3 shadow-sm">
          <span className="text-xs text-slate-500 font-medium">Highest Score</span>
          <p className="text-lg font-bold text-emerald-600 mt-0.5 tabular-nums">
            {selectedExam ? `${highestScore} / ${selectedExam.maxMarks}` : '0'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl py-2 px-3 shadow-sm">
          <span className="text-xs text-slate-500 font-medium">Pass Rate (&ge;33%)</span>
          <p className="text-lg font-bold text-amber-600 mt-0.5 tabular-nums">{passRate}%</p>
        </div>
      </div>

      {/* Student Marks Entry Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-3 px-4 w-16">Roll</th>
                <th className="py-3 px-4">Student Name</th>
                <th className="py-3 px-4 w-32">Marks Obtained</th>
                <th className="py-3 px-4 text-center">Percentage</th>
                <th className="py-3 px-4 text-center">Grade</th>
                <th className="py-3 px-4 text-center">Rank</th>
                <th className="py-3 px-4 text-right">Report Card</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {!selectedExam ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-400">
                    No exams created for this class. Click &ldquo;New Exam / Subject&rdquo; above.
                  </td>
                </tr>
              ) : scoredStudents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-400">
                    No students in this class yet. Add students in the Roster tab.
                  </td>
                </tr>
              ) : (
                scoredStudents.map((item) => (
                  <tr key={item.student.id} className="hover:bg-slate-50/60 transition">
                    <td className="py-3 px-4 font-mono font-bold text-xs text-slate-500">
                      {item.student.rollNo}
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-800">
                      {item.student.name}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center space-x-1.5">
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          max={selectedExam.maxMarks}
                          value={item.marks}
                          onChange={(e) => {
                            let val = parseFloat(e.target.value);
                            if (isNaN(val)) val = 0;
                            if (val > selectedExam.maxMarks) val = selectedExam.maxMarks;
                            if (val < 0) val = 0;
                            onSaveMark(selectedExam.id, item.student.id, val);
                          }}
                          className="w-20 px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 tabular-nums"
                        />
                        <span className="text-xs text-slate-400 font-mono">
                          /{selectedExam.maxMarks}
                        </span>
                      </div>
                    </td>
                    <td
                      className={`py-3 px-4 text-center font-bold text-xs tabular-nums ${
                        item.pct >= 50 ? 'text-indigo-600' : 'text-rose-600'
                      }`}
                    >
                      {item.pct}%
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-extrabold ${
                          item.grade.startsWith('A')
                            ? 'bg-emerald-50 text-emerald-700'
                            : item.grade === 'F'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {item.grade}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-xs font-bold text-slate-600">
                      #{item.rank}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleOpenConsolidatedReport(item.student)}
                        className="px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition inline-flex items-center space-x-1"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Report Card</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
