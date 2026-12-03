package com.example.features.studentportal

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ExitToApp
import androidx.compose.material.icons.filled.Assignment
import androidx.compose.material.icons.filled.Badge
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Campaign
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.FileOpen
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.School
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.surfaceColorAtElevation
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.core.database.entity.ClassRoomEntity
import com.example.core.database.entity.ExamEntity
import com.example.core.database.entity.NoticeEntity
import com.example.core.database.entity.StudentEntity
import com.example.core.datastore.TeacherProfile
import com.example.core.repository.AttendMarkRepository
import com.example.core.sync.SyncPayload
import com.example.core.sync.SyncResult
import com.example.core.util.ExportHelper
import com.example.core.util.GradeCalculator
import com.example.core.util.PdfReportGenerator
import com.example.core.util.StudentPassHelper
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import kotlinx.coroutines.launch
import java.util.Calendar
import java.util.Locale

private enum class StudentTab(val label: String, val icon: ImageVector) {
    HOME("Home", Icons.Default.Home),
    ATTENDANCE("Attend", Icons.Default.CalendarMonth),
    MARKS("Marks", Icons.Default.Assignment),
    NOTICES("Notices", Icons.Default.Campaign),
    PROFILE("Profile", Icons.Default.Badge)
}

private data class StudentPortalUiState(
    val student: StudentEntity,
    val classInfo: ClassRoomEntity,
    val teacher: TeacherProfile,
    val exams: List<ExamEntity>,
    val scoresByExamId: Map<String, Double>,
    val rankByExamId: Map<String, Int>,
    val overallRank: Int,
    val totalStudents: Int,
    val attendanceByDate: Map<String, String>,
    val notices: List<NoticeEntity>
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StudentPortalScreen(
    repository: AttendMarkRepository,
    studentId: String,
    source: String,
    onSwitchMode: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    val snackbarHostState = remember { SnackbarHostState() }

    var activeTab by remember { mutableStateOf(StudentTab.HOME) }
    var currentSource by remember { mutableStateOf(source) }
    var currentStudentId by remember { mutableStateOf(studentId) }

    val profile by repository.profileFlow.collectAsState(initial = TeacherProfile())
    val storedPassJson by repository.studentPassJsonFlow.collectAsState(initial = "")
    val storedProjId by repository.firebaseProjectIdFlow.collectAsState(initial = "")
    val storedApiKey by repository.firebaseApiKeyFlow.collectAsState(initial = "")

    var dbStudent by remember { mutableStateOf<StudentEntity?>(null) }
    var dbClass by remember { mutableStateOf<ClassRoomEntity?>(null) }
    var dbClassStudents by remember { mutableStateOf<List<StudentEntity>>(emptyList()) }
    var dbClassMarks by remember { mutableStateOf<List<com.example.core.database.entity.MarkEntryEntity>>(emptyList()) }

    LaunchedEffect(currentStudentId, currentSource) {
        if (currentSource == "db") {
            val s = repository.getStudentById(currentStudentId)
            dbStudent = s
            if (s != null) {
                dbClass = repository.getClassById(s.classId)
                dbClassStudents = repository.getStudentsForClassSync(s.classId)
                dbClassMarks = repository.getAllMarksForClassSync(s.classId)
            }
        }
    }

    val dbAttendance by (if (currentSource == "db") repository.getAttendanceForStudent(currentStudentId) else kotlinx.coroutines.flow.flowOf(emptyList()))
        .collectAsState(initial = emptyList())
    val dbExams by (if (currentSource == "db" && dbStudent != null) repository.getExamsForClass(dbStudent!!.classId) else kotlinx.coroutines.flow.flowOf(emptyList()))
        .collectAsState(initial = emptyList())
    val dbNotices by (if (currentSource == "db" && dbStudent != null) repository.getNoticesForClass(dbStudent!!.classId) else kotlinx.coroutines.flow.flowOf(emptyList()))
        .collectAsState(initial = emptyList())

    val portalState: StudentPortalUiState? = remember(
        currentSource,
        storedPassJson,
        dbStudent,
        dbClass,
        dbClassStudents,
        dbClassMarks,
        dbAttendance,
        dbExams,
        dbNotices,
        profile
    ) {
        if (currentSource == "pass") {
            val parsed = StudentPassHelper.parseStudentPassJson(storedPassJson) ?: return@remember null
            StudentPortalUiState(
                student = parsed.student,
                classInfo = parsed.classInfo,
                teacher = parsed.teacher,
                exams = parsed.exams,
                scoresByExamId = parsed.studentMarks.associate { it.examId to it.marksObtained },
                rankByExamId = parsed.studentMarks.associate { it.examId to it.rank },
                overallRank = parsed.overallRank,
                totalStudents = parsed.totalStudents,
                attendanceByDate = parsed.attendanceByDate,
                notices = parsed.notices
            )
        } else {
            val s = dbStudent ?: return@remember null
            val cls = dbClass ?: ClassRoomEntity(
                id = s.classId,
                name = "Class",
                subject = "",
                section = "A",
                academicYear = "2024-2025"
            )
            val marksLookup = dbClassMarks.associateBy { "${it.examId}_${it.studentId}" }
            val myScores = dbExams.associate { ex ->
                ex.id to (marksLookup["${ex.id}_${s.id}"]?.marksObtained ?: 0.0)
            }
            val examRanks = dbExams.associate { ex ->
                val sorted = dbClassStudents.map { cs ->
                    cs.id to (marksLookup["${ex.id}_${cs.id}"]?.marksObtained ?: 0.0)
                }.sortedByDescending { it.second }
                val rank = (sorted.indexOfFirst { it.first == s.id }.takeIf { it >= 0 } ?: 0) + 1
                ex.id to rank
            }
            val overallSorted = dbClassStudents.map { cs ->
                val sum = dbExams.sumOf { ex -> marksLookup["${ex.id}_${cs.id}"]?.marksObtained ?: 0.0 }
                cs.id to sum
            }.sortedByDescending { it.second }
            val overallRank = (overallSorted.indexOfFirst { it.first == s.id }.takeIf { it >= 0 } ?: 0) + 1

            StudentPortalUiState(
                student = s,
                classInfo = cls,
                teacher = profile,
                exams = dbExams,
                scoresByExamId = myScores,
                rankByExamId = examRanks,
                overallRank = overallRank,
                totalStudents = dbClassStudents.size.coerceAtLeast(1),
                attendanceByDate = dbAttendance.associate { it.dateIso to it.status },
                notices = dbNotices
            )
        }
    }

    val passImportLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            scope.launch {
                try {
                    val raw = context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() } ?: ""
                    val parsedPass = StudentPassHelper.parseStudentPassJson(raw)
                    if (parsedPass != null) {
                        repository.saveStudentPassJson(raw)
                        currentSource = "pass"
                        currentStudentId = parsedPass.student.id
                        snackbarHostState.showSnackbar("Student Pass updated for ${parsedPass.student.name}")
                    } else {
                        val moshi = Moshi.Builder().add(KotlinJsonAdapterFactory()).build()
                        val payload = moshi.adapter(SyncPayload::class.java).fromJson(raw)
                        if (payload != null && payload.classes.isNotEmpty()) {
                            repository.syncManager.importPayload(payload)
                            val updatedStudent = repository.findStudentByUniqueCode(portalState?.student?.uniqueCode ?: "")
                            if (updatedStudent != null) {
                                currentSource = "db"
                                currentStudentId = updatedStudent.id
                                dbStudent = updatedStudent
                                dbClass = repository.getClassById(updatedStudent.classId)
                                dbClassStudents = repository.getStudentsForClassSync(updatedStudent.classId)
                                dbClassMarks = repository.getAllMarksForClassSync(updatedStudent.classId)
                            }
                            snackbarHostState.showSnackbar("Records updated from teacher backup")
                        } else {
                            snackbarHostState.showSnackbar("Unrecognized JSON file")
                        }
                    }
                } catch (e: Exception) {
                    snackbarHostState.showSnackbar("Import failed: ${e.localizedMessage}")
                }
            }
        }
    }

    fun generateAndSharePdf(state: StudentPortalUiState) {
        val scores = state.exams.map { ex ->
            val obtained = state.scoresByExamId[ex.id] ?: 0.0
            PdfReportGenerator.SubjectScore(
                subjectOrExamName = ex.name,
                maxMarks = ex.maxMarks,
                marksObtained = obtained
            )
        }
        val file = PdfReportGenerator.generateConsolidatedReportCard(
            context = context,
            studentName = state.student.name,
            rollNo = state.student.rollNo,
            className = "${state.classInfo.name} (${state.classInfo.section})",
            academicYear = state.classInfo.academicYear,
            scores = scores,
            teacherName = state.teacher.fullName.ifBlank { "Class Teacher" },
            schoolName = state.teacher.schoolName.ifBlank { "AttendMark Academy" }
        )
        if (file != null) {
            ExportHelper.shareFile(context, file, "application/pdf", "${state.student.name} Report Card")
        } else {
            scope.launch { snackbarHostState.showSnackbar("Could not generate PDF report card") }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Student Portal", fontWeight = FontWeight.ExtraBold)
                        Spacer(modifier = Modifier.width(8.dp))
                        Surface(
                            color = Color(0xFFE0F2FE),
                            shape = RoundedCornerShape(999.dp)
                        ) {
                            Text(
                                text = portalState?.student?.uniqueCode ?: "v2.0",
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Bold,
                                fontSize = 11.sp,
                                color = Color(0xFF0369A1)
                            )
                        }
                    }
                },
                actions = {
                    IconButton(onClick = onSwitchMode) {
                        Icon(Icons.AutoMirrored.Filled.ExitToApp, contentDescription = "Switch Mode")
                    }
                }
            )
        },
        snackbarHost = { SnackbarHost(snackbarHostState) },
        bottomBar = {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(start = 16.dp, end = 16.dp, bottom = 12.dp, top = 4.dp)
            ) {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(64.dp)
                        .shadow(10.dp, RoundedCornerShape(20.dp)),
                    shape = RoundedCornerShape(20.dp),
                    color = MaterialTheme.colorScheme.surfaceColorAtElevation(4.dp)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(horizontal = 4.dp),
                        horizontalArrangement = Arrangement.SpaceEvenly,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        StudentTab.values().forEach { tab ->
                            val selected = activeTab == tab
                            Column(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(14.dp))
                                    .clickable { activeTab = tab }
                                    .padding(vertical = 4.dp),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(if (selected) Color(0xFFE0F2FE) else Color.Transparent)
                                        .padding(horizontal = 12.dp, vertical = 3.dp)
                                ) {
                                    Icon(
                                        imageVector = tab.icon,
                                        contentDescription = tab.label,
                                        modifier = Modifier.size(20.dp),
                                        tint = if (selected) Color(0xFF0284C7) else MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                }
                                Text(
                                    text = tab.label,
                                    fontSize = 11.sp,
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                    color = if (selected) Color(0xFF0284C7) else MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
            }
        }
    ) { padding ->
        if (portalState == null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Student record not available", fontWeight = FontWeight.Bold)
                    Spacer(modifier = Modifier.height(8.dp))
                    Button(onClick = onSwitchMode) { Text("Back to Mode Selection") }
                }
            }
            return@Scaffold
        }

        val state = portalState
        val sortedDates = remember(state.attendanceByDate) { state.attendanceByDate.keys.sortedDescending() }
        val presentCount = remember(state.attendanceByDate) { state.attendanceByDate.values.count { it == "PRESENT" } }
        val absentCount = remember(state.attendanceByDate) { state.attendanceByDate.values.count { it == "ABSENT" } }
        val lateCount = remember(state.attendanceByDate) { state.attendanceByDate.values.count { it == "LATE" } }
        val excusedCount = remember(state.attendanceByDate) { state.attendanceByDate.values.count { it == "EXCUSED" || it == "LEAVE" } }
        val totalDays = state.attendanceByDate.size
        val attendedDays = presentCount + lateCount
        val attPct = if (totalDays > 0) ((attendedDays * 100.0) / totalDays).toInt() else 0

        val totalMax = remember(state.exams) { state.exams.sumOf { it.maxMarks } }
        val totalObtained = remember(state.exams, state.scoresByExamId) {
            state.exams.sumOf { state.scoresByExamId[it.id] ?: 0.0 }
        }
        val overallPct = if (totalMax > 0) (totalObtained / totalMax) * 100.0 else 0.0
        val overallGrade = if (state.exams.isNotEmpty() && totalMax > 0) {
            GradeCalculator.calculateGrade(totalObtained, totalMax).grade
        } else "-"

        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(16.dp)
        ) {
            when (activeTab) {
                StudentTab.HOME -> {
                    // Welcome Banner
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(20.dp))
                            .background(
                                Brush.horizontalGradient(
                                    listOf(Color(0xFF0369A1), Color(0xFF4338CA))
                                )
                            )
                            .padding(20.dp)
                    ) {
                        Column {
                            Text(
                                text = "Roll ${state.student.rollNo} • ${state.student.uniqueCode}",
                                color = Color(0xFFBAE6FD),
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold
                            )
                            Spacer(modifier = Modifier.height(6.dp))
                            Text(
                                text = "Hello, ${state.student.name}",
                                color = Color.White,
                                style = MaterialTheme.typography.headlineSmall,
                                fontWeight = FontWeight.ExtraBold
                            )
                            Text(
                                text = "${state.classInfo.name} (${state.classInfo.section}) • ${state.teacher.schoolName.ifBlank { "AttendMark Academy" }}",
                                color = Color.White.copy(alpha = 0.85f),
                                style = MaterialTheme.typography.bodySmall
                            )
                            Spacer(modifier = Modifier.height(14.dp))
                            Button(
                                onClick = { generateAndSharePdf(state) },
                                colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = Color(0xFF3730A3)),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                Icon(Icons.Default.PictureAsPdf, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(6.dp))
                                Text("My Report Card (PDF)", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        StatCard("Attendance", "$attPct%", Color(0xFF16A34A), Modifier.weight(1f))
                        StatCard("Classes Attended", "$attendedDays / $totalDays", MaterialTheme.colorScheme.primary, Modifier.weight(1f))
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        StatCard(
                            "Overall Grade",
                            if (overallGrade == "-") "-" else "$overallGrade (${String.format(Locale.US, "%.1f", overallPct)}%)",
                            Color(0xFF4F46E5),
                            Modifier.weight(1f)
                        )
                        StatCard(
                            "Class Rank",
                            if (state.exams.isNotEmpty()) "#${state.overallRank} / ${state.totalStudents}" else "-",
                            Color(0xFFD97706),
                            Modifier.weight(1f)
                        )
                    }

                    Spacer(modifier = Modifier.height(16.dp))
                    Text("Recent Attendance", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Spacer(modifier = Modifier.height(8.dp))
                    if (sortedDates.isEmpty()) {
                        Text("No attendance records yet.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        sortedDates.take(5).forEach { date ->
                            AttendanceRowCard(date = date, status = state.attendanceByDate[date] ?: "")
                            Spacer(modifier = Modifier.height(6.dp))
                        }
                    }

                    Spacer(modifier = Modifier.height(14.dp))
                    Text("Latest Notices", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Spacer(modifier = Modifier.height(8.dp))
                    if (state.notices.isEmpty()) {
                        Text("No notices posted by your teacher yet.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        state.notices.take(3).forEach { n ->
                            StudentNoticeCard(n)
                            Spacer(modifier = Modifier.height(8.dp))
                        }
                    }
                }

                StudentTab.ATTENDANCE -> {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        MiniCountChip("Present", presentCount, Color(0xFF16A34A), Modifier.weight(1f))
                        MiniCountChip("Absent", absentCount, Color(0xFFDC2626), Modifier.weight(1f))
                        MiniCountChip("Late", lateCount, Color(0xFFD97706), Modifier.weight(1f))
                        MiniCountChip("Excused", excusedCount, Color(0xFF7C3AED), Modifier.weight(1f))
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    val now = remember { Calendar.getInstance() }
                    var calYear by remember { mutableIntStateOf(now.get(Calendar.YEAR)) }
                    var calMonth by remember { mutableIntStateOf(now.get(Calendar.MONTH)) }

                    StudentAttendanceCalendar(
                        year = calYear,
                        month = calMonth,
                        attendanceByDate = state.attendanceByDate,
                        onPrevMonth = {
                            if (calMonth == 0) {
                                calMonth = 11
                                calYear--
                            } else {
                                calMonth--
                            }
                        },
                        onNextMonth = {
                            if (calMonth == 11) {
                                calMonth = 0
                                calYear++
                            } else {
                                calMonth++
                            }
                        }
                    )

                    Spacer(modifier = Modifier.height(16.dp))
                    Text("Attendance History", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Spacer(modifier = Modifier.height(8.dp))
                    if (sortedDates.isEmpty()) {
                        Text("No attendance logged yet.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        sortedDates.forEach { date ->
                            AttendanceRowCard(date = date, status = state.attendanceByDate[date] ?: "")
                            Spacer(modifier = Modifier.height(6.dp))
                        }
                    }
                }

                StudentTab.MARKS -> {
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(16.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.4f))
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Text("Cumulative Performance", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = if (state.exams.isEmpty()) "No exams recorded yet."
                                else "Total: ${String.format(Locale.US, "%.1f", totalObtained)} / ${String.format(Locale.US, "%.1f", totalMax)} (${String.format(Locale.US, "%.1f", overallPct)}%) • Grade: $overallGrade • Rank: #${state.overallRank}",
                                style = MaterialTheme.typography.bodySmall
                            )
                            Spacer(modifier = Modifier.height(12.dp))
                            Button(
                                onClick = { generateAndSharePdf(state) },
                                shape = RoundedCornerShape(10.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Icon(Icons.Default.PictureAsPdf, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(modifier = Modifier.width(8.dp))
                                Text("Download / Share Report Card PDF")
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(16.dp))
                    Text("Subject & Exam Results", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Spacer(modifier = Modifier.height(8.dp))

                    if (state.exams.isEmpty()) {
                        Text("No exams available yet.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        state.exams.forEach { ex ->
                            val score = state.scoresByExamId[ex.id] ?: 0.0
                            val pct = if (ex.maxMarks > 0) (score / ex.maxMarks) * 100.0 else 0.0
                            val grade = GradeCalculator.calculateGrade(score, ex.maxMarks).grade
                            val rank = state.rankByExamId[ex.id] ?: 1

                            Card(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(bottom = 8.dp),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Row(
                                    modifier = Modifier.padding(14.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(ex.name, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
                                        Text(
                                            text = "${ex.examType.replace("_", " ")} • ${ex.dateIso}",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }
                                    Column(horizontalAlignment = Alignment.End) {
                                        Text(
                                            text = "${String.format(Locale.US, "%.1f", score)} / ${String.format(Locale.US, "%.0f", ex.maxMarks)}",
                                            fontWeight = FontWeight.ExtraBold,
                                            style = MaterialTheme.typography.titleSmall
                                        )
                                        Text(
                                            text = "${String.format(Locale.US, "%.1f", pct)}% • Grade $grade • #$rank",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.primary
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                StudentTab.NOTICES -> {
                    var filter by remember { mutableStateOf("ALL") }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("ALL", "HOMEWORK", "EXAM", "NOTICE").forEach { cat ->
                            FilterChip(
                                selected = filter == cat,
                                onClick = { filter = cat },
                                label = { Text(cat, fontSize = 11.sp) }
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(10.dp))
                    val filteredNotices = if (filter == "ALL") state.notices else state.notices.filter { it.category == filter }
                    if (filteredNotices.isEmpty()) {
                        Text("No notices in this category.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else {
                        filteredNotices.forEach { n ->
                            StudentNoticeCard(n)
                            Spacer(modifier = Modifier.height(8.dp))
                        }
                    }

                    Spacer(modifier = Modifier.height(16.dp))
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(14.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Text("Class Teacher & School Info", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
                            Spacer(modifier = Modifier.height(6.dp))
                            Text("Teacher: ${state.teacher.fullName.ifBlank { "Class Teacher" }}", style = MaterialTheme.typography.bodySmall)
                            if (state.teacher.email.isNotBlank()) {
                                Text("Email ID: ${state.teacher.email}", style = MaterialTheme.typography.bodySmall)
                            }
                            Text("School: ${state.teacher.schoolName.ifBlank { "AttendMark Academy" }}", style = MaterialTheme.typography.bodySmall)
                            if (state.teacher.designation.isNotBlank()) {
                                Text("Department: ${state.teacher.designation}", style = MaterialTheme.typography.bodySmall)
                            }
                            if (state.teacher.phoneE164.isNotBlank()) {
                                Text("Phone: ${state.teacher.phoneE164}", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }

                StudentTab.PROFILE -> {
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(16.dp)
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Student Identity (Read-Only)", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                                Icon(Icons.Default.School, contentDescription = null, tint = Color(0xFF0284C7))
                            }
                            Spacer(modifier = Modifier.height(12.dp))

                            Surface(
                                color = Color(0xFFE0F2FE),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text("Unique Access Number", fontSize = 11.sp, color = Color(0xFF0369A1))
                                        Text(
                                            text = state.student.uniqueCode.ifBlank { "-" },
                                            fontFamily = FontFamily.Monospace,
                                            fontWeight = FontWeight.ExtraBold,
                                            fontSize = 18.sp,
                                            color = Color(0xFF0C4A6E)
                                        )
                                    }
                                    IconButton(onClick = {
                                        clipboard.setText(AnnotatedString(state.student.uniqueCode))
                                        scope.launch { snackbarHostState.showSnackbar("Unique No. copied!") }
                                    }) {
                                        Icon(Icons.Default.ContentCopy, contentDescription = "Copy", tint = Color(0xFF0369A1))
                                    }
                                }
                            }

                            Spacer(modifier = Modifier.height(12.dp))
                            ProfileFieldRow("Full Name", state.student.name)
                            ProfileFieldRow("Roll Number", state.student.rollNo)
                            ProfileFieldRow("Class & Section", "${state.classInfo.name} (${state.classInfo.section})")
                            ProfileFieldRow("Academic Year", state.classInfo.academicYear)
                            ProfileFieldRow("Guardian", state.student.guardianName.ifBlank { "-" })
                            ProfileFieldRow("Guardian Phone", state.student.guardianPhoneE164.ifBlank { "-" })
                        }
                    }

                    Spacer(modifier = Modifier.height(16.dp))

                    OutlinedButton(
                        onClick = { passImportLauncher.launch(arrayOf("application/json", "*/*")) },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.FileOpen, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Import Updated Student Pass (.json)")
                    }

                    Spacer(modifier = Modifier.height(8.dp))

                    OutlinedButton(
                        onClick = {
                            if (storedProjId.isBlank()) {
                                scope.launch { snackbarHostState.showSnackbar("No Teacher Firebase ID configured on this device") }
                            } else {
                                scope.launch {
                                    when (val res = repository.syncPullFirebase(storedProjId, storedApiKey)) {
                                        is SyncResult.Success -> {
                                            val updated = repository.findStudentByUniqueCode(state.student.uniqueCode)
                                            if (updated != null) {
                                                currentSource = "db"
                                                currentStudentId = updated.id
                                                dbStudent = updated
                                                dbClass = repository.getClassById(updated.classId)
                                                dbClassStudents = repository.getStudentsForClassSync(updated.classId)
                                                dbClassMarks = repository.getAllMarksForClassSync(updated.classId)
                                            }
                                            snackbarHostState.showSnackbar("Records refreshed!")
                                        }
                                        is SyncResult.Error -> snackbarHostState.showSnackbar(res.message)
                                    }
                                }
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Refresh from Cloud Sync")
                    }

                    Spacer(modifier = Modifier.height(14.dp))

                    Button(
                        onClick = onSwitchMode,
                        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.secondary),
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.AutoMirrored.Filled.ExitToApp, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Log Out / Switch Mode")
                    }
                }
            }
            Spacer(modifier = Modifier.height(16.dp))
        }
    }
}

@Composable
private fun StatCard(label: String, value: String, color: Color, modifier: Modifier = Modifier) {
    Card(
        modifier = modifier,
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f))
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(modifier = Modifier.height(4.dp))
            Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold, color = color)
        }
    }
}

@Composable
private fun MiniCountChip(label: String, count: Int, color: Color, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        color = color.copy(alpha = 0.1f),
        shape = RoundedCornerShape(12.dp)
    ) {
        Column(
            modifier = Modifier.padding(vertical = 10.dp, horizontal = 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(label, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = color)
            Text(count.toString(), fontSize = 18.sp, fontWeight = FontWeight.ExtraBold, color = color)
        }
    }
}

@Composable
private fun AttendanceRowCard(date: String, status: String) {
    val badgeColor = when (status) {
        "PRESENT" -> Color(0xFF16A34A)
        "ABSENT" -> Color(0xFFDC2626)
        "LATE" -> Color(0xFFD97706)
        else -> Color(0xFF7C3AED)
    }
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f))
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(date, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
            Surface(color = badgeColor.copy(alpha = 0.14f), shape = RoundedCornerShape(999.dp)) {
                Text(
                    text = status,
                    color = badgeColor,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp)
                )
            }
        }
    }
}

@Composable
private fun StudentNoticeCard(notice: NoticeEntity) {
    val badgeColor = when (notice.category) {
        "HOMEWORK" -> Color(0xFFD97706)
        "EXAM" -> Color(0xFFDC2626)
        else -> Color(0xFF0284C7)
    }
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f))
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(color = badgeColor.copy(alpha = 0.14f), shape = RoundedCornerShape(999.dp)) {
                    Text(
                        text = notice.category,
                        color = badgeColor,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                    )
                }
                Text(notice.dateIso, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Spacer(modifier = Modifier.height(6.dp))
            Text(notice.title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
            Spacer(modifier = Modifier.height(4.dp))
            Text(notice.message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun StudentAttendanceCalendar(
    year: Int,
    month: Int,
    attendanceByDate: Map<String, String>,
    onPrevMonth: () -> Unit,
    onNextMonth: () -> Unit
) {
    val monthNames = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
    val cal = remember(year, month) {
        Calendar.getInstance().apply {
            set(Calendar.YEAR, year)
            set(Calendar.MONTH, month)
            set(Calendar.DAY_OF_MONTH, 1)
        }
    }
    val firstDayOffset = cal.get(Calendar.DAY_OF_WEEK) - 1
    val daysInMonth = cal.getActualMaximum(Calendar.DAY_OF_MONTH)

    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Monthly Calendar", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleSmall)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onPrevMonth, modifier = Modifier.size(32.dp)) {
                        Icon(Icons.Default.ChevronLeft, contentDescription = "Prev")
                    }
                    Text("${monthNames[month]} $year", fontWeight = FontWeight.Bold, fontSize = 13.sp)
                    IconButton(onClick = onNextMonth, modifier = Modifier.size(32.dp)) {
                        Icon(Icons.Default.ChevronRight, contentDescription = "Next")
                    }
                }
            }
            Spacer(modifier = Modifier.height(8.dp))
            Row(modifier = Modifier.fillMaxWidth()) {
                listOf("S", "M", "T", "W", "T", "F", "S").forEach { d ->
                    Text(
                        text = d,
                        modifier = Modifier.weight(1f),
                        textAlign = TextAlign.Center,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            Spacer(modifier = Modifier.height(6.dp))

            val totalCells = firstDayOffset + daysInMonth
            val rows = (totalCells + 6) / 7
            for (r in 0 until rows) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (c in 0 until 7) {
                        val idx = r * 7 + c
                        val dayNum = idx - firstDayOffset + 1
                        if (dayNum in 1..daysInMonth) {
                            val iso = String.format(Locale.US, "%04d-%02d-%02d", year, month + 1, dayNum)
                            val st = attendanceByDate[iso]
                            val bg = when (st) {
                                "PRESENT" -> Color(0xFF16A34A)
                                "ABSENT" -> Color(0xFFDC2626)
                                "LATE" -> Color(0xFFD97706)
                                "EXCUSED", "LEAVE" -> Color(0xFF7C3AED)
                                else -> MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)
                            }
                            val fg = if (st != null) Color.White else MaterialTheme.colorScheme.onSurface
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .padding(vertical = 2.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(bg)
                                    .padding(vertical = 6.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(dayNum.toString(), color = fg, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                        } else {
                            Spacer(modifier = Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ProfileFieldRow(label: String, value: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
    }
}
