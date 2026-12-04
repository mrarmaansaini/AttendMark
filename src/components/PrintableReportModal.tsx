import React from 'react';
import { Printer, X } from 'lucide-react';
import { ReportCardData } from '../types/attendmark';

interface PrintableReportModalProps {
  report: ReportCardData | null;
  onClose: () => void;
}

export const PrintableReportModal: React.FC<PrintableReportModalProps> = ({
  report,
  onClose
}) => {
  if (!report) return null;

  return (
    <div
      id="printable-report-modal"
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-3xl max-w-2xl w-full p-8 shadow-2xl space-y-6 max-h-[90vh] overflow-y-auto">
        {/* Modal Toolbar */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 no-print">
          <h3 className="font-bold text-lg text-slate-900">
            Student Consolidated Report Card
          </h3>
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl flex items-center space-x-1.5 shadow-sm"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print / Save as PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 rounded-xl"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* OFFICIAL A4 REPORT CARD CONTENT */}
        <div className="border-2 border-indigo-900/20 rounded-2xl p-6 sm:p-8 space-y-6 bg-white text-slate-800">
          <div className="text-center border-b-2 border-indigo-800 pb-4">
            <h2 className="text-2xl font-black text-indigo-900 uppercase tracking-wide">
              {report.schoolName || 'AttendMark Academy'}
            </h2>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-widest mt-1">
              Official Student Assessment &amp; Academic Report
            </p>
            <p className="text-xs text-indigo-600 font-bold mt-0.5">
              Session: {report.academicYear || '2024-2025'}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs">
            <div>
              <span className="text-slate-400 font-medium">Student Name:</span>
              <p className="font-bold text-slate-900 text-sm mt-0.5">{report.studentName}</p>
            </div>
            <div>
              <span className="text-slate-400 font-medium">Roll Number:</span>
              <p className="font-bold text-slate-900 text-sm mt-0.5">{report.rollNo}</p>
            </div>
            <div>
              <span className="text-slate-400 font-medium">Class &amp; Section:</span>
              <p className="font-bold text-slate-900 text-sm mt-0.5">{report.className}</p>
            </div>
            <div>
              <span className="text-slate-400 font-medium">Guardian Contact:</span>
              <p className="font-bold text-slate-900 text-sm mt-0.5">
                {report.guardianPhone || '-'}
              </p>
            </div>
          </div>

          <div>
            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              Subject Performance Summary
            </h4>
            <table className="w-full text-left text-xs border border-slate-200 rounded-lg overflow-hidden">
              <thead className="bg-indigo-900 text-white font-semibold">
                <tr>
                  <th className="py-2.5 px-3">Subject / Exam</th>
                  <th className="py-2.5 px-3 text-center">Max Marks</th>
                  <th className="py-2.5 px-3 text-center">Marks Obtained</th>
                  <th className="py-2.5 px-3 text-center">Percentage</th>
                  <th className="py-2.5 px-3 text-center">Grade</th>
                  <th className="py-2.5 px-3 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-xs text-slate-400">
                      No exams registered.
                    </td>
                  </tr>
                ) : (
                  report.rows.map((row, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-3 font-semibold text-slate-800">{row.examName}</td>
                      <td className="py-2.5 px-3 text-center tabular-nums">{row.maxMarks}</td>
                      <td className="py-2.5 px-3 text-center font-bold tabular-nums">
                        {row.marksObtained}
                      </td>
                      <td className="py-2.5 px-3 text-center tabular-nums">
                        {row.percentage.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-3 text-center font-bold">{row.grade}</td>
                      <td
                        className={`py-2.5 px-3 text-center font-semibold ${
                          row.passed ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {row.passed ? 'Passed' : 'Needs Work'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-indigo-50 font-bold text-indigo-950 border-t-2 border-indigo-200">
                <tr>
                  <td className="py-2.5 px-3">OVERALL CUMULATIVE</td>
                  <td className="py-2.5 px-3 text-center tabular-nums">{report.totalMax}</td>
                  <td className="py-2.5 px-3 text-center tabular-nums">{report.totalObtained}</td>
                  <td className="py-2.5 px-3 text-center tabular-nums">
                    {report.overallPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-center">{report.overallGrade}</td>
                  <td className="py-2.5 px-3 text-center">
                    {report.overallPassed ? 'PASSED' : 'NEEDS WORK'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="pt-8 grid grid-cols-2 gap-8 text-center text-xs">
            <div className="border-t border-slate-300 pt-2">
              <p className="font-bold text-slate-800">{report.teacherName || 'Class Teacher'}</p>
              <span className="text-slate-400">Signature &amp; Remarks</span>
            </div>
            <div className="border-t border-slate-300 pt-2">
              <p className="font-bold text-slate-800">Principal / Head of School</p>
              <span className="text-slate-400">Institutional Seal</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
