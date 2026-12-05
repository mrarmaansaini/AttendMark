import { Exam, MarkEntry, Student } from '../types/attendmark';

export function normalizeTeacherEmail(email: string | undefined | null): string {
  return String(email || '').trim().toLowerCase();
}

export function isValidTeacherEmail(email: string | undefined | null): boolean {
  const clean = normalizeTeacherEmail(email);
  return Boolean(clean && clean.includes('@'));
}

export function normalizeWorkspaceCode(code: string | undefined | null): string {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
}

export function generateWorkspaceCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `AMW-${suffix}`;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const bytes = Array.from(new Uint8Array(hashBuffer));
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback deterministic 64-char hex digest if subtle crypto is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef;
  for (let i = 0; i < data.length; i++) {
    h1 ^= data[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= data[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part = ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(4);
  return part.slice(0, 64);
}

export async function hashTeacherEmail(email: string): Promise<string> {
  return sha256Hex(normalizeTeacherEmail(email));
}

export async function hashTeacherPin(email: string, pin: string | undefined | null): Promise<string> {
  const cleanPin = String(pin || '').trim();
  if (!cleanPin) return '';
  return sha256Hex(`attendmark_v3:${normalizeTeacherEmail(email)}:${cleanPin}`);
}

export function generateUniqueStudentCode(existingSet?: Set<string>): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  let attempts = 0;
  do {
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    code = `AM-${suffix}`;
    attempts++;
  } while (existingSet && existingSet.has(code) && attempts < 50);
  if (existingSet) existingSet.add(code);
  return code;
}

export function generateStudentSetupCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export async function hashStudentRoll(uniqueCode: string, rollNo: string): Promise<string> {
  const cleanCode = String(uniqueCode || '').trim().toUpperCase();
  const cleanRoll = String(rollNo || '').trim().toLowerCase();
  if (!cleanCode || !cleanRoll) return '';
  return sha256Hex(`attendmark_roll:${cleanCode}:${cleanRoll}`);
}

export async function hashStudentSetupCode(uniqueCode: string, setupCode: string): Promise<string> {
  const cleanCode = String(uniqueCode || '').trim().toUpperCase();
  const cleanSetup = String(setupCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleanCode || !cleanSetup) return '';
  return sha256Hex(`attendmark_setup:${cleanCode}:${cleanSetup}`);
}

export async function hashStudentPin(uniqueCode: string, pin: string): Promise<string> {
  const cleanCode = String(uniqueCode || '').trim().toUpperCase();
  const cleanPin = String(pin || '').trim();
  if (!cleanCode || !cleanPin) return '';
  return sha256Hex(`attendmark_stupin:${cleanCode}:${cleanPin}`);
}

export function getTodayIsoDate(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getGrade(percentage: number): string {
  if (percentage >= 90.0) return 'A+';
  if (percentage >= 80.0) return 'A';
  if (percentage >= 70.0) return 'B+';
  if (percentage >= 60.0) return 'B';
  if (percentage >= 50.0) return 'C';
  if (percentage >= 40.0) return 'D';
  if (percentage >= 33.0) return 'E';
  return 'F';
}

export function computeExamRanks(
  students: Student[],
  marks: MarkEntry[],
  exam: Exam
): Record<string, number> {
  const marksMap: Record<string, number> = {};
  marks
    .filter((m) => m.examId === exam.id)
    .forEach((m) => {
      marksMap[m.studentId] = Number(m.marksObtained) || 0;
    });

  const sorted = students
    .map((s) => ({
      id: s.id,
      score: marksMap[s.id] !== undefined ? marksMap[s.id] : 0
    }))
    .sort((a, b) => b.score - a.score);

  const ranks: Record<string, number> = {};
  let currentRank = 1;
  let prevScore: number | null = null;
  let countAtRank = 0;

  sorted.forEach((item) => {
    if (prevScore !== null && item.score < prevScore) {
      currentRank += countAtRank;
      countAtRank = 1;
    } else if (prevScore !== null && item.score === prevScore) {
      countAtRank++;
    } else {
      countAtRank = 1;
    }
    prevScore = item.score;
    ranks[item.id] = currentRank;
  });

  return ranks;
}

export function downloadTextFile(
  content: string,
  filename: string,
  mimeType = 'text/csv;charset=utf-8;'
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function buildWhatsAppUrl(phoneE164: string, message: string): string {
  const cleanPhone = phoneE164.replace(/[^\d+]/g, '');
  return `https://api.whatsapp.com/send?phone=${encodeURIComponent(cleanPhone)}&text=${encodeURIComponent(message)}`;
}

export function openWhatsAppLink(phoneE164: string, message: string): boolean {
  const cleanDigits = phoneE164.replace(/[^\d]/g, '');
  if (!cleanDigits) return false;
  const url = buildWhatsAppUrl(phoneE164, message);
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}

export interface ParsedCsvStudent {
  name: string;
  rollNo: string;
  guardianName: string;
  guardianPhone: string;
  notes: string;
  uniqueCode: string;
}

export function parseStudentsCsv(text: string): ParsedCsvStudent[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];

  const firstTokens = lines[0]
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/^["']|["']$/g, ''));

  const hasHeader = firstTokens.some(
    (h) => h.includes('name') || h.includes('roll') || h.includes('phone') || h.includes('seat')
  );

  let nameCol = 0;
  let rollCol = 1;
  let guardianCol = 2;
  let phoneCol = 3;
  let notesCol = -1;
  let codeCol = -1;

  if (hasHeader) {
    firstTokens.forEach((h, idx) => {
      if (h.includes('name') && !h.includes('guardian') && !h.includes('parent')) nameCol = idx;
      else if (h.includes('roll') || h.includes('seat')) rollCol = idx;
      else if (h.includes('unique') || h.includes('code') || h.includes('access')) codeCol = idx;
      else if ((h.includes('guardian') || h.includes('parent')) && !h.includes('phone')) guardianCol = idx;
      else if (h.includes('phone') || h.includes('contact') || h.includes('mobile') || h.includes('whatsapp'))
        phoneCol = idx;
      else if (h.includes('note') || h.includes('remark')) notesCol = idx;
    });
  }

  const startIdx = hasHeader ? 1 : 0;
  const result: ParsedCsvStudent[] = [];

  for (let i = startIdx; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim().replace(/^["']|["']$/g, ''));
    const name = cols[nameCol] || '';
    const rollNo = cols[rollCol] || String(result.length + 1);
    if (!name) continue;
    result.push({
      name,
      rollNo,
      guardianName: cols[guardianCol] || '',
      guardianPhone: cols[phoneCol] || '',
      notes: notesCol >= 0 ? cols[notesCol] || '' : '',
      uniqueCode: codeCol >= 0 ? (cols[codeCol] || '').trim().toUpperCase() : ''
    });
  }

  return result;
}

export const COUNTRY_DIAL_CODES = [
  { code: 'IN', name: 'India', dialCode: '+91' },
  { code: 'US', name: 'United States', dialCode: '+1' },
  { code: 'GB', name: 'United Kingdom', dialCode: '+44' },
  { code: 'CA', name: 'Canada', dialCode: '+1' },
  { code: 'AU', name: 'Australia', dialCode: '+61' },
  { code: 'AE', name: 'UAE', dialCode: '+971' },
  { code: 'PK', name: 'Pakistan', dialCode: '+92' },
  { code: 'BD', name: 'Bangladesh', dialCode: '+880' },
  { code: 'NP', name: 'Nepal', dialCode: '+977' },
  { code: 'LK', name: 'Sri Lanka', dialCode: '+94' },
  { code: 'SG', name: 'Singapore', dialCode: '+65' },
  { code: 'MY', name: 'Malaysia', dialCode: '+60' }
];
