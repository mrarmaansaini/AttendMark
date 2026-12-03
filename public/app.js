// AttendMark Web App Core Script (v2.0 - Teacher & Student Modes)

const STORAGE_KEY = 'attendmark_web_db_v1';
const TEACHERS_STORE_KEY = 'attendmark_teachers_v2';
const STUDENT_PASS_KEY = 'attendmark_student_pass_v2';
const SESSION_KEY = 'attendmark_session_v2';

function safeCreateIcons() {
  if (typeof lucide !== 'undefined' && lucide.createIcons) {
    try {
      lucide.createIcons();
    } catch(e) {
      console.warn("Lucide render error:", e);
    }
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Initial state schema & seed
const defaultDb = {
  profile: {
    fullName: "",
    email: "",
    phoneE164: "",
    schoolName: "",
    designation: "",
    preferredWhatsAppApp: "com.whatsapp",
    teacherPin: ""
  },
  activeClassId: "",
  classes: [],
  students: [],
  exams: [],
  marks: [],
  attendance: {},
  notices: []
};

function normalizeTeacherEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidTeacherEmail(email) {
  const clean = normalizeTeacherEmail(email);
  return Boolean(clean && clean.includes("@"));
}

function getTeacherAccountKey(profile) {
  const email = normalizeTeacherEmail(profile?.email);
  return isValidTeacherEmail(email) ? email : "";
}

function loadTeachersStore() {
  try {
    const raw = localStorage.getItem(TEACHERS_STORE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const cleaned = {};
    let changed = false;
    Object.keys(parsed).forEach(k => {
      const entry = parsed[k];
      const entryEmail = normalizeTeacherEmail(entry?.profile?.email);
      if (!k.startsWith("__legacy__") && isValidTeacherEmail(k) && isValidTeacherEmail(entryEmail)) {
        cleaned[entryEmail] = entry;
        if (k !== entryEmail) changed = true;
      } else {
        changed = true;
      }
    });
    if (changed) {
      localStorage.setItem(TEACHERS_STORE_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch (e) {
    return {};
  }
}

function saveTeachersStore(store) {
  localStorage.setItem(TEACHERS_STORE_KEY, JSON.stringify(store || {}));
}

function syncActiveDbToTeachersStore(targetDb) {
  const d = targetDb || db;
  if (!d || !d.profile || !(d.profile.fullName || "").trim()) return;
  const key = getTeacherAccountKey(d.profile);
  if (!key) return;
  const store = loadTeachersStore();
  store[key] = JSON.parse(JSON.stringify(d));
  saveTeachersStore(store);
}

function purgeAccountsWithoutEmail() {
  // 1. Clean saved multi-teacher store (removes any legacy or no-email teacher workspaces & all their data)
  loadTeachersStore();

  // 2. Wipe active workspace if it holds data/profile without a valid Teacher Email ID
  const hasAnyActiveData = Boolean(
    (db?.profile?.fullName || "").trim() ||
    (db?.profile?.schoolName || "").trim() ||
    (db?.classes && db.classes.length > 0) ||
    (db?.students && db.students.length > 0) ||
    (db?.exams && db.exams.length > 0) ||
    (db?.marks && db.marks.length > 0) ||
    (db?.attendance && Object.keys(db.attendance).length > 0) ||
    (db?.notices && db.notices.length > 0)
  );
  if (!isValidTeacherEmail(db?.profile?.email) && hasAnyActiveData) {
    db = JSON.parse(JSON.stringify(defaultDb));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  }

  // 3. Remove any imported Student Pass tied to a no-email teacher account
  try {
    const rawPass = localStorage.getItem(STUDENT_PASS_KEY);
    if (rawPass) {
      const parsedPass = JSON.parse(rawPass);
      if (!isValidTeacherEmail(parsedPass?.teacher?.email)) {
        localStorage.removeItem(STUDENT_PASS_KEY);
      }
    }
  } catch (e) {
    localStorage.removeItem(STUDENT_PASS_KEY);
  }

  // 4. Clear stale session if it belonged to a no-email teacher
  try {
    const rawSess = sessionStorage.getItem(SESSION_KEY);
    if (rawSess) {
      const sess = JSON.parse(rawSess);
      if (sess?.role === 'teacher' && !isValidTeacherEmail(sess.teacherEmail)) {
        sessionStorage.removeItem(SESSION_KEY);
      }
    }
  } catch (e) {
    sessionStorage.removeItem(SESSION_KEY);
  }
}

function generateUniqueStudentCode(existingSet) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  let attempts = 0;
  do {
    let suffix = "";
    for (let i = 0; i < 6; i++) {
      suffix += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    code = `AM-${suffix}`;
    attempts++;
  } while (existingSet && existingSet.has(code) && attempts < 50);
  if (existingSet) existingSet.add(code);
  return code;
}

function ensureDbIntegrity(targetDb) {
  if (!targetDb || typeof targetDb !== 'object') {
    return JSON.parse(JSON.stringify(defaultDb));
  }
  targetDb.profile = Object.assign({}, defaultDb.profile, targetDb.profile || {});
  if (!Array.isArray(targetDb.classes)) targetDb.classes = [];
  if (!Array.isArray(targetDb.students)) targetDb.students = [];
  if (!Array.isArray(targetDb.exams)) targetDb.exams = [];
  if (!Array.isArray(targetDb.marks)) targetDb.marks = [];
  if (!targetDb.attendance || typeof targetDb.attendance !== 'object') targetDb.attendance = {};
  if (!Array.isArray(targetDb.notices)) targetDb.notices = [];

  const usedCodes = new Set();
  let mutated = false;
  targetDb.students.forEach(s => {
    if (s.uniqueCode && typeof s.uniqueCode === 'string' && s.uniqueCode.trim()) {
      s.uniqueCode = s.uniqueCode.trim().toUpperCase();
      if (usedCodes.has(s.uniqueCode)) {
        s.uniqueCode = generateUniqueStudentCode(usedCodes);
        mutated = true;
      } else {
        usedCodes.add(s.uniqueCode);
      }
    } else {
      s.uniqueCode = generateUniqueStudentCode(usedCodes);
      mutated = true;
    }
  });
  return { db: targetDb, mutated };
}

let db = loadDatabase();
purgeAccountsWithoutEmail();
syncActiveDbToTeachersStore(db);

function loadDatabase() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    const fresh = JSON.parse(JSON.stringify(defaultDb));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    return fresh;
  }
  try {
    const parsed = JSON.parse(raw);
    const { db: normalized, mutated } = ensureDbIntegrity(parsed);
    if (mutated) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    }
    return normalized;
  } catch (e) {
    console.error("Failed to parse local storage, resetting to defaults", e);
    return JSON.parse(JSON.stringify(defaultDb));
  }
}

let autoPushTimeout = null;

function saveDatabase(data) {
  const payload = data || db;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  syncActiveDbToTeachersStore(payload);

  // Trigger Direct Sync Auto Push
  const config = getStoredFirebaseConfig();
  if (config && config.projectId) {
    if (autoPushTimeout) clearTimeout(autoPushTimeout);
    autoPushTimeout = setTimeout(() => {
      pushToFirebaseSilently();
    }, 1500); // 1.5s debounce for consecutive writes
  }
}

// ---------------- Helper Functions ---------------- //

function getActiveClass() {
  return db.classes.find(c => c.id === db.activeClassId) || db.classes[0];
}

function getStudentsForActiveClass() {
  const active = getActiveClass();
  if (!active) return [];
  return db.students.filter(s => s.classId === active.id).sort((a, b) => {
    return a.rollNo.localeCompare(b.rollNo, undefined, { numeric: true });
  });
}

function getExamsForActiveClass() {
  const active = getActiveClass();
  if (!active) return [];
  return db.exams.filter(e => e.classId === active.id);
}

function getMarksMapForExam(examId) {
  const map = {};
  db.marks.filter(m => m.examId === examId).forEach(m => {
    map[m.studentId] = m.marksObtained;
  });
  return map;
}

function getGrade(percentage) {
  if (percentage >= 90.0) return "A+";
  if (percentage >= 80.0) return "A";
  if (percentage >= 70.0) return "B+";
  if (percentage >= 60.0) return "B";
  if (percentage >= 50.0) return "C";
  if (percentage >= 40.0) return "D";
  if (percentage >= 33.0) return "E";
  return "F";
}

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  const toast = document.createElement("div");
  const bg = type === "success" ? "bg-emerald-600" : type === "error" ? "bg-rose-600" : "bg-indigo-600";
  toast.className = `${bg} text-white px-4 py-2.5 rounded-xl shadow-lg text-xs font-semibold flex items-center space-x-2 transform transition-all duration-300 pointer-events-auto`;
  toast.innerHTML = `<span>${message}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add("opacity-0", "translate-x-4");
    setTimeout(() => toast.remove(), 300);
  }, 3200);
}

function openModal(id) {
  document.getElementById(id)?.classList.remove("hidden");
  safeCreateIcons();
}

function closeModal(id) {
  document.getElementById(id)?.classList.add("hidden");
}

function getTodayIsoDate() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function setTodayDate() {
  document.getElementById("attendance-date").value = getTodayIsoDate();
  renderAttendance();
}

// ---------------- Tab Navigation ---------------- //

let currentTab = 'dashboard';

function switchTab(tabId) {
  currentTab = tabId;
  const tabs = ['dashboard', 'attendance', 'marks', 'students', 'notices', 'profile'];
  tabs.forEach(t => {
    const el = document.getElementById(`tab-${t}`);
    const navDesktop = document.getElementById(`nav-${t}`);
    const navMob = document.getElementById(`mob-nav-${t}`);

    if (t === tabId) {
      el?.classList.remove('hidden');
      if (navDesktop) {
        navDesktop.className = "nav-btn w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl font-bold text-sm bg-indigo-50 text-indigo-700 shadow-sm";
      }
      if (navMob) {
        navMob.className = "flex flex-col items-center py-1 px-2 text-indigo-600 font-bold";
      }
    } else {
      el?.classList.add('hidden');
      if (navDesktop) {
        navDesktop.className = "nav-btn w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl font-medium text-sm text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition";
      }
      if (navMob) {
        navMob.className = "flex flex-col items-center py-1 px-2 text-slate-400 hover:text-slate-700 transition";
      }
    }
  });

  // Re-render corresponding views
  if (tabId === 'dashboard') renderDashboard();
  if (tabId === 'attendance') renderAttendance();
  if (tabId === 'marks') renderMarks();
  if (tabId === 'students') renderStudents();
  if (tabId === 'notices') renderNotices();
  if (tabId === 'profile') renderProfile();

  safeCreateIcons();
}

// ---------------- Header & Classes ---------------- //

function renderClassSelector() {
  const select = document.getElementById("class-select");
  if (!select) return;
  select.innerHTML = "";
  db.classes.forEach(cls => {
    const opt = document.createElement("option");
    opt.value = cls.id;
    opt.textContent = `${cls.name} (${cls.section || 'General'})`;
    if (cls.id === db.activeClassId) opt.selected = true;
    select.appendChild(opt);
  });

  select.onchange = (e) => {
    db.activeClassId = e.target.value;
    saveDatabase();
    switchTab(currentTab);
    showToast(`Switched to ${getActiveClass().name}`, "success");
  };

  // Header Teacher Profile Pill
  const prof = db.profile;
  const initial = (prof.fullName || "Teacher").charAt(0).toUpperCase();
  document.getElementById("header-avatar-initial").textContent = initial;
  document.getElementById("header-teacher-name").textContent = prof.fullName || "Teacher";
  const emailEl = document.getElementById("header-teacher-email");
  if (emailEl) emailEl.textContent = prof.email || "";
  document.getElementById("header-school-name").textContent = prof.schoolName || "AttendMark Academy";
}

function handleCreateClass(e) {
  e.preventDefault();
  const name = document.getElementById("new-cls-name").value.trim();
  const section = document.getElementById("new-cls-section").value.trim();
  const year = document.getElementById("new-cls-year").value.trim() || "2024-2025";
  if (!name) return;

  const newId = "cls_" + Date.now();
  db.classes.push({ id: newId, name, section, academicYear: year });
  db.activeClassId = newId;
  saveDatabase();
  closeModal('create-class-modal');
  document.getElementById("new-cls-name").value = "";
  document.getElementById("new-cls-section").value = "";
  renderClassSelector();
  switchTab(currentTab);
  showToast(`Class "${name}" created!`, "success");
}

// ---------------- Dashboard ---------------- //

function renderDashboard() {
  const activeClass = getActiveClass();
  const students = getStudentsForActiveClass();
  const exams = getExamsForActiveClass();
  const today = getTodayIsoDate();

  document.getElementById("dash-date-str").textContent = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  document.getElementById("dash-greeting-name").textContent = db.profile.fullName || "Teacher";
  document.getElementById("dash-stat-students").textContent = students.length;
  document.getElementById("dash-stat-exams").textContent = exams.length;

  // Attendance metrics for today
  const attKey = activeClass ? `${today}_${activeClass.id}` : '';
  const dayLog = attKey ? (db.attendance[attKey] || {}) : {};
  let presentCount = 0;
  let absentCount = 0;

  students.forEach(s => {
    const st = dayLog[s.id] || "ABSENT";
    if (st === "PRESENT") presentCount++;
    else if (st === "ABSENT") absentCount++;
  });

  const presentPct = students.length > 0 ? Math.round((presentCount / students.length) * 100) : 0;
  document.getElementById("dash-stat-present").textContent = `${presentPct}%`;
  document.getElementById("dash-stat-absent").textContent = absentCount;

  // Dashboard Attendance Preview
  const attPreview = document.getElementById("dash-attendance-preview");
  if (students.length === 0) {
    attPreview.innerHTML = `<p class="text-xs text-slate-400 py-4 text-center">No students added in this class yet.</p>`;
  } else {
    attPreview.innerHTML = `
      <div class="flex items-center justify-between text-xs py-2 px-3 bg-slate-50 rounded-xl">
        <span class="text-slate-600 font-medium">Session marked:</span>
        <span class="font-bold ${Object.keys(dayLog).length > 0 ? 'text-emerald-700' : 'text-amber-600'}">
          ${Object.keys(dayLog).length > 0 ? `${presentCount} of ${students.length} Present` : 'Not recorded yet'}
        </span>
      </div>
      <div class="flex gap-2">
        <button onclick="switchTab('attendance')" class="flex-1 py-2 text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 rounded-xl transition">Record Today's Register</button>
        <button onclick="markAllPresent()" class="px-3 py-2 text-xs font-bold text-white bg-present hover:brightness-105 rounded-xl transition">Mark All Present</button>
      </div>
    `;
  }

  // Dashboard Exams Preview
  const exPreview = document.getElementById("dash-exams-preview");
  if (exams.length === 0) {
    exPreview.innerHTML = `<p class="text-xs text-slate-400 py-4 text-center">No exams registered for this class.</p>`;
  } else {
    exPreview.innerHTML = exams.slice(0, 3).map(ex => {
      const marksMap = getMarksMapForExam(ex.id);
      const scoredCount = Object.keys(marksMap).length;
      return `
        <div class="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs">
          <div>
            <p class="font-bold text-slate-800">${ex.name}</p>
            <p class="text-[11px] text-slate-500">Max: ${ex.maxMarks} marks &bull; ${scoredCount}/${students.length} recorded</p>
          </div>
          <button onclick="openExamTabWithId('${ex.id}')" class="text-xs text-indigo-600 font-semibold hover:underline">View &rarr;</button>
        </div>
      `;
    }).join("");
  }
}

function openExamTabWithId(examId) {
  switchTab('marks');
  const select = document.getElementById("exam-select");
  if (select) {
    select.value = examId;
    renderMarks();
  }
}

// ---------------- Attendance Module ---------------- //

function renderAttendance() {
  const activeClass = getActiveClass();
  const students = getStudentsForActiveClass();
  const dateInput = document.getElementById("attendance-date");
  if (!dateInput.value) {
    dateInput.value = getTodayIsoDate();
  }
  const dateStr = dateInput.value;
  const attKey = activeClass ? `${dateStr}_${activeClass.id}` : '';
  const dayLog = attKey ? (db.attendance[attKey] || {}) : {};

  let present = 0, absent = 0, late = 0, excused = 0;
  students.forEach(s => {
    const st = dayLog[s.id] || "PRESENT"; // default to Present if not marked
    if (st === "PRESENT") present++;
    else if (st === "ABSENT") absent++;
    else if (st === "LATE") late++;
    else if (st === "EXCUSED") excused++;
  });

  document.getElementById("att-count-present").textContent = present;
  document.getElementById("att-count-absent").textContent = absent;
  document.getElementById("att-count-late").textContent = late;
  document.getElementById("att-count-excused").textContent = excused;

  const tbody = document.getElementById("attendance-list-tbody");
  if (students.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">No students found. Add students in the Roster tab first.</td></tr>`;
    return;
  }

  tbody.innerHTML = students.map(s => {
    const status = dayLog[s.id] || "PRESENT";
    return `
      <tr class="hover:bg-slate-50/60 transition">
        <td class="py-3 px-4 font-mono font-bold text-xs text-slate-500">${s.rollNo}</td>
        <td class="py-3 px-4 font-semibold text-slate-800">${s.name}</td>
        <td class="py-3 px-4 hidden sm:table-cell text-xs text-slate-500">
          ${s.guardianName || 'Guardian'}<br>
          <span class="font-mono text-slate-400">${s.guardianPhoneE164 || '-'}</span>
        </td>
        <td class="py-3 px-4 text-center">
          <div class="inline-flex rounded-xl p-1 bg-slate-100 border border-slate-200">
            <button onclick="setStudentAttendance('${s.id}', 'PRESENT')" class="px-2.5 py-1 text-xs font-bold rounded-lg transition ${status === 'PRESENT' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}">P</button>
            <button onclick="setStudentAttendance('${s.id}', 'ABSENT')" class="px-2.5 py-1 text-xs font-bold rounded-lg transition ${status === 'ABSENT' ? 'bg-rose-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}">A</button>
            <button onclick="setStudentAttendance('${s.id}', 'LATE')" class="px-2.5 py-1 text-xs font-bold rounded-lg transition ${status === 'LATE' ? 'bg-amber-500 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}">L</button>
            <button onclick="setStudentAttendance('${s.id}', 'EXCUSED')" class="px-2.5 py-1 text-xs font-bold rounded-lg transition ${status === 'EXCUSED' ? 'bg-purple-600 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'}">E</button>
          </div>
        </td>
        <td class="py-3 px-4 text-right">
          ${status === 'ABSENT' ? `
            <button onclick="sendSingleAbsentWhatsApp('${s.id}')" class="inline-flex items-center space-x-1 text-xs font-bold text-whatsapp hover:underline" title="Send WhatsApp absentee alert">
              <i data-lucide="send" class="w-3.5 h-3.5"></i>
              <span>Alert</span>
            </button>
          ` : `
            <span class="text-xs text-slate-400">&bull;</span>
          `}
        </td>
      </tr>
    `;
  }).join("");

  safeCreateIcons();
}

function setStudentAttendance(studentId, status) {
  const activeClass = getActiveClass();
  const dateStr = document.getElementById("attendance-date").value || getTodayIsoDate();
  const attKey = `${dateStr}_${activeClass.id}`;
  if (!db.attendance[attKey]) db.attendance[attKey] = {};
  db.attendance[attKey][studentId] = status;
  saveDatabase();
  renderAttendance();
}

function markAllPresent() {
  const activeClass = getActiveClass();
  const students = getStudentsForActiveClass();
  const dateStr = document.getElementById("attendance-date").value || getTodayIsoDate();
  const attKey = `${dateStr}_${activeClass.id}`;
  if (!db.attendance[attKey]) db.attendance[attKey] = {};
  students.forEach(s => {
    db.attendance[attKey][s.id] = "PRESENT";
  });
  saveDatabase();
  renderAttendance();
  showToast("Marked all students as PRESENT", "success");
}

function exportAttendanceTodayCsv() {
  const activeClass = getActiveClass();
  const students = getStudentsForActiveClass();
  const dateStr = document.getElementById("attendance-date").value || getTodayIsoDate();
  const attKey = `${dateStr}_${activeClass.id}`;
  const dayLog = db.attendance[attKey] || {};

  let csv = "Roll No,Student Name,Guardian Name,Guardian Phone,Status,Date,Class\n";
  students.forEach(s => {
    const st = dayLog[s.id] || "PRESENT";
    csv += `"${s.rollNo}","${s.name}","${s.guardianName}","${s.guardianPhoneE164}","${st}","${dateStr}","${activeClass.name}"\n`;
  });

  downloadCsv(csv, `attendance_${activeClass.name.replace(/\s+/g, '_')}_${dateStr}.csv`);
  showToast("Attendance CSV downloaded", "success");
}

function notifyAbsenteesWhatsApp() {
  const activeClass = getActiveClass();
  const students = getStudentsForActiveClass();
  const dateStr = document.getElementById("attendance-date").value || getTodayIsoDate();
  const attKey = `${dateStr}_${activeClass.id}`;
  const dayLog = db.attendance[attKey] || {};

  const absentees = students.filter(s => (dayLog[s.id] === "ABSENT") && s.guardianPhoneE164 && s.whatsappConsent);

  if (absentees.length === 0) {
    showToast("No consented absentees with valid phone numbers found for this date", "info");
    return;
  }

  // Open first absentee link and notify
  const first = absentees[0];
  const msg = `Dear Guardian, this is an automated attendance notice from ${db.profile.fullName || 'Class Teacher'}, ${db.profile.schoolName || 'AttendMark'}.\n\nYour ward *${first.name}* (Roll: ${first.rollNo}) was marked *ABSENT* on ${dateStr} for ${activeClass.name}.\n\nPlease contact the school if this is an error.`;
  const cleanPhone = first.guardianPhoneE164.replace(/[^\d+]/g, '');
  const url = `https://api.whatsapp.com/send?phone=${encodeURIComponent(cleanPhone)}&text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank');
  showToast(`Initiated WhatsApp for ${first.name}. (${absentees.length} absentees total)`, "success");
}

function sendSingleAbsentWhatsApp(studentId) {
  const activeClass = getActiveClass();
  const student = db.students.find(s => s.id === studentId);
  if (!student || !student.guardianPhoneE164) {
    showToast("Guardian phone missing", "error");
    return;
  }
  const dateStr = document.getElementById("attendance-date").value || getTodayIsoDate();
  const msg = `Dear Guardian, notice from ${db.profile.fullName || 'Class Teacher'}, ${db.profile.schoolName || 'AttendMark'}.\n\nYour ward *${student.name}* (Roll: ${student.rollNo}) was marked *ABSENT* on ${dateStr} for ${activeClass.name}.\n\nRegards,\n${db.profile.fullName}`;
  const cleanPhone = student.guardianPhoneE164.replace(/[^\d+]/g, '');
  const url = `https://api.whatsapp.com/send?phone=${encodeURIComponent(cleanPhone)}&text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank');
}

// ---------------- Marks & Assessments Module ---------------- //

function renderMarks() {
  const activeClass = getActiveClass();
  const exams = getExamsForActiveClass();
  const examSelect = document.getElementById("exam-select");
  const students = getStudentsForActiveClass();

  if (exams.length === 0) {
    examSelect.innerHTML = `<option value="">No Exams Available</option>`;
    document.getElementById("exam-details-subtitle").textContent = "Create an exam first to record marks";
    document.getElementById("marks-list-tbody").innerHTML = `<tr><td colspan="7" class="py-8 text-center text-xs text-slate-400">No exams created for this class. Click "New Exam / Subject" above.</td></tr>`;
    return;
  }

  // Populate exam dropdown if needed
  const currentExamVal = examSelect.value;
  examSelect.innerHTML = exams.map(e => `<option value="${e.id}">${e.name} (${e.examType})</option>`).join("");
  if (exams.some(e => e.id === currentExamVal)) {
    examSelect.value = currentExamVal;
  }
  const selectedExam = exams.find(e => e.id === examSelect.value) || exams[0];
  examSelect.value = selectedExam.id;

  document.getElementById("exam-details-subtitle").textContent = `Max Marks: ${selectedExam.maxMarks} | Type: ${selectedExam.examType.replace('_', ' ')} | Date: ${selectedExam.date || 'N/A'}`;

  // Compute rankings & marks
  const marksMap = getMarksMapForExam(selectedExam.id);
  const scoredStudents = students.map(s => {
    const marksObtained = marksMap[s.id] !== undefined ? marksMap[s.id] : 0;
    const pct = selectedExam.maxMarks > 0 ? (marksObtained / selectedExam.maxMarks) * 100 : 0;
    return {
      student: s,
      marks: marksObtained,
      pct: parseFloat(pct.toFixed(1)),
      grade: getGrade(pct)
    };
  });

  // Calculate Ranks (descending by marks)
  const sorted = [...scoredStudents].sort((a, b) => b.marks - a.marks);
  const ranksMap = {};
  sorted.forEach((item, index) => {
    ranksMap[item.student.id] = index + 1;
  });

  // Stats
  let totalScore = 0;
  let highestScore = 0;
  let passedCount = 0;
  scoredStudents.forEach(item => {
    totalScore += item.marks;
    if (item.marks > highestScore) highestScore = item.marks;
    if (item.pct >= 33.0) passedCount++;
  });

  const avgPct = scoredStudents.length > 0 ? Math.round((totalScore / (scoredStudents.length * selectedExam.maxMarks)) * 100) : 0;
  const passRate = scoredStudents.length > 0 ? Math.round((passedCount / scoredStudents.length) * 100) : 0;

  document.getElementById("marks-stat-average").textContent = `${avgPct}%`;
  document.getElementById("marks-stat-highest").textContent = `${highestScore} / ${selectedExam.maxMarks}`;
  document.getElementById("marks-stat-passrate").textContent = `${passRate}%`;

  const tbody = document.getElementById("marks-list-tbody");
  tbody.innerHTML = scoredStudents.map(item => {
    const rank = ranksMap[item.student.id];
    return `
      <tr class="hover:bg-slate-50/60 transition">
        <td class="py-3 px-4 font-mono font-bold text-xs text-slate-500">${item.student.rollNo}</td>
        <td class="py-3 px-4 font-semibold text-slate-800">${item.student.name}</td>
        <td class="py-3 px-4">
          <div class="flex items-center space-x-1.5">
            <input type="number" step="0.5" min="0" max="${selectedExam.maxMarks}" value="${item.marks}" 
              class="w-20 px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              onchange="saveStudentMarks('${selectedExam.id}', '${item.student.id}', this.value, ${selectedExam.maxMarks})">
            <span class="text-xs text-slate-400 font-mono">/${selectedExam.maxMarks}</span>
          </div>
        </td>
        <td class="py-3 px-4 text-center font-bold text-xs ${item.pct >= 50 ? 'text-indigo-600' : 'text-rose-600'}">${item.pct}%</td>
        <td class="py-3 px-4 text-center">
          <span class="px-2 py-0.5 rounded-full text-xs font-extrabold ${item.grade.startsWith('A') ? 'bg-emerald-50 text-emerald-700' : item.grade === 'F' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}">
            ${item.grade}
          </span>
        </td>
        <td class="py-3 px-4 text-center font-mono text-xs font-bold text-slate-600">#${rank}</td>
        <td class="py-3 px-4 text-right">
          <button onclick="openConsolidatedReportCard('${item.student.id}')" class="px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition inline-flex items-center space-x-1">
            <i data-lucide="file-text" class="w-3.5 h-3.5"></i>
            <span>Report Card</span>
          </button>
        </td>
      </tr>
    `;
  }).join("");

  safeCreateIcons();
}

function saveStudentMarks(examId, studentId, value, maxMarks) {
  let marksNum = parseFloat(value);
  if (isNaN(marksNum)) marksNum = 0;
  if (marksNum > maxMarks) marksNum = maxMarks;
  if (marksNum < 0) marksNum = 0;

  const existingIdx = db.marks.findIndex(m => m.examId === examId && m.studentId === studentId);
  if (existingIdx >= 0) {
    db.marks[existingIdx].marksObtained = marksNum;
  } else {
    db.marks.push({ examId, studentId, marksObtained: marksNum });
  }

  saveDatabase();
  renderMarks();
  showToast("Marks updated", "success");
}

function handleCreateExam(e) {
  e.preventDefault();
  const activeClass = getActiveClass();
  const name = document.getElementById("new-exam-name").value.trim();
  const max = parseFloat(document.getElementById("new-exam-max").value);
  const type = document.getElementById("new-exam-type").value;
  if (!name || isNaN(max) || max <= 0) return;

  const newExam = {
    id: "ex_" + Date.now(),
    classId: activeClass.id,
    name,
    maxMarks: max,
    examType: type,
    date: getTodayIsoDate()
  };

  db.exams.push(newExam);
  saveDatabase();
  closeModal('create-exam-modal');
  document.getElementById("new-exam-name").value = "";
  renderMarks();
  showToast(`Exam "${name}" added!`, "success");
}

function exportCurrentExamCsv() {
  const activeClass = getActiveClass();
  const exams = getExamsForActiveClass();
  const examId = document.getElementById("exam-select").value;
  const exam = exams.find(e => e.id === examId);
  if (!exam) return;

  const students = getStudentsForActiveClass();
  const marksMap = getMarksMapForExam(exam.id);

  let csv = "Roll No,Student Name,Marks Obtained,Max Marks,Percentage,Grade,Class\n";
  students.forEach(s => {
    const score = marksMap[s.id] || 0;
    const pct = exam.maxMarks > 0 ? ((score / exam.maxMarks) * 100).toFixed(1) : 0;
    const grade = getGrade(pct);
    csv += `"${s.rollNo}","${s.name}",${score},${exam.maxMarks},${pct}%,${grade},"${activeClass.name}"\n`;
  });

  downloadCsv(csv, `marks_${exam.name.replace(/\s+/g, '_')}.csv`);
  showToast("Exam Marks CSV exported", "success");
}

// Master Subject-Wise Matrix CSV (Requirement 6)
function exportMasterCsv() {
  const activeClass = getActiveClass();
  const students = getStudentsForActiveClass();
  const exams = getExamsForActiveClass();

  if (exams.length === 0) {
    showToast("No exams recorded to build matrix", "error");
    return;
  }

  let headers = ["Roll No", "Student Name"];
  exams.forEach(ex => {
    headers.push(`${ex.name} (Max ${ex.maxMarks})`);
  });
  headers.push("Total Marks", "Max Total", "Cumulative %", "Overall Grade");

  let csv = headers.map(h => `"${h}"`).join(",") + "\n";

  students.forEach(s => {
    let row = [`"${s.rollNo}"`, `"${s.name}"`];
    let totalObtained = 0;
    let totalMax = 0;

    exams.forEach(ex => {
      const entry = db.marks.find(m => m.examId === ex.id && m.studentId === s.id);
      const score = entry ? entry.marksObtained : 0;
      totalObtained += score;
      totalMax += ex.maxMarks;
      row.push(score);
    });

    const cumPct = totalMax > 0 ? ((totalObtained / totalMax) * 100).toFixed(1) : 0;
    const cumGrade = getGrade(cumPct);

    row.push(totalObtained, totalMax, `${cumPct}%`, `"${cumGrade}"`);
    csv += row.join(",") + "\n";
  });

  downloadCsv(csv, `master_marks_${activeClass.name.replace(/\s+/g, '_')}.csv`);
  showToast("Master Subject-Wise CSV downloaded", "success");
}

function notifyExamResultsWhatsApp() {
  const activeClass = getActiveClass();
  const exams = getExamsForActiveClass();
  const examId = document.getElementById("exam-select").value;
  const exam = exams.find(e => e.id === examId);
  if (!exam) return;

  const students = getStudentsForActiveClass();
  const marksMap = getMarksMapForExam(exam.id);
  const eligible = students.filter(s => s.guardianPhoneE164 && s.whatsappConsent);

  if (eligible.length === 0) {
    showToast("No students with valid consented phone numbers", "info");
    return;
  }

  const s = eligible[0];
  const score = marksMap[s.id] || 0;
  const pct = exam.maxMarks > 0 ? ((score / exam.maxMarks) * 100).toFixed(1) : 0;
  const grade = getGrade(pct);

  const msg = `Dear Guardian, result update from ${db.profile.fullName}, ${db.profile.schoolName}.\n\n*${s.name}* (Roll: ${s.rollNo}) in ${exam.name} (${activeClass.name}):\nMarks: ${score}/${exam.maxMarks} (${pct}%)\nGrade: ${grade}\n\nKeep supporting your ward!`;
  const cleanPhone = s.guardianPhoneE164.replace(/[^\d+]/g, '');
  const url = `https://api.whatsapp.com/send?phone=${encodeURIComponent(cleanPhone)}&text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank');
  showToast(`WhatsApp dispatched for ${s.name}`, "success");
}

// Consolidated Multi-Subject Report Card (Requirement 5)
function openConsolidatedReportCard(studentId) {
  const activeClass = getActiveClass();
  const student = db.students.find(s => s.id === studentId);
  const exams = getExamsForActiveClass();
  if (!student) return;

  document.getElementById("rep-school-name").textContent = db.profile.schoolName || "AttendMark Academy";
  document.getElementById("rep-academic-year").textContent = `Session: ${activeClass.academicYear || "2024-2025"}`;
  document.getElementById("rep-student-name").textContent = student.name;
  document.getElementById("rep-student-roll").textContent = student.rollNo;
  document.getElementById("rep-class-name").textContent = `${activeClass.name} (${activeClass.section || 'Sec A'})`;
  document.getElementById("rep-student-phone").textContent = student.guardianPhoneE164 || "-";
  document.getElementById("rep-teacher-signature").textContent = db.profile.fullName || "Class Teacher";

  const tbody = document.getElementById("rep-marks-tbody");
  let totalMax = 0;
  let totalObtained = 0;

  if (exams.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-xs text-slate-400">No exams registered.</td></tr>`;
  } else {
    tbody.innerHTML = exams.map(ex => {
      const entry = db.marks.find(m => m.examId === ex.id && m.studentId === student.id);
      const score = entry ? entry.marksObtained : 0;
      totalMax += ex.maxMarks;
      totalObtained += score;
      const pct = ex.maxMarks > 0 ? (score / ex.maxMarks) * 100 : 0;
      const grade = getGrade(pct);
      const passed = pct >= 33.0;

      return `
        <tr>
          <td class="py-2.5 px-3 font-semibold text-slate-800">${ex.name}</td>
          <td class="py-2.5 px-3 text-center">${ex.maxMarks}</td>
          <td class="py-2.5 px-3 text-center font-bold">${score}</td>
          <td class="py-2.5 px-3 text-center">${pct.toFixed(1)}%</td>
          <td class="py-2.5 px-3 text-center font-bold">${grade}</td>
          <td class="py-2.5 px-3 text-center font-semibold ${passed ? 'text-emerald-700' : 'text-rose-700'}">${passed ? 'Passed' : 'Needs Work'}</td>
        </tr>
      `;
    }).join("");
  }

  const overallPct = totalMax > 0 ? (totalObtained / totalMax) * 100 : 0;
  const overallGrade = getGrade(overallPct);
  const overallPassed = overallPct >= 33.0;

  document.getElementById("rep-total-max").textContent = totalMax;
  document.getElementById("rep-total-obtained").textContent = totalObtained;
  document.getElementById("rep-total-pct").textContent = `${overallPct.toFixed(1)}%`;
  document.getElementById("rep-total-grade").textContent = overallGrade;
  document.getElementById("rep-total-status").textContent = overallPassed ? "PASSED" : "NEEDS WORK";

  openModal('printable-report-modal');
}

// ---------------- Students Roster Module ---------------- //

function renderStudents() {
  const students = getStudentsForActiveClass();
  const search = (document.getElementById("student-search-input")?.value || "").toLowerCase().trim();

  const filtered = students.filter(s => {
    return s.name.toLowerCase().includes(search) ||
      s.rollNo.toLowerCase().includes(search) ||
      (s.uniqueCode || "").toLowerCase().includes(search);
  });

  const tbody = document.getElementById("students-list-tbody");
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-xs text-slate-400">No students match your query.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(s => {
    const code = escapeHtml(s.uniqueCode || "-");
    return `
      <tr class="hover:bg-slate-50/60 transition">
        <td class="py-3 px-4 font-mono font-bold text-xs text-slate-500">${escapeHtml(s.rollNo)}</td>
        <td class="py-3 px-4">
          <p class="font-bold text-slate-800">${escapeHtml(s.name)}</p>
        </td>
        <td class="py-3 px-4">
          <div class="flex items-center space-x-1.5">
            <span class="px-2 py-0.5 rounded-lg bg-sky-50 border border-sky-200 font-mono font-extrabold text-xs text-sky-800">${code}</span>
            <button onclick="copyStudentCode('${code}')" class="p-1 text-slate-400 hover:text-indigo-600 rounded transition" title="Copy Unique No.">
              <i data-lucide="copy" class="w-3.5 h-3.5"></i>
            </button>
            <button onclick="regenerateStudentCode('${s.id}')" class="p-1 text-slate-400 hover:text-amber-600 rounded transition" title="Regenerate Unique No.">
              <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </td>
        <td class="py-3 px-4 text-xs">
          <p class="font-medium text-slate-700">${escapeHtml(s.guardianName || 'Guardian')}</p>
          <p class="font-mono text-slate-400">${escapeHtml(s.guardianPhoneE164 || '-')}</p>
        </td>
        <td class="py-3 px-4">
          <span class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full text-xs font-bold ${s.whatsappConsent ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}">
            <i data-lucide="${s.whatsappConsent ? 'check' : 'x'}" class="w-3 h-3"></i>
            <span>${s.whatsappConsent ? 'Consented' : 'Opt-Out'}</span>
          </span>
        </td>
        <td class="py-3 px-4 text-xs text-slate-500">${escapeHtml(s.notes || '-')}</td>
        <td class="py-3 px-4 text-right">
          <div class="inline-flex items-center space-x-1">
            <button onclick="exportStudentPass('${s.id}')" class="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg transition" title="Download Student Pass (.json)">
              <i data-lucide="id-card" class="w-4 h-4"></i>
            </button>
            <button onclick="shareStudentCodeWhatsApp('${s.id}')" class="p-1.5 text-whatsapp hover:bg-emerald-50 rounded-lg transition" title="Send Unique No. via WhatsApp">
              <i data-lucide="send" class="w-4 h-4"></i>
            </button>
            <button onclick="deleteStudent('${s.id}')" class="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition" title="Delete Student">
              <i data-lucide="trash-2" class="w-4 h-4"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  safeCreateIcons();
}

function fillGeneratedStudentCode() {
  const used = new Set(db.students.map(s => (s.uniqueCode || "").toUpperCase()));
  const input = document.getElementById("new-stu-unique-code");
  if (input) input.value = generateUniqueStudentCode(used);
}

function copyStudentCode(code) {
  if (!code || code === '-') return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(code).then(() => {
      showToast(`Copied Unique No: ${code}`, "success");
    }).catch(() => {
      showToast(`Unique No: ${code}`, "info");
    });
  } else {
    showToast(`Unique No: ${code}`, "info");
  }
}

function regenerateStudentCode(studentId) {
  const stu = db.students.find(s => s.id === studentId);
  if (!stu) return;
  if (!confirm(`Regenerate Unique Access No. for ${stu.name}? Their previous number (${stu.uniqueCode}) will stop working.`)) return;
  const used = new Set(db.students.map(s => (s.uniqueCode || "").toUpperCase()));
  stu.uniqueCode = generateUniqueStudentCode(used);
  saveDatabase();
  renderStudents();
  showToast(`New Unique No. for ${stu.name}: ${stu.uniqueCode}`, "success");
}

function shareStudentCodeWhatsApp(studentId) {
  const stu = db.students.find(s => s.id === studentId);
  if (!stu || !stu.guardianPhoneE164) {
    showToast("Guardian phone number is missing for this student", "error");
    return;
  }
  const cls = db.classes.find(c => c.id === stu.classId) || getActiveClass();
  const msg = `Hello ${stu.guardianName || 'Guardian'},\n\nHere is the AttendMark v2.0 Student Portal access for *${stu.name}* (Roll: ${stu.rollNo}, ${cls ? cls.name : 'Class'}):\n\nUnique Student No: *${stu.uniqueCode}*\n\nOpen AttendMark, choose *Student Mode*, and enter this Unique No. to view attendance, exam marks, report cards, and class notices.\n\nRegards,\n${db.profile.fullName || 'Teacher'}\n${db.profile.schoolName || 'AttendMark Academy'}`;
  const cleanPhone = stu.guardianPhoneE164.replace(/[^\d+]/g, '');
  const url = `https://api.whatsapp.com/send?phone=${encodeURIComponent(cleanPhone)}&text=${encodeURIComponent(msg)}`;
  window.open(url, '_blank');
}

function exportStudentPass(studentId) {
  const stu = db.students.find(s => s.id === studentId);
  if (!stu) return;
  const cls = db.classes.find(c => c.id === stu.classId) || getActiveClass();
  const classId = cls ? cls.id : stu.classId;
  const classStudents = db.students.filter(s => s.classId === classId);
  const classExams = db.exams.filter(e => e.classId === classId);

  // Compute exam marks and rank for this student without exposing classmates' private info
  const studentExamRecords = classExams.map(ex => {
    const marksMap = getMarksMapForExam(ex.id);
    const ranked = classStudents.map(cs => ({
      id: cs.id,
      score: marksMap[cs.id] !== undefined ? marksMap[cs.id] : 0
    })).sort((a, b) => b.score - a.score);
    const rankIdx = ranked.findIndex(r => r.id === stu.id);
    const myScore = marksMap[stu.id] !== undefined ? marksMap[stu.id] : 0;
    return {
      examId: ex.id,
      marksObtained: myScore,
      rank: rankIdx >= 0 ? rankIdx + 1 : 1,
      totalStudents: classStudents.length
    };
  });

  // Compute overall rank across all class exams
  const overallTotals = classStudents.map(cs => {
    let sum = 0;
    classExams.forEach(ex => {
      const m = db.marks.find(mk => mk.examId === ex.id && mk.studentId === cs.id);
      sum += m ? Number(m.marksObtained) || 0 : 0;
    });
    return { id: cs.id, sum };
  }).sort((a, b) => b.sum - a.sum);
  const overallRank = Math.max(1, overallTotals.findIndex(o => o.id === stu.id) + 1);

  // Scoped attendance for this student only
  const studentAttendance = {};
  Object.keys(db.attendance || {}).forEach(key => {
    if (key.endsWith(`_${classId}`) && db.attendance[key][stu.id]) {
      const dateIso = key.split("_")[0];
      studentAttendance[dateIso] = db.attendance[key][stu.id];
    }
  });

  const classNotices = (db.notices || []).filter(n => !n.classId || n.classId === classId);

  const passPayload = {
    type: "attendmark_student_pass_v2",
    exportedAt: Date.now(),
    teacher: {
      fullName: db.profile.fullName || "Class Teacher",
      email: db.profile.email || "",
      schoolName: db.profile.schoolName || "AttendMark Academy",
      designation: db.profile.designation || "",
      phoneE164: db.profile.phoneE164 || ""
    },
    classInfo: cls || { id: classId, name: "Class", section: "A", academicYear: "2024-2025" },
    student: {
      id: stu.id,
      classId: stu.classId,
      name: stu.name,
      rollNo: stu.rollNo,
      uniqueCode: stu.uniqueCode,
      guardianName: stu.guardianName || "",
      guardianPhoneE164: stu.guardianPhoneE164 || "",
      notes: stu.notes || ""
    },
    exams: classExams,
    studentMarks: studentExamRecords,
    overallRank: overallRank,
    totalStudents: classStudents.length,
    studentAttendance: studentAttendance,
    notices: classNotices
  };

  const blob = new Blob([JSON.stringify(passPayload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `student_pass_${stu.name.replace(/\s+/g, '_')}_${stu.uniqueCode}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`Student Pass downloaded for ${stu.name} (${stu.uniqueCode})`, "success");
}

function handleCreateStudent(e) {
  e.preventDefault();
  const activeClass = getActiveClass();
  if (!activeClass) {
    showToast("Please create a class first before adding students", "error");
    return;
  }
  const name = document.getElementById("new-stu-name").value.trim();
  const roll = document.getElementById("new-stu-roll").value.trim();
  const guardian = document.getElementById("new-stu-guardian").value.trim();
  const phone = document.getElementById("new-stu-phone").value.trim();
  const consent = document.getElementById("new-stu-consent").checked;
  const notes = document.getElementById("new-stu-notes").value.trim();
  let customCode = (document.getElementById("new-stu-unique-code")?.value || "").trim().toUpperCase();

  if (!name || !roll || !phone) return;

  const used = new Set(db.students.map(s => (s.uniqueCode || "").toUpperCase()));
  if (customCode) {
    if (used.has(customCode)) {
      showToast(`Unique No. "${customCode}" is already assigned to another student`, "error");
      return;
    }
  } else {
    customCode = generateUniqueStudentCode(used);
  }

  const newStu = {
    id: "stu_" + Date.now(),
    classId: activeClass.id,
    name,
    rollNo: roll,
    uniqueCode: customCode,
    guardianName: guardian,
    guardianPhoneE164: phone,
    whatsappConsent: consent,
    notes
  };

  db.students.push(newStu);
  saveDatabase();
  closeModal('add-student-modal');
  e.target.reset();
  renderStudents();
  showToast(`Student "${name}" added! Unique No: ${customCode}`, "success");
}

function deleteStudent(studentId) {
  if (!confirm("Are you sure you want to remove this student? All their attendance and marks will also be deleted.")) return;
  db.students = db.students.filter(s => s.id !== studentId);
  db.marks = db.marks.filter(m => m.studentId !== studentId);
  saveDatabase();
  renderStudents();
  showToast("Student deleted", "info");
}

function downloadStudentTemplateCsv() {
  const sample = "name,roll_no,guardian_name,guardian_phone,notes,unique_code\nJohn Doe,101,Jane Doe,+14155552671,Bus route 4,AM-101A\nAlice Smith,102,Bob Smith,+14155552672,Prefers evening calls,";
  downloadCsv(sample, "student_import_template.csv");
  showToast("Sample CSV template downloaded", "success");
}

function exportStudentsRosterCsv() {
  const activeClass = getActiveClass();
  const students = getStudentsForActiveClass();
  let csv = "Roll No,Student Name,Unique Access No,Guardian Name,Guardian Phone,WhatsApp Consent,Notes,Class\n";
  students.forEach(s => {
    csv += `"${s.rollNo}","${s.name}","${s.uniqueCode || ''}","${s.guardianName}","${s.guardianPhoneE164}",${s.whatsappConsent ? 'YES' : 'NO'},"${s.notes}","${activeClass ? activeClass.name : ''}"\n`;
  });
  downloadCsv(csv, `students_roster_${(activeClass ? activeClass.name : 'class').replace(/\s+/g, '_')}.csv`);
  showToast("Student Roster CSV downloaded", "success");
}

function processCsvImport() {
  const fileInput = document.getElementById("csv-file-input");
  if (!fileInput.files || fileInput.files.length === 0) {
    showToast("Please choose a CSV file first", "error");
    return;
  }

  const file = fileInput.files[0];
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const text = e.target.result;
      const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0);
      if (lines.length < 2) {
        showToast("CSV file is empty or missing data rows", "error");
        return;
      }

      const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/['"]/g, ''));
      const activeClass = getActiveClass();
      let importedCount = 0;

      const used = new Set(db.students.map(s => (s.uniqueCode || "").toUpperCase()));
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map(c => c.trim().replace(/^["']|["']$/g, ''));
        if (cols.length < 2) continue;

        let name = "", roll = "", guardian = "", phone = "", notes = "", uniqueCode = "";
        headers.forEach((h, idx) => {
          if (h.includes("name") && !h.includes("guardian")) name = cols[idx] || "";
          else if (h.includes("roll") || h.includes("seat")) roll = cols[idx] || "";
          else if (h.includes("unique") || h.includes("code") || h.includes("access")) uniqueCode = (cols[idx] || "").trim().toUpperCase();
          else if (h.includes("guardian") && !h.includes("phone")) guardian = cols[idx] || "";
          else if (h.includes("phone") || h.includes("contact") || h.includes("mobile")) phone = cols[idx] || "";
          else if (h.includes("note") || h.includes("remark")) notes = cols[idx] || "";
        });

        if (name && roll) {
          const finalCode = (uniqueCode && !used.has(uniqueCode)) ? uniqueCode : generateUniqueStudentCode(used);
          used.add(finalCode);
          db.students.push({
            id: "stu_" + Date.now() + "_" + i,
            classId: activeClass.id,
            name,
            rollNo: roll,
            uniqueCode: finalCode,
            guardianName: guardian,
            guardianPhoneE164: phone,
            whatsappConsent: true,
            notes
          });
          importedCount++;
        }
      }

      saveDatabase();
      closeModal('import-csv-modal');
      renderStudents();
      showToast(`Successfully imported ${importedCount} students!`, "success");
    } catch (err) {
      showToast("Failed to parse CSV: " + err.message, "error");
    }
  };
  reader.readAsText(file);
}

// ---------------- Notices & Homework Module (Teacher) ---------------- //

function renderNotices() {
  const activeClass = getActiveClass();
  const container = document.getElementById("teacher-notices-list");
  if (!container) return;

  const list = (db.notices || [])
    .filter(n => !activeClass || !n.classId || n.classId === activeClass.id)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (list.length === 0) {
    container.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-400">
        No notices or homework posted for this class yet. Click "Publish Notice / Homework" above.
      </div>
    `;
    return;
  }

  container.innerHTML = list.map(n => {
    const badgeColor = n.category === 'HOMEWORK'
      ? 'bg-amber-50 text-amber-700 border-amber-200'
      : n.category === 'EXAM'
      ? 'bg-rose-50 text-rose-700 border-rose-200'
      : 'bg-indigo-50 text-indigo-700 border-indigo-200';
    return `
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex items-start justify-between gap-4">
        <div class="space-y-1.5">
          <div class="flex items-center space-x-2">
            <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${badgeColor}">${escapeHtml(n.category || 'NOTICE')}</span>
            <span class="text-[11px] text-slate-400 font-medium">${escapeHtml(n.date || '')}</span>
          </div>
          <h4 class="font-bold text-slate-900 text-sm">${escapeHtml(n.title)}</h4>
          <p class="text-xs text-slate-600 whitespace-pre-line leading-relaxed">${escapeHtml(n.message)}</p>
        </div>
        <button onclick="deleteNotice('${n.id}')" class="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition shrink-0" title="Delete Notice">
          <i data-lucide="trash-2" class="w-4 h-4"></i>
        </button>
      </div>
    `;
  }).join("");

  safeCreateIcons();
}

function handleCreateNotice(e) {
  e.preventDefault();
  const activeClass = getActiveClass();
  if (!activeClass) {
    showToast("Create a class first before publishing notices", "error");
    return;
  }
  const category = document.getElementById("new-notice-category").value;
  const title = document.getElementById("new-notice-title").value.trim();
  const message = document.getElementById("new-notice-message").value.trim();
  if (!title || !message) return;

  db.notices.unshift({
    id: "ntc_" + Date.now(),
    classId: activeClass.id,
    category,
    title,
    message,
    date: getTodayIsoDate(),
    createdAt: Date.now(),
    authorName: db.profile.fullName || "Class Teacher"
  });

  saveDatabase();
  closeModal('create-notice-modal');
  e.target.reset();
  renderNotices();
  showToast("Notice published to Student Portal!", "success");
}

function deleteNotice(noticeId) {
  if (!confirm("Delete this notice?")) return;
  db.notices = db.notices.filter(n => n.id !== noticeId);
  saveDatabase();
  renderNotices();
  showToast("Notice deleted", "info");
}

// ---------------- Profile & Backup ---------------- //

function renderProfile() {
  const p = db.profile;
  document.getElementById("prof-name").value = p.fullName || "";
  const emailInput = document.getElementById("prof-email");
  if (emailInput) emailInput.value = p.email || "";
  document.getElementById("prof-school").value = p.schoolName || "";
  document.getElementById("prof-designation").value = p.designation || "";
  document.getElementById("prof-phone").value = p.phoneE164 || "";

  const pinStatus = document.getElementById("prof-pin-status");
  const pinInput = document.getElementById("prof-pin-input");
  if (pinInput) pinInput.value = "";
  if (pinStatus) {
    if (p.teacherPin) {
      pinStatus.textContent = "Protected";
      pinStatus.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700";
    } else {
      pinStatus.textContent = "Not Set";
      pinStatus.className = "text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600";
    }
  }
}

function saveTeacherPin() {
  const pin = (document.getElementById("prof-pin-input")?.value || "").trim();
  if (pin.length < 4) {
    showToast("Please enter a PIN of at least 4 characters", "error");
    return;
  }
  db.profile.teacherPin = pin;
  saveDatabase();
  renderProfile();
  showToast("Teacher Mode PIN saved!", "success");
}

function clearTeacherPin() {
  db.profile.teacherPin = "";
  saveDatabase();
  renderProfile();
  showToast("Teacher Mode PIN removed", "info");
}

function saveProfileSettings() {
  const newName = document.getElementById("prof-name").value.trim();
  const emailEl = document.getElementById("prof-email");
  const newEmailRaw = emailEl ? emailEl.value.trim() : (db.profile.email || "");
  const newEmail = normalizeTeacherEmail(newEmailRaw);

  if (!newEmail || !newEmail.includes("@")) {
    showToast("Please enter a valid Teacher Email ID (Unique ID)", "error");
    return;
  }

  const oldKey = getTeacherAccountKey(db.profile);
  const store = loadTeachersStore();
  if (newEmail !== oldKey && store[newEmail]) {
    showToast("That Email ID is already used by another teacher account on this device", "error");
    return;
  }

  if (oldKey && oldKey !== newEmail && store[oldKey]) {
    delete store[oldKey];
    saveTeachersStore(store);
  }

  db.profile.fullName = newName || db.profile.fullName;
  db.profile.email = newEmail;
  db.profile.schoolName = document.getElementById("prof-school").value.trim();
  db.profile.designation = document.getElementById("prof-designation").value.trim();
  db.profile.phoneE164 = document.getElementById("prof-phone").value.trim();

  saveDatabase();
  renderClassSelector();
  showToast("Profile & Unique Email ID updated!", "success");
}

function exportJsonBackup() {
  const jsonStr = JSON.stringify(db, null, 2);
  const blob = new Blob([jsonStr], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `attendmark_backup_${getTodayIsoDate()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Full JSON backup downloaded", "success");
}

function importJsonBackup(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const imported = JSON.parse(e.target.result);
      if (imported.classes && imported.students) {
        const currentProfile = JSON.parse(JSON.stringify(db.profile || {}));
        const { db: normalized } = ensureDbIntegrity(imported);
        if (!isValidTeacherEmail(normalized.profile?.email)) {
          if (isValidTeacherEmail(currentProfile.email)) {
            normalized.profile = Object.assign({}, normalized.profile, {
              fullName: normalized.profile.fullName || currentProfile.fullName,
              email: currentProfile.email,
              schoolName: normalized.profile.schoolName || currentProfile.schoolName
            });
          } else {
            showToast("Backup rejected: Teacher Email ID is missing in this backup file.", "error");
            return;
          }
        }
        db = normalized;
        saveDatabase();
        renderClassSelector();
        switchTab(currentTab);
        showToast("Database restored successfully!", "success");
      } else {
        showToast("Invalid AttendMark backup JSON structure", "error");
      }
    } catch (err) {
      showToast("Error reading JSON file: " + err.message, "error");
    }
  };
  reader.readAsText(file);
}

function resetAllData() {
  if (!confirm("Are you absolutely sure you want to delete this teacher account? This will permanently wipe this teacher's classes, student rosters, exam marks, and attendance records on this device.")) return;
  const currentKey = getTeacherAccountKey(db.profile);
  const store = loadTeachersStore();
  if (currentKey && store[currentKey]) {
    delete store[currentKey];
    saveTeachersStore(store);
  }
  sessionStorage.clear();
  db = JSON.parse(JSON.stringify(defaultDb));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  renderClassSelector();
  logoutToPortal();
  showToast("Teacher account deleted completely.", "success");
}

function downloadCsv(content, filename) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------------- Firebase Firestore Cloud Sync Engine (Phone <-> Web) ---------------- //

const FIREBASE_PROJECT_KEY = "attendmark_firebase_project_id";
const FIREBASE_API_KEY = "attendmark_firebase_api_key";

function getStoredFirebaseConfig() {
  return {
    projectId: (localStorage.getItem(FIREBASE_PROJECT_KEY) || "").trim(),
    apiKey: (localStorage.getItem(FIREBASE_API_KEY) || "").trim()
  };
}

function setStoredFirebaseConfig(projectId, apiKey) {
  const cleanProj = (projectId || "").trim();
  const cleanKey = (apiKey || "").trim();
  localStorage.setItem(FIREBASE_PROJECT_KEY, cleanProj);
  localStorage.setItem(FIREBASE_API_KEY, cleanKey);

  const p1 = document.getElementById("firebase-project-input");
  const k1 = document.getElementById("firebase-apikey-input");
  const p2 = document.getElementById("modal-firebase-project-input");
  const k2 = document.getElementById("modal-firebase-apikey-input");

  if (p1) p1.value = cleanProj;
  if (k1) k1.value = cleanKey;
  if (p2) p2.value = cleanProj;
  if (k2) k2.value = cleanKey;

  updateSyncHeaderBadge(cleanProj);
}

function updateSyncHeaderBadge(projectId) {
  const label = document.getElementById("header-sync-label");
  const icon = document.getElementById("header-sync-icon");
  const btn = document.getElementById("header-sync-btn");
  if (!label || !btn) return;

  if (projectId) {
    label.innerText = "Firebase Connected";
    btn.className = "flex items-center space-x-1.5 px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 font-bold text-xs transition shadow-sm";
    if (icon) icon.className = "w-3.5 h-3.5 text-amber-600";
  } else {
    label.innerText = "Firebase Sync";
    btn.className = "flex items-center space-x-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 font-semibold text-xs transition shadow-sm";
    if (icon) icon.className = "w-3.5 h-3.5 text-slate-500";
  }
}

function getFirestoreUrl(projectId, docPath, apiKey) {
  if (projectId === "attendmark-sync") {
    return `https://firestore.googleapis.com/v1/projects/attendmark-sync/databases/(default)/documents/attendmark_synced_data/${apiKey}`;
  }
  const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${docPath}`;
  return apiKey ? `${base}?key=${apiKey}` : base;
}

let lastSyncedTimestamp = 0;

async function pushToFirebaseSilently() {
  const stored = getStoredFirebaseConfig();
  if (!stored.projectId) return;

  try {
    const payload = buildSyncPayload();
    const rawJson = JSON.stringify(payload);

    const firestoreBody = {
      fields: {
        payloadJson: { stringValue: rawJson },
        lastUpdated: { integerValue: Date.now().toString() },
        classCount: { integerValue: payload.classes.length.toString() },
        studentCount: { integerValue: payload.students.length.toString() }
      }
    };

    const url = getFirestoreUrl(stored.projectId, "attendmark_sync/main_data", stored.apiKey);
    await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(firestoreBody)
    });

    lastSyncedTimestamp = payload.timestamp;
    updateSyncHeaderBadge(stored.projectId);
  } catch (err) {
    console.debug("Silent auto-push failed", err);
  }
}

async function autoPollFromFirebase() {
  const stored = getStoredFirebaseConfig();
  if (!stored.projectId) return;

  try {
    const url = getFirestoreUrl(stored.projectId, "attendmark_sync/main_data", stored.apiKey);
    const resp = await fetch(url, { method: "GET" });
    if (!resp.ok) return;

    const doc = await resp.json();
    const remoteUpdatedStr = doc.fields?.lastUpdated?.integerValue || "0";
    const remoteUpdated = parseInt(remoteUpdatedStr, 10) || 0;

    if (remoteUpdated > 0 && remoteUpdated > lastSyncedTimestamp) {
      const rawJson = doc.fields?.payloadJson?.stringValue;
      if (rawJson) {
        const payload = JSON.parse(rawJson);
        ingestSyncPayload(payload);
        lastSyncedTimestamp = remoteUpdated;
        console.log("Direct Sync: Automatically downloaded newer cloud changes!");
        showToast("Synchronized with phone changes!", "success");
      }
    }
  } catch (err) {
    console.debug("Auto-poll failed", err);
  }
}

// Convert local web db format to standard SyncPayload matching Android app
function buildSyncPayload() {
  const syncClasses = (db.classes || []).map(c => ({
    id: c.id,
    name: c.name,
    subject: c.subject || c.name,
    section: c.section || "A",
    academicYear: c.academicYear || "2024-2025",
    isArchived: false,
    createdAt: Date.now()
  }));

  const syncStudents = (db.students || []).map(s => ({
    id: s.id,
    classId: s.classId,
    name: s.name,
    rollNo: s.rollNo,
    uniqueCode: s.uniqueCode || "",
    guardianName: s.guardianName || "",
    guardianPhoneE164: s.guardianPhoneE164 || "",
    whatsappConsent: s.whatsappConsent !== false,
    notes: s.notes || "",
    createdAt: Date.now()
  }));

  const syncAttendance = [];
  if (db.attendance) {
    Object.keys(db.attendance).forEach(key => {
      const parts = key.split("_");
      const dateIso = parts[0];
      const classId = parts.slice(1).join("_") || (db.classes[0]?.id || "");
      const studentsMap = db.attendance[key] || {};
      Object.keys(studentsMap).forEach(studentId => {
        syncAttendance.push({
          id: `${classId}_${studentId}_${dateIso}`,
          classId: classId,
          studentId: studentId,
          dateIso: dateIso,
          status: studentsMap[studentId],
          remarks: "",
          markedAt: Date.now(),
          updatedAt: Date.now()
        });
      });
    });
  }

  const syncExams = (db.exams || []).map(e => ({
    id: e.id,
    classId: e.classId,
    name: e.name,
    examType: e.examType || "UNIT_TEST",
    maxMarks: Number(e.maxMarks) || 100,
    dateIso: e.date || getTodayIsoDate(),
    createdAt: Date.now()
  }));

  const syncMarks = (db.marks || []).map(m => ({
    id: `${m.examId}-${m.studentId}`,
    examId: m.examId,
    studentId: m.studentId,
    marksObtained: Number(m.marksObtained) || 0,
    isAbsent: false,
    isExempt: false,
    remarks: "",
    updatedAt: Date.now()
  }));

  return {
    syncCode: "firebase",
    timestamp: Date.now(),
    appVersion: "2.0",
    classes: syncClasses,
    students: syncStudents,
    attendance: syncAttendance,
    exams: syncExams,
    marks: syncMarks,
    notices: db.notices || []
  };
}

// Ingest payload received from Firestore into local web db
function ingestSyncPayload(payload) {
  if (!payload || !payload.classes) {
    throw new Error("Invalid payload structure from Firebase");
  }

  if (payload.classes.length > 0) {
    db.classes = payload.classes.map(c => ({
      id: c.id,
      name: c.name,
      section: c.section || "A",
      academicYear: c.academicYear || "2024-2025"
    }));
    db.activeClassId = db.classes[0]?.id || "";
  }

  if (payload.students.length > 0) {
    const used = new Set();
    db.students = payload.students.map(s => {
      let code = (s.uniqueCode || "").trim().toUpperCase();
      if (!code || used.has(code)) {
        code = generateUniqueStudentCode(used);
      } else {
        used.add(code);
      }
      return {
        id: s.id,
        classId: s.classId,
        name: s.name,
        rollNo: s.rollNo,
        uniqueCode: code,
        guardianName: s.guardianName || "",
        guardianPhoneE164: s.guardianPhoneE164 || "",
        whatsappConsent: s.whatsappConsent !== false,
        notes: s.notes || ""
      };
    });
  }

  if (payload.exams.length > 0) {
    db.exams = payload.exams.map(e => ({
      id: e.id,
      classId: e.classId,
      name: e.name,
      maxMarks: e.maxMarks,
      examType: e.examType,
      date: e.dateIso
    }));
  }

  if (payload.marks.length > 0) {
    db.marks = payload.marks.map(m => ({
      examId: m.examId,
      studentId: m.studentId,
      marksObtained: m.marksObtained
    }));
  }

  if (payload.attendance && payload.attendance.length > 0) {
    db.attendance = db.attendance || {};
    payload.attendance.forEach(rec => {
      const key = `${rec.dateIso}_${rec.classId}`;
      if (!db.attendance[key]) {
        db.attendance[key] = {};
      }
      db.attendance[key][rec.studentId] = rec.status;
    });
  }

  if (Array.isArray(payload.notices)) {
    db.notices = payload.notices;
  }

  const { db: normalized } = ensureDbIntegrity(db);
  db = normalized;
  saveDatabase();
  renderClassSelector();
  switchTab(currentTab);
}

async function pushToFirebase() {
  const projInput = document.getElementById("firebase-project-input")?.value;
  const keyInput = document.getElementById("firebase-apikey-input")?.value;
  const stored = getStoredFirebaseConfig();

  const projectId = (projInput !== undefined ? projInput : stored.projectId).trim();
  const apiKey = (keyInput !== undefined ? keyInput : stored.apiKey).trim();

  if (!projectId) {
    showToast("Please enter your Firebase Project ID", "warning");
    return;
  }

  setStoredFirebaseConfig(projectId, apiKey);
  const statusEl = document.getElementById("sync-status-text");
  if (statusEl) statusEl.innerText = "Connecting to Firebase Firestore...";

  try {
    const payload = buildSyncPayload();
    const rawJson = JSON.stringify(payload);

    const firestoreBody = {
      fields: {
        payloadJson: { stringValue: rawJson },
        lastUpdated: { integerValue: Date.now().toString() },
        classCount: { integerValue: payload.classes.length.toString() },
        studentCount: { integerValue: payload.students.length.toString() }
      }
    };

    const url = getFirestoreUrl(projectId, "attendmark_sync/main_data", apiKey);
    const resp = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(firestoreBody)
    });

    if (resp.ok) {
      if (statusEl) statusEl.innerText = `Data uploaded to Firebase! (${payload.classes.length} classes, ${payload.students.length} students)`;
      showToast("Uploaded to Firebase Firestore!", "success");
    } else {
      const err = await resp.text();
      console.error("Firestore push error", err);
      throw new Error(`Firebase returned ${resp.status}. Verify Firestore rules.`);
    }
  } catch (err) {
    console.error("Firebase push failed", err);
    if (statusEl) statusEl.innerText = "Error: " + err.message;
    showToast(err.message, "error");
  }
}

async function pullFromFirebase() {
  const projInput = document.getElementById("firebase-project-input")?.value;
  const keyInput = document.getElementById("firebase-apikey-input")?.value;
  const stored = getStoredFirebaseConfig();

  const projectId = (projInput !== undefined ? projInput : stored.projectId).trim();
  const apiKey = (keyInput !== undefined ? keyInput : stored.apiKey).trim();

  if (!projectId) {
    showToast("Please enter your Firebase Project ID", "warning");
    return;
  }

  setStoredFirebaseConfig(projectId, apiKey);
  const statusEl = document.getElementById("sync-status-text");
  if (statusEl) statusEl.innerText = "Fetching from Firebase Firestore...";

  try {
    const url = getFirestoreUrl(projectId, "attendmark_sync/main_data", apiKey);
    const resp = await fetch(url, { method: "GET" });

    if (!resp.ok) {
      if (resp.status === 404) {
        throw new Error(`No data found in Firebase project '${projectId}'. Push data first from phone or web.`);
      }
      throw new Error(`Firebase error ${resp.status}. Verify Firestore rules.`);
    }

    const doc = await resp.json();
    const rawJson = doc.fields?.payloadJson?.stringValue;
    if (!rawJson) {
      throw new Error("Empty data payload in Firestore");
    }

    const payload = JSON.parse(rawJson);
    ingestSyncPayload(payload);

    if (statusEl) statusEl.innerText = `Synced! Loaded ${payload.classes?.length || 0} classes and ${payload.students?.length || 0} students.`;
    showToast("Synced from Firebase Firestore!", "success");
  } catch (err) {
    console.error("Firebase pull failed", err);
    if (statusEl) statusEl.innerText = err.message;
    showToast(err.message, "error");
  }
}

async function saveAndActivateDirectSyncModal() {
  const projectId = (document.getElementById("modal-firebase-project-input")?.value || "").trim();
  const apiKey = (document.getElementById("modal-firebase-apikey-input")?.value || "").trim();

  if (!projectId) {
    showToast("Please enter Firebase Project ID", "warning");
    return;
  }

  setStoredFirebaseConfig(projectId, apiKey);
  const status = document.getElementById("modal-sync-status");
  if (status) status.innerText = "Activating Direct Sync...";

  try {
    const url = getFirestoreUrl(projectId, "attendmark_sync/main_data", apiKey);
    const resp = await fetch(url);
    if (resp.ok) {
      const doc = await resp.json();
      const remoteUpdatedStr = doc.fields?.lastUpdated?.integerValue || "0";
      const remoteUpdated = parseInt(remoteUpdatedStr, 10) || 0;
      const rawJson = doc.fields?.payloadJson?.stringValue;
      if (rawJson && remoteUpdated > lastSyncedTimestamp) {
        const payload = JSON.parse(rawJson);
        ingestSyncPayload(payload);
        lastSyncedTimestamp = remoteUpdated;
      }
    }
    
    await pushToFirebaseSilently();

    if (status) status.innerText = "Direct Sync Active!";
    showToast("Direct Sync activated successfully!", "success");
    closeModal("cloud-sync-modal");
  } catch (e) {
    console.warn("Direct sync activation check failed", e);
    showToast("Direct Sync connected!", "success");
    closeModal("cloud-sync-modal");
  }
}

// ---------------- Remove/Delete Class Feature ---------------- //

function deleteCurrentClass() {
  const activeClass = getActiveClass();
  if (!activeClass) {
    showToast("No class selected to delete.", "warning");
    return;
  }
  
  if (!confirm(`Are you sure you want to permanently delete the class "${activeClass.name}" and all of its student records, attendance logs, and exam marks? This action is irreversible.`)) {
    return;
  }
  
  const classId = activeClass.id;
  
  // 1. Remove the class
  db.classes = db.classes.filter(c => c.id !== classId);
  
  // 2. Remove students
  db.students = db.students.filter(s => s.classId !== classId);
  
  // 3. Remove exams & marks
  const examIdsToRemove = db.exams.filter(e => e.classId === classId).map(e => e.id);
  db.exams = db.exams.filter(e => e.classId !== classId);
  db.marks = db.marks.filter(m => !examIdsToRemove.includes(m.examId));
  
  // 4. Remove attendance logs
  Object.keys(db.attendance).forEach(key => {
    if (key.endsWith(`_${classId}`)) {
      delete db.attendance[key];
    }
  });
  
  // 5. Select new active class
  if (db.classes.length > 0) {
    db.activeClassId = db.classes[0].id;
  } else {
    db.activeClassId = "";
  }
  
  saveDatabase();
  renderClassSelector();
  switchTab(currentTab);
  showToast("Class and associated records successfully deleted.", "success");
}

// ---------------- Pre-Login Role Portal & Auth (v2.0) ---------------- //

let currentPortalMode = 'teacher';
let currentStudentTab = 'dashboard';
let studentCalYear = new Date().getFullYear();
let studentCalMonth = new Date().getMonth();
let studentNoticeFilter = 'ALL';

function getSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function setSession(sessionObj) {
  if (!sessionObj) {
    sessionStorage.removeItem(SESSION_KEY);
  } else {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(sessionObj));
  }
}

function getStoredStudentPass() {
  try {
    const raw = localStorage.getItem(STUDENT_PASS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function getAllTeacherAccounts() {
  purgeAccountsWithoutEmail();
  syncActiveDbToTeachersStore(db);
  const store = loadTeachersStore();
  return Object.keys(store).map(key => ({
    key,
    data: store[key],
    profile: store[key]?.profile || {}
  })).filter(item => (item.profile.fullName || "").trim() && isValidTeacherEmail(item.profile.email));
}

function showAuthPortal(mode = 'teacher') {
  document.getElementById("teacher-app-shell")?.classList.add("hidden");
  document.getElementById("student-app-shell")?.classList.add("hidden");
  document.getElementById("auth-portal-overlay")?.classList.remove("hidden");

  const accounts = getAllTeacherAccounts();
  const lockBadge = document.getElementById("portal-teacher-lock-badge");
  const backBtn = document.getElementById("portal-back-to-signin-btn");

  if (accounts.length > 0) {
    backBtn?.classList.remove("hidden");
    showTeacherSignInPanel();
    const anyPin = accounts.some(a => Boolean(a.profile.teacherPin));
    if (anyPin) lockBadge?.classList.remove("hidden");
    else lockBadge?.classList.add("hidden");
  } else {
    backBtn?.classList.add("hidden");
    lockBadge?.classList.add("hidden");
    showTeacherRegisterPanel();
  }

  // Clear errors & inputs
  const tErr = document.getElementById("portal-teacher-error");
  const oErr = document.getElementById("portal-onboard-error");
  const sErr = document.getElementById("portal-student-error");
  if (tErr) { tErr.textContent = ""; tErr.classList.add("hidden"); }
  if (oErr) { oErr.textContent = ""; oErr.classList.add("hidden"); }
  if (sErr) { sErr.textContent = ""; sErr.classList.add("hidden"); }
  const pinInput = document.getElementById("portal-teacher-pin-input");
  if (pinInput) pinInput.value = "";

  const totalStudentsCount = accounts.reduce((acc, a) => acc + ((a.data?.students || []).length), 0) || db.students.length;
  const pass = getStoredStudentPass();
  const statusEl = document.getElementById("portal-student-data-status");
  if (statusEl) {
    if (totalStudentsCount > 0) {
      statusEl.textContent = `${totalStudentsCount} student record(s) available locally on this device.`;
    } else if (pass && pass.student) {
      statusEl.textContent = `Loaded Student Pass for ${pass.student.name}. Enter your Unique No. above to unlock.`;
    } else {
      statusEl.textContent = "";
    }
  }

  selectPortalMode(mode);
  safeCreateIcons();
}

function renderSavedTeacherChips() {
  const wrap = document.getElementById("portal-teacher-accounts-wrap");
  const listEl = document.getElementById("portal-teacher-accounts-list");
  if (!wrap || !listEl) return;

  const accounts = getAllTeacherAccounts();
  if (accounts.length === 0) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  listEl.innerHTML = accounts.map(acc => {
    const emailDisplay = acc.profile.email || "(No Email Set)";
    const label = acc.profile.fullName || "Teacher";
    const keySafe = escapeHtml(acc.key);
    return `
      <button type="button" onclick="selectSavedTeacher('${keySafe}')" class="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-300 text-left transition text-[11px]">
        <span class="font-bold text-slate-800 block leading-tight">${escapeHtml(label)}</span>
        <span class="text-[10px] text-indigo-600 font-medium">${escapeHtml(emailDisplay)}</span>
      </button>
    `;
  }).join("");
}

function selectSavedTeacher(accountKey) {
  const accounts = getAllTeacherAccounts();
  const match = accounts.find(a => a.key === accountKey);
  if (!match) return;
  const emailInput = document.getElementById("portal-teacher-email-input");
  if (emailInput) {
    emailInput.value = match.profile.email || match.key;
    onPortalTeacherEmailChange();
  }
}

function onPortalTeacherEmailChange() {
  const emailRaw = (document.getElementById("portal-teacher-email-input")?.value || "").trim().toLowerCase();
  const pinGroup = document.getElementById("portal-teacher-pin-group");
  const errEl = document.getElementById("portal-teacher-error");
  if (errEl) errEl.classList.add("hidden");

  const accounts = getAllTeacherAccounts();
  const match = accounts.find(a => a.key === emailRaw || normalizeTeacherEmail(a.profile.email) === emailRaw);
  if (match && match.profile.teacherPin) {
    pinGroup?.classList.remove("hidden");
  } else {
    pinGroup?.classList.add("hidden");
  }
}

function showTeacherSignInPanel() {
  const existingBox = document.getElementById("portal-teacher-existing");
  const onboardBox = document.getElementById("portal-teacher-onboard");
  existingBox?.classList.remove("hidden");
  onboardBox?.classList.add("hidden");
  renderSavedTeacherChips();

  const accounts = getAllTeacherAccounts();
  const emailInput = document.getElementById("portal-teacher-email-input");
  if (emailInput && !emailInput.value.trim() && accounts.length === 1) {
    emailInput.value = accounts[0].profile.email || accounts[0].key;
  }
  onPortalTeacherEmailChange();
  safeCreateIcons();
}

function showTeacherRegisterPanel() {
  const existingBox = document.getElementById("portal-teacher-existing");
  const onboardBox = document.getElementById("portal-teacher-onboard");
  existingBox?.classList.add("hidden");
  onboardBox?.classList.remove("hidden");
  const errEl = document.getElementById("portal-onboard-error");
  if (errEl) { errEl.textContent = ""; errEl.classList.add("hidden"); }
  safeCreateIcons();
}

function selectPortalMode(mode) {
  currentPortalMode = mode;
  const btnT = document.getElementById("portal-btn-teacher");
  const btnS = document.getElementById("portal-btn-student");
  const panelT = document.getElementById("portal-panel-teacher");
  const panelS = document.getElementById("portal-panel-student");

  if (mode === 'teacher') {
    if (btnT) btnT.className = "p-3.5 rounded-2xl border-2 border-indigo-600 bg-indigo-50/70 text-left transition flex flex-col space-y-1";
    if (btnS) btnS.className = "p-3.5 rounded-2xl border-2 border-slate-200 bg-white hover:border-slate-300 text-left transition flex flex-col space-y-1";
    panelT?.classList.remove("hidden");
    panelS?.classList.add("hidden");
  } else {
    if (btnS) btnS.className = "p-3.5 rounded-2xl border-2 border-sky-600 bg-sky-50/70 text-left transition flex flex-col space-y-1";
    if (btnT) btnT.className = "p-3.5 rounded-2xl border-2 border-slate-200 bg-white hover:border-slate-300 text-left transition flex flex-col space-y-1";
    panelS?.classList.remove("hidden");
    panelT?.classList.add("hidden");
  }
  safeCreateIcons();
}

function handleTeacherPortalLogin(e) {
  e.preventDefault();
  const errEl = document.getElementById("portal-teacher-error");
  const emailRaw = (document.getElementById("portal-teacher-email-input")?.value || "").trim().toLowerCase();
  const accounts = getAllTeacherAccounts();
  const match = accounts.find(a => a.key === emailRaw || normalizeTeacherEmail(a.profile.email) === emailRaw);

  if (!match) {
    if (errEl) {
      errEl.textContent = "No teacher account found with that Email ID. Click '+ Register New Teacher' to create one.";
      errEl.classList.remove("hidden");
    }
    return;
  }

  if (match.profile.teacherPin) {
    const entered = (document.getElementById("portal-teacher-pin-input")?.value || "").trim();
    if (entered !== match.profile.teacherPin) {
      if (errEl) {
        errEl.textContent = "Incorrect Teacher Passcode / PIN. Please try again.";
        errEl.classList.remove("hidden");
      }
      return;
    }
  }

  // Activate the selected teacher's workspace
  const { db: normalized } = ensureDbIntegrity(JSON.parse(JSON.stringify(match.data)));
  db = normalized;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));

  if (errEl) errEl.classList.add("hidden");
  enterTeacherMode();
}

function handleOnboardLocal(e) {
  e.preventDefault();
  const name = document.getElementById("onboard-name").value.trim();
  const emailInput = document.getElementById("onboard-email");
  const email = normalizeTeacherEmail(emailInput ? emailInput.value : "");
  const school = document.getElementById("onboard-school").value.trim();
  const pin = (document.getElementById("onboard-pin")?.value || "").trim();
  const errEl = document.getElementById("portal-onboard-error");

  if (!name || !school || !email || !email.includes("@")) {
    if (errEl) {
      errEl.textContent = "Please enter your Name, valid Unique Email ID, and School Name.";
      errEl.classList.remove("hidden");
    }
    return;
  }

  const accounts = getAllTeacherAccounts();
  if (accounts.some(a => a.key === email || normalizeTeacherEmail(a.profile.email) === email)) {
    if (errEl) {
      errEl.textContent = "An account with this Email ID already exists. Use 'Sign In' instead.";
      errEl.classList.remove("hidden");
    }
    return;
  }

  // Save current teacher workspace first if one exists, then create fresh workspace for new teacher
  syncActiveDbToTeachersStore(db);
  const freshDb = JSON.parse(JSON.stringify(defaultDb));
  freshDb.profile.fullName = name;
  freshDb.profile.email = email;
  freshDb.profile.schoolName = school;
  freshDb.profile.teacherPin = pin;
  db = freshDb;
  saveDatabase();

  if (e.target && e.target.reset) e.target.reset();
  if (errEl) errEl.classList.add("hidden");
  showToast(`Welcome, ${name}! Teacher account created.`, "success");
  enterTeacherMode();
}

function enterTeacherMode() {
  setSession({ role: 'teacher', teacherEmail: getTeacherAccountKey(db.profile) });
  document.getElementById("auth-portal-overlay")?.classList.add("hidden");
  document.getElementById("student-app-shell")?.classList.add("hidden");
  document.getElementById("teacher-app-shell")?.classList.remove("hidden");
  renderClassSelector();
  switchTab('dashboard');
  safeCreateIcons();
}

function verifyAndFindStudentByCode(rawCode) {
  const code = (rawCode || "").trim().toUpperCase();
  if (!code) return null;

  // 1. Check active local db.students
  const dbMatch = db.students.find(s => (s.uniqueCode || "").trim().toUpperCase() === code);
  if (dbMatch) {
    return { source: 'db', studentId: dbMatch.id, student: dbMatch };
  }

  // 2. Check all saved teacher workspaces on this device
  const accounts = getAllTeacherAccounts();
  for (const acc of accounts) {
    const stu = (acc.data?.students || []).find(s => (s.uniqueCode || "").trim().toUpperCase() === code);
    if (stu) {
      const { db: normalized } = ensureDbIntegrity(JSON.parse(JSON.stringify(acc.data)));
      db = normalized;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
      return { source: 'db', studentId: stu.id, student: stu };
    }
  }

  // 2. Check imported scoped Student Pass
  const pass = getStoredStudentPass();
  if (pass && pass.student && (pass.student.uniqueCode || "").trim().toUpperCase() === code) {
    return { source: 'pass', studentId: pass.student.id, student: pass.student };
  }

  return null;
}

function handleStudentPortalLogin(e) {
  e.preventDefault();
  const input = document.getElementById("portal-student-code-input");
  const errEl = document.getElementById("portal-student-error");
  const code = (input?.value || "").trim().toUpperCase();

  const match = verifyAndFindStudentByCode(code);
  if (!match) {
    if (errEl) {
      errEl.textContent = "No student found with that Unique Number. Check your code or import the Student Pass / Sync from your teacher.";
      errEl.classList.remove("hidden");
    }
    return;
  }

  if (errEl) errEl.classList.add("hidden");
  enterStudentMode(match.studentId, match.source);
}

function enterStudentMode(studentId, source = 'db') {
  setSession({ role: 'student', studentId, source });
  document.getElementById("auth-portal-overlay")?.classList.add("hidden");
  document.getElementById("teacher-app-shell")?.classList.add("hidden");
  document.getElementById("student-app-shell")?.classList.remove("hidden");
  switchStudentTab('dashboard');
  safeCreateIcons();
}

function logoutToPortal() {
  setSession(null);
  showAuthPortal('teacher');
}

function toggleStudentCloudLookup() {
  document.getElementById("portal-student-cloud-box")?.classList.toggle("hidden");
}

function importStudentPortalJson(event, stayInStudentMode = false) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const data = JSON.parse(e.target.result);
      if (data && data.type === "attendmark_student_pass_v2" && data.student) {
        if (!isValidTeacherEmail(data.teacher?.email)) {
          showToast("This Student Pass is from an older account without a Teacher Email ID. Ask your teacher to re-export.", "error");
          return;
        }
        localStorage.setItem(STUDENT_PASS_KEY, JSON.stringify(data));
        const statusEl = document.getElementById("portal-student-data-status");
        if (statusEl) statusEl.textContent = `Student Pass loaded for ${data.student.name}. Enter your Unique No. to verify.`;
        showToast("Student Pass imported! Enter your Unique No. to verify.", "success");
        if (stayInStudentMode) {
          const sess = getSession();
          if (sess && sess.role === 'student') {
            enterStudentMode(data.student.id, 'pass');
          }
        }
      } else if (data && data.classes && data.students) {
        if (!isValidTeacherEmail(data.profile?.email)) {
          showToast("This backup belongs to an account without a Teacher Email ID and cannot be loaded.", "error");
          return;
        }
        const { db: normalized } = ensureDbIntegrity(data);
        db = normalized;
        saveDatabase();
        const statusEl = document.getElementById("portal-student-data-status");
        if (statusEl) statusEl.textContent = `Class data loaded (${db.students.length} students). Enter your Unique No. above.`;
        showToast("Teacher backup loaded! Enter your Unique No. to enter.", "success");
        if (stayInStudentMode) {
          const sess = getSession();
          if (sess && sess.role === 'student') {
            switchStudentTab(currentStudentTab);
          }
        }
      } else {
        showToast("Unrecognized JSON file. Ask your teacher for a Student Pass or Backup JSON.", "error");
      }
    } catch (err) {
      showToast("Failed to read JSON: " + err.message, "error");
    }
  };
  reader.readAsText(file);
}

async function syncForStudentLogin() {
  const proj = (document.getElementById("portal-student-firebase-proj")?.value || "").trim();
  const key = (document.getElementById("portal-student-firebase-key")?.value || "").trim();
  const statusEl = document.getElementById("portal-student-data-status");
  if (!proj) {
    showToast("Enter your Teacher's Firebase Project ID", "error");
    return;
  }
  setStoredFirebaseConfig(proj, key);
  if (statusEl) statusEl.textContent = "Fetching class records...";
  try {
    const url = getFirestoreUrl(proj, "attendmark_sync/main_data", key);
    const resp = await fetch(url, { method: "GET" });
    if (!resp.ok) throw new Error(`Sync failed (${resp.status})`);
    const doc = await resp.json();
    const rawJson = doc.fields?.payloadJson?.stringValue;
    if (!rawJson) throw new Error("No class data found in Firebase");
    const payload = JSON.parse(rawJson);
    ingestSyncPayload(payload);
    if (statusEl) statusEl.textContent = `Synced ${db.students.length} students. Enter your Unique No. above to enter.`;
    showToast("Class data synced! Enter your Unique No. to log in.", "success");
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message;
    showToast(err.message, "error");
  }
}

// ---------------- Student Portal Context & Views (v2.0) ---------------- //

function getStudentPortalContext() {
  const sess = getSession();
  if (!sess || sess.role !== 'student') return null;

  if (sess.source === 'pass') {
    const pass = getStoredStudentPass();
    if (!pass || !pass.student) return null;
    const examList = pass.exams || [];
    const marksArr = (pass.studentMarks || []).map(sm => ({
      examId: sm.examId,
      studentId: pass.student.id,
      marksObtained: sm.marksObtained,
      rank: sm.rank || 1,
      totalStudents: pass.totalStudents || 1
    }));
    const examRanksByExamId = {};
    (pass.studentMarks || []).forEach(sm => {
      examRanksByExamId[sm.examId] = sm.rank || 1;
    });
    return {
      student: pass.student,
      cls: pass.classInfo || { id: pass.student.classId, name: "Class", section: "A", academicYear: "2024-2025" },
      teacher: pass.teacher || { fullName: "Class Teacher", schoolName: "AttendMark Academy", designation: "", phoneE164: "" },
      exams: examList,
      marks: marksArr,
      attendanceByDate: pass.studentAttendance || {},
      notices: pass.notices || [],
      overallRank: pass.overallRank || 1,
      totalStudents: pass.totalStudents || 1,
      examRanksByExamId
    };
  }

  const student = db.students.find(s => s.id === sess.studentId);
  if (!student) return null;
  const cls = db.classes.find(c => c.id === student.classId) || { id: student.classId, name: "Class", section: "A", academicYear: "2024-2025" };
  const classStudents = db.students.filter(s => s.classId === cls.id);
  const exams = db.exams.filter(e => e.classId === cls.id);
  const marks = db.marks.filter(m => m.studentId === student.id);

  // Exam ranks
  const examRanksByExamId = {};
  exams.forEach(ex => {
    const map = getMarksMapForExam(ex.id);
    const sorted = classStudents.map(cs => ({
      id: cs.id,
      score: map[cs.id] !== undefined ? map[cs.id] : 0
    })).sort((a, b) => b.score - a.score);
    const idx = sorted.findIndex(r => r.id === student.id);
    examRanksByExamId[ex.id] = idx >= 0 ? idx + 1 : 1;
  });

  // Overall rank
  const overallTotals = classStudents.map(cs => {
    let sum = 0;
    exams.forEach(ex => {
      const m = db.marks.find(mk => mk.examId === ex.id && mk.studentId === cs.id);
      sum += m ? Number(m.marksObtained) || 0 : 0;
    });
    return { id: cs.id, sum };
  }).sort((a, b) => b.sum - a.sum);
  const overallRank = Math.max(1, overallTotals.findIndex(o => o.id === student.id) + 1);

  // Scoped attendance by date
  const attendanceByDate = {};
  Object.keys(db.attendance || {}).forEach(key => {
    if (key.endsWith(`_${cls.id}`) && db.attendance[key][student.id]) {
      const dateIso = key.split("_")[0];
      attendanceByDate[dateIso] = db.attendance[key][student.id];
    }
  });

  const notices = (db.notices || []).filter(n => !n.classId || n.classId === cls.id);

  return {
    student,
    cls,
    teacher: db.profile,
    exams,
    marks,
    attendanceByDate,
    notices,
    overallRank,
    totalStudents: Math.max(1, classStudents.length),
    examRanksByExamId
  };
}

function switchStudentTab(tabId) {
  currentStudentTab = tabId;
  const tabs = ['dashboard', 'attendance', 'marks', 'notices', 'profile'];
  tabs.forEach(t => {
    const el = document.getElementById(`stu-tab-${t}`);
    const navDesktop = document.getElementById(`stu-nav-${t}`);
    const navMob = document.getElementById(`stu-mob-nav-${t}`);
    if (t === tabId) {
      el?.classList.remove('hidden');
      if (navDesktop) navDesktop.className = "stu-nav-btn w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl font-bold text-sm bg-sky-50 text-sky-700 shadow-sm";
      if (navMob) navMob.className = "flex flex-col items-center py-1 px-2 text-sky-600 font-bold transition";
    } else {
      el?.classList.add('hidden');
      if (navDesktop) navDesktop.className = "stu-nav-btn w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl font-medium text-sm text-slate-600 hover:bg-slate-50 transition";
      if (navMob) navMob.className = "flex flex-col items-center py-1 px-2 text-slate-400 transition";
    }
  });

  renderStudentHeader();
  if (tabId === 'dashboard') renderStudentDashboard();
  if (tabId === 'attendance') renderStudentAttendance();
  if (tabId === 'marks') renderStudentMarks();
  if (tabId === 'notices') renderStudentNotices();
  if (tabId === 'profile') renderStudentProfile();
  safeCreateIcons();
}

function renderStudentHeader() {
  const ctx = getStudentPortalContext();
  if (!ctx) return;
  document.getElementById("stu-header-code").textContent = ctx.student.uniqueCode || "-";
  document.getElementById("stu-header-initial").textContent = (ctx.student.name || "S").charAt(0).toUpperCase();
  document.getElementById("stu-header-name").textContent = ctx.student.name;
  document.getElementById("stu-header-class").textContent = `${ctx.cls.name} (${ctx.cls.section || 'A'})`;
}

function computeStudentMetrics(ctx) {
  const dates = Object.keys(ctx.attendanceByDate).sort().reverse();
  let present = 0, absent = 0, late = 0, excused = 0;
  dates.forEach(d => {
    const st = ctx.attendanceByDate[d];
    if (st === "PRESENT") present++;
    else if (st === "ABSENT") absent++;
    else if (st === "LATE") late++;
    else if (st === "EXCUSED") excused++;
  });
  const totalDays = dates.length;
  const attendedDays = present + late;
  const attPct = totalDays > 0 ? Math.round((attendedDays / totalDays) * 100) : 0;

  let totalMax = 0, totalObtained = 0;
  ctx.exams.forEach(ex => {
    totalMax += Number(ex.maxMarks) || 0;
    const mk = ctx.marks.find(m => m.examId === ex.id);
    totalObtained += mk ? Number(mk.marksObtained) || 0 : 0;
  });
  const overallPct = totalMax > 0 ? (totalObtained / totalMax) * 100 : 0;
  const overallGrade = ctx.exams.length > 0 ? getGrade(overallPct) : "-";

  return { dates, present, absent, late, excused, totalDays, attendedDays, attPct, totalMax, totalObtained, overallPct, overallGrade };
}

function renderStudentDashboard() {
  const ctx = getStudentPortalContext();
  if (!ctx) return;
  const m = computeStudentMetrics(ctx);

  document.getElementById("stu-dash-badge").textContent = `Roll No ${ctx.student.rollNo} • Unique ID ${ctx.student.uniqueCode}`;
  document.getElementById("stu-dash-name").textContent = ctx.student.name;
  document.getElementById("stu-dash-subtitle").textContent = `${ctx.cls.name} (${ctx.cls.section || 'A'}) • ${ctx.teacher.schoolName || 'AttendMark Academy'}`;

  document.getElementById("stu-stat-att-pct").textContent = `${m.attPct}%`;
  document.getElementById("stu-stat-att-count").textContent = `${m.attendedDays} / ${m.totalDays}`;
  document.getElementById("stu-stat-grade").textContent = m.overallGrade === "-" ? "-" : `${m.overallGrade} (${m.overallPct.toFixed(1)}%)`;
  document.getElementById("stu-stat-rank").textContent = ctx.exams.length > 0 ? `#${ctx.overallRank} / ${ctx.totalStudents}` : "-";

  // Recent Attendance
  const attEl = document.getElementById("stu-dash-recent-att");
  if (m.dates.length === 0) {
    attEl.innerHTML = `<p class="text-xs text-slate-400 py-4 text-center">No attendance records yet.</p>`;
  } else {
    attEl.innerHTML = m.dates.slice(0, 5).map(d => {
      const st = ctx.attendanceByDate[d];
      const badge = st === "PRESENT" ? "bg-emerald-100 text-emerald-700" : st === "ABSENT" ? "bg-rose-100 text-rose-700" : st === "LATE" ? "bg-amber-100 text-amber-700" : "bg-purple-100 text-purple-700";
      return `
        <div class="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 text-xs">
          <span class="font-semibold text-slate-700">${escapeHtml(d)}</span>
          <span class="px-2 py-0.5 rounded-full font-bold text-[10px] ${badge}">${escapeHtml(st)}</span>
        </div>
      `;
    }).join("");
  }

  // Recent Notices
  const ntcEl = document.getElementById("stu-dash-recent-notices");
  const sortedNotices = [...ctx.notices].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (sortedNotices.length === 0) {
    ntcEl.innerHTML = `<p class="text-xs text-slate-400 py-4 text-center">No notices from teacher yet.</p>`;
  } else {
    ntcEl.innerHTML = sortedNotices.slice(0, 3).map(n => `
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs space-y-1">
        <div class="flex items-center justify-between">
          <span class="font-bold text-indigo-700">${escapeHtml(n.category || 'NOTICE')}</span>
          <span class="text-[10px] text-slate-400">${escapeHtml(n.date || '')}</span>
        </div>
        <p class="font-bold text-slate-800">${escapeHtml(n.title)}</p>
      </div>
    `).join("");
  }
}

function shiftStudentCalendarMonth(delta) {
  studentCalMonth += delta;
  if (studentCalMonth < 0) {
    studentCalMonth = 11;
    studentCalYear--;
  } else if (studentCalMonth > 11) {
    studentCalMonth = 0;
    studentCalYear++;
  }
  renderStudentAttendance();
}

function renderStudentAttendance() {
  const ctx = getStudentPortalContext();
  if (!ctx) return;
  const m = computeStudentMetrics(ctx);

  document.getElementById("stu-att-present").textContent = m.present;
  document.getElementById("stu-att-absent").textContent = m.absent;
  document.getElementById("stu-att-late").textContent = m.late;
  document.getElementById("stu-att-excused").textContent = m.excused;

  // Calendar render
  const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  document.getElementById("stu-cal-month-label").textContent = `${monthNames[studentCalMonth]} ${studentCalYear}`;

  const calGrid = document.getElementById("stu-att-calendar");
  const daysHeader = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    .map(d => `<div class="py-1 font-bold text-[10px] text-slate-400 uppercase">${d}</div>`).join("");

  const firstDay = new Date(studentCalYear, studentCalMonth, 1).getDay();
  const daysInMonth = new Date(studentCalYear, studentCalMonth + 1, 0).getDate();
  let cells = daysHeader;

  for (let i = 0; i < firstDay; i++) {
    cells += `<div></div>`;
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const mm = String(studentCalMonth + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    const iso = `${studentCalYear}-${mm}-${dd}`;
    const st = ctx.attendanceByDate[iso];
    let cls = "bg-slate-50 text-slate-600 border-slate-100";
    if (st === "PRESENT") cls = "bg-emerald-500 text-white border-emerald-600 font-bold";
    else if (st === "ABSENT") cls = "bg-rose-500 text-white border-rose-600 font-bold";
    else if (st === "LATE") cls = "bg-amber-500 text-white border-amber-600 font-bold";
    else if (st === "EXCUSED") cls = "bg-purple-500 text-white border-purple-600 font-bold";
    cells += `<div class="py-2 rounded-lg border ${cls}" title="${iso}${st ? ': ' + st : ''}">${day}</div>`;
  }
  calGrid.innerHTML = cells;

  // History table
  const tbody = document.getElementById("stu-att-history-tbody");
  if (m.dates.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" class="py-8 text-center text-xs text-slate-400">No attendance logged yet.</td></tr>`;
  } else {
    tbody.innerHTML = m.dates.map(d => {
      const st = ctx.attendanceByDate[d];
      const dayName = new Date(d + "T00:00:00").toLocaleDateString(undefined, { weekday: 'short' });
      const badge = st === "PRESENT" ? "bg-emerald-100 text-emerald-700" : st === "ABSENT" ? "bg-rose-100 text-rose-700" : st === "LATE" ? "bg-amber-100 text-amber-700" : "bg-purple-100 text-purple-700";
      return `
        <tr>
          <td class="py-2.5 px-4 font-mono text-xs font-semibold text-slate-700">${escapeHtml(d)}</td>
          <td class="py-2.5 px-4 text-xs text-slate-500">${escapeHtml(dayName)}</td>
          <td class="py-2.5 px-4 text-right">
            <span class="px-2.5 py-0.5 rounded-full text-xs font-bold ${badge}">${escapeHtml(st)}</span>
          </td>
        </tr>
      `;
    }).join("");
  }
}

function renderStudentMarks() {
  const ctx = getStudentPortalContext();
  if (!ctx) return;
  const m = computeStudentMetrics(ctx);

  document.getElementById("stu-marks-summary-line").textContent = ctx.exams.length > 0
    ? `Total: ${m.totalObtained} / ${m.totalMax} (${m.overallPct.toFixed(1)}%) • Overall Grade: ${m.overallGrade} • Class Rank: #${ctx.overallRank} of ${ctx.totalStudents}`
    : "No exams recorded yet.";

  const tbody = document.getElementById("stu-marks-tbody");
  if (ctx.exams.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-xs text-slate-400">No exam assessments available yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = ctx.exams.map(ex => {
    const entry = ctx.marks.find(mk => mk.examId === ex.id);
    const score = entry ? Number(entry.marksObtained) || 0 : 0;
    const pct = ex.maxMarks > 0 ? (score / ex.maxMarks) * 100 : 0;
    const grade = getGrade(pct);
    const rank = ctx.examRanksByExamId[ex.id] || 1;
    return `
      <tr class="hover:bg-slate-50/60">
        <td class="py-3 px-4 font-bold text-slate-800">${escapeHtml(ex.name)}</td>
        <td class="py-3 px-4 text-xs text-slate-500">${escapeHtml((ex.examType || 'EXAM').replace('_', ' '))} &bull; ${escapeHtml(ex.date || ex.dateIso || 'N/A')}</td>
        <td class="py-3 px-4 text-center font-bold text-slate-900">${score} / ${ex.maxMarks}</td>
        <td class="py-3 px-4 text-center font-bold text-xs ${pct >= 50 ? 'text-indigo-600' : 'text-rose-600'}">${pct.toFixed(1)}%</td>
        <td class="py-3 px-4 text-center"><span class="px-2 py-0.5 rounded-full text-xs font-extrabold bg-indigo-50 text-indigo-700">${grade}</span></td>
        <td class="py-3 px-4 text-center font-mono text-xs font-bold text-slate-600">#${rank}</td>
      </tr>
    `;
  }).join("");
}

function openMyReportCard() {
  const ctx = getStudentPortalContext();
  if (!ctx) return;

  document.getElementById("rep-school-name").textContent = ctx.teacher.schoolName || "AttendMark Academy";
  document.getElementById("rep-academic-year").textContent = `Session: ${ctx.cls.academicYear || "2024-2025"}`;
  document.getElementById("rep-student-name").textContent = ctx.student.name;
  document.getElementById("rep-student-roll").textContent = ctx.student.rollNo;
  document.getElementById("rep-class-name").textContent = `${ctx.cls.name} (${ctx.cls.section || 'Sec A'})`;
  document.getElementById("rep-student-phone").textContent = ctx.student.guardianPhoneE164 || "-";
  document.getElementById("rep-teacher-signature").textContent = ctx.teacher.fullName || "Class Teacher";

  const tbody = document.getElementById("rep-marks-tbody");
  let totalMax = 0, totalObtained = 0;

  if (ctx.exams.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-xs text-slate-400">No exams registered.</td></tr>`;
  } else {
    tbody.innerHTML = ctx.exams.map(ex => {
      const entry = ctx.marks.find(m => m.examId === ex.id);
      const score = entry ? Number(entry.marksObtained) || 0 : 0;
      totalMax += Number(ex.maxMarks) || 0;
      totalObtained += score;
      const pct = ex.maxMarks > 0 ? (score / ex.maxMarks) * 100 : 0;
      const grade = getGrade(pct);
      const passed = pct >= 33.0;
      return `
        <tr>
          <td class="py-2.5 px-3 font-semibold text-slate-800">${escapeHtml(ex.name)}</td>
          <td class="py-2.5 px-3 text-center">${ex.maxMarks}</td>
          <td class="py-2.5 px-3 text-center font-bold">${score}</td>
          <td class="py-2.5 px-3 text-center">${pct.toFixed(1)}%</td>
          <td class="py-2.5 px-3 text-center font-bold">${grade}</td>
          <td class="py-2.5 px-3 text-center font-semibold ${passed ? 'text-emerald-700' : 'text-rose-700'}">${passed ? 'Passed' : 'Needs Work'}</td>
        </tr>
      `;
    }).join("");
  }

  const overallPct = totalMax > 0 ? (totalObtained / totalMax) * 100 : 0;
  document.getElementById("rep-total-max").textContent = totalMax;
  document.getElementById("rep-total-obtained").textContent = totalObtained;
  document.getElementById("rep-total-pct").textContent = `${overallPct.toFixed(1)}%`;
  document.getElementById("rep-total-grade").textContent = getGrade(overallPct);
  document.getElementById("rep-total-status").textContent = overallPct >= 33.0 ? "PASSED" : "NEEDS WORK";

  openModal('printable-report-modal');
}

function setStudentNoticeFilter(cat) {
  studentNoticeFilter = cat;
  ['ALL', 'HOMEWORK', 'EXAM', 'NOTICE'].forEach(c => {
    const btn = document.getElementById(`stu-nf-${c}`);
    if (btn) {
      btn.className = c === cat
        ? "px-3 py-1.5 text-xs font-bold rounded-lg bg-sky-600 text-white"
        : "px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 text-slate-600";
    }
  });
  renderStudentNotices();
}

function renderStudentNotices() {
  const ctx = getStudentPortalContext();
  if (!ctx) return;

  document.getElementById("stu-teacher-name").textContent = ctx.teacher.fullName || "Class Teacher";
  const tEmailEl = document.getElementById("stu-teacher-email");
  if (tEmailEl) tEmailEl.textContent = ctx.teacher.email || "-";
  document.getElementById("stu-teacher-school").textContent = ctx.teacher.schoolName || "AttendMark Academy";
  document.getElementById("stu-teacher-contact").textContent = [ctx.teacher.designation, ctx.teacher.phoneE164].filter(Boolean).join(" • ") || "-";

  const container = document.getElementById("stu-notices-list");
  let list = [...ctx.notices].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (studentNoticeFilter !== 'ALL') {
    list = list.filter(n => (n.category || 'NOTICE') === studentNoticeFilter);
  }

  if (list.length === 0) {
    container.innerHTML = `<div class="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-400">No notices in this category yet.</div>`;
    return;
  }

  container.innerHTML = list.map(n => {
    const badgeColor = n.category === 'HOMEWORK'
      ? 'bg-amber-50 text-amber-700 border-amber-200'
      : n.category === 'EXAM'
      ? 'bg-rose-50 text-rose-700 border-rose-200'
      : 'bg-sky-50 text-sky-700 border-sky-200';
    return `
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-1.5">
        <div class="flex items-center justify-between">
          <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${badgeColor}">${escapeHtml(n.category || 'NOTICE')}</span>
          <span class="text-[11px] text-slate-400">${escapeHtml(n.date || '')}</span>
        </div>
        <h4 class="font-bold text-slate-900 text-sm">${escapeHtml(n.title)}</h4>
        <p class="text-xs text-slate-600 whitespace-pre-line leading-relaxed">${escapeHtml(n.message)}</p>
      </div>
    `;
  }).join("");
}

function renderStudentProfile() {
  const ctx = getStudentPortalContext();
  if (!ctx) return;
  document.getElementById("stu-prof-code").textContent = ctx.student.uniqueCode || "-";
  document.getElementById("stu-prof-name").textContent = ctx.student.name;
  document.getElementById("stu-prof-roll").textContent = ctx.student.rollNo;
  document.getElementById("stu-prof-class").textContent = `${ctx.cls.name} (${ctx.cls.section || 'A'})`;
  document.getElementById("stu-prof-year").textContent = ctx.cls.academicYear || "2024-2025";
  document.getElementById("stu-prof-guardian").textContent = ctx.student.guardianName || "-";
  document.getElementById("stu-prof-phone").textContent = ctx.student.guardianPhoneE164 || "-";
}

async function refreshStudentCloudSync() {
  const stored = getStoredFirebaseConfig();
  if (!stored.projectId) {
    showToast("No Teacher Firebase Project ID configured on this device", "info");
    return;
  }
  try {
    const url = getFirestoreUrl(stored.projectId, "attendmark_sync/main_data", stored.apiKey);
    const resp = await fetch(url, { method: "GET" });
    if (!resp.ok) throw new Error(`Sync failed (${resp.status})`);
    const doc = await resp.json();
    const rawJson = doc.fields?.payloadJson?.stringValue;
    if (!rawJson) throw new Error("No data in cloud sync");
    ingestSyncPayload(JSON.parse(rawJson));
    switchStudentTab(currentStudentTab);
    showToast("Student records refreshed!", "success");
  } catch (err) {
    showToast(err.message, "error");
  }
}

// ---------------- Initialize App on Page Load ---------------- //

window.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    const splash = document.getElementById("splash-screen");
    if (splash) {
      splash.classList.add("opacity-0", "pointer-events-none");
      setTimeout(() => splash.remove(), 700);
    }

    purgeAccountsWithoutEmail();
    const sess = getSession();
    if (sess && sess.role === 'teacher' && (db.profile.fullName || "").trim() && isValidTeacherEmail(db.profile.email)) {
      enterTeacherMode();
    } else if (sess && sess.role === 'student' && sess.studentId) {
      const ctx = getStudentPortalContext();
      if (ctx) {
        enterStudentMode(sess.studentId, sess.source || 'db');
      } else {
        showAuthPortal('student');
      }
    } else {
      showAuthPortal('teacher');
    }
  }, 1500);
});
