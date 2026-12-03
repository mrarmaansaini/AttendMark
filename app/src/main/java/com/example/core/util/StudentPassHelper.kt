package com.example.core.util

import android.content.Context
import com.example.core.database.entity.AttendanceRecordEntity
import com.example.core.database.entity.ClassRoomEntity
import com.example.core.database.entity.ExamEntity
import com.example.core.database.entity.MarkEntryEntity
import com.example.core.database.entity.NoticeEntity
import com.example.core.database.entity.StudentEntity
import com.example.core.datastore.TeacherProfile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.SecureRandom

data class StudentPassExamMark(
    val examId: String,
    val marksObtained: Double,
    val rank: Int,
    val totalStudents: Int
)

data class StudentPassData(
    val teacher: TeacherProfile,
    val classInfo: ClassRoomEntity,
    val student: StudentEntity,
    val exams: List<ExamEntity>,
    val studentMarks: List<StudentPassExamMark>,
    val overallRank: Int,
    val totalStudents: Int,
    val attendanceByDate: Map<String, String>,
    val notices: List<NoticeEntity>
)

object StudentPassHelper {
    private const val CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    private val random = SecureRandom()

    fun generateUniqueCode(existingCodes: Set<String> = emptySet()): String {
        val upperExisting = existingCodes.map { it.trim().uppercase() }.toSet()
        repeat(50) {
            val sb = StringBuilder("AM-")
            repeat(6) {
                sb.append(CODE_CHARS[random.nextInt(CODE_CHARS.length)])
            }
            val candidate = sb.toString()
            if (candidate !in upperExisting) return candidate
        }
        return "AM-${System.currentTimeMillis().toString().takeLast(6)}"
    }

    /**
     * Creates a scoped JSON pass file compatible with AttendMark Web/Desktop & Android v2.0.
     */
    fun createStudentPassFile(
        context: Context,
        teacher: TeacherProfile,
        classInfo: ClassRoomEntity,
        student: StudentEntity,
        classStudents: List<StudentEntity>,
        classExams: List<ExamEntity>,
        classMarks: List<MarkEntryEntity>,
        studentAttendance: List<AttendanceRecordEntity>,
        classNotices: List<NoticeEntity>
    ): File {
        val marksByExamAndStudent = classMarks.associateBy { "${it.examId}_${it.studentId}" }

        val studentMarksJson = JSONArray()
        classExams.forEach { exam ->
            val ranked = classStudents.map { cs ->
                val score = marksByExamAndStudent["${exam.id}_${cs.id}"]?.marksObtained ?: 0.0
                cs.id to score
            }.sortedByDescending { it.second }
            val rank = (ranked.indexOfFirst { it.first == student.id }.takeIf { it >= 0 } ?: 0) + 1
            val myScore = marksByExamAndStudent["${exam.id}_${student.id}"]?.marksObtained ?: 0.0

            studentMarksJson.put(JSONObject().apply {
                put("examId", exam.id)
                put("marksObtained", myScore)
                put("rank", rank)
                put("totalStudents", classStudents.size.coerceAtLeast(1))
            })
        }

        val overallRanked = classStudents.map { cs ->
            val sum = classExams.sumOf { ex ->
                marksByExamAndStudent["${ex.id}_${cs.id}"]?.marksObtained ?: 0.0
            }
            cs.id to sum
        }.sortedByDescending { it.second }
        val overallRank = (overallRanked.indexOfFirst { it.first == student.id }.takeIf { it >= 0 } ?: 0) + 1

        val examsJson = JSONArray()
        classExams.forEach { ex ->
            examsJson.put(JSONObject().apply {
                put("id", ex.id)
                put("classId", ex.classId)
                put("name", ex.name)
                put("examType", ex.examType)
                put("maxMarks", ex.maxMarks)
                put("date", ex.dateIso)
                put("dateIso", ex.dateIso)
            })
        }

        val attJson = JSONObject()
        studentAttendance.forEach { rec ->
            attJson.put(rec.dateIso, rec.status)
        }

        val noticesJson = JSONArray()
        classNotices.forEach { n ->
            noticesJson.put(JSONObject().apply {
                put("id", n.id)
                put("classId", n.classId)
                put("category", n.category)
                put("title", n.title)
                put("message", n.message)
                put("date", n.dateIso)
                put("dateIso", n.dateIso)
                put("authorName", n.authorName)
                put("createdAt", n.createdAt)
            })
        }

        val root = JSONObject().apply {
            put("type", "attendmark_student_pass_v2")
            put("exportedAt", System.currentTimeMillis())
            put("teacher", JSONObject().apply {
                put("fullName", teacher.fullName.ifBlank { "Class Teacher" })
                put("email", teacher.email)
                put("schoolName", teacher.schoolName.ifBlank { "AttendMark Academy" })
                put("designation", teacher.designation)
                put("phoneE164", teacher.phoneE164)
            })
            put("classInfo", JSONObject().apply {
                put("id", classInfo.id)
                put("name", classInfo.name)
                put("subject", classInfo.subject)
                put("section", classInfo.section)
                put("academicYear", classInfo.academicYear)
            })
            put("student", JSONObject().apply {
                put("id", student.id)
                put("classId", student.classId)
                put("name", student.name)
                put("rollNo", student.rollNo)
                put("uniqueCode", student.uniqueCode)
                put("guardianName", student.guardianName)
                put("guardianPhoneE164", student.guardianPhoneE164)
                put("notes", student.notes)
            })
            put("exams", examsJson)
            put("studentMarks", studentMarksJson)
            put("overallRank", overallRank)
            put("totalStudents", classStudents.size.coerceAtLeast(1))
            put("studentAttendance", attJson)
            put("notices", noticesJson)
        }

        val dir = File(context.cacheDir, "passes")
        if (!dir.exists()) dir.mkdirs()
        val safeName = student.name.replace(Regex("[^A-Za-z0-9_-]"), "_")
        val file = File(dir, "student_pass_${safeName}_${student.uniqueCode}.json")
        file.writeText(root.toString(2))
        return file
    }

    fun parseStudentPassJson(rawJson: String): StudentPassData? {
        return try {
            val root = JSONObject(rawJson)
            if (root.optString("type") != "attendmark_student_pass_v2") return null

            val tObj = root.optJSONObject("teacher") ?: JSONObject()
            val teacher = TeacherProfile(
                fullName = tObj.optString("fullName", "Class Teacher"),
                email = tObj.optString("email", ""),
                schoolName = tObj.optString("schoolName", "AttendMark Academy"),
                designation = tObj.optString("designation", ""),
                phoneE164 = tObj.optString("phoneE164", "")
            )

            val cObj = root.optJSONObject("classInfo") ?: JSONObject()
            val classInfo = ClassRoomEntity(
                id = cObj.optString("id", "cls"),
                name = cObj.optString("name", "Class"),
                subject = cObj.optString("subject", ""),
                section = cObj.optString("section", "A"),
                academicYear = cObj.optString("academicYear", "2024-2025")
            )

            val sObj = root.optJSONObject("student") ?: return null
            val student = StudentEntity(
                id = sObj.optString("id"),
                classId = sObj.optString("classId", classInfo.id),
                name = sObj.optString("name"),
                rollNo = sObj.optString("rollNo"),
                uniqueCode = sObj.optString("uniqueCode").trim().uppercase(),
                guardianName = sObj.optString("guardianName", ""),
                guardianPhoneE164 = sObj.optString("guardianPhoneE164", ""),
                notes = sObj.optString("notes", "")
            )

            val exams = mutableListOf<ExamEntity>()
            val examsArr = root.optJSONArray("exams") ?: JSONArray()
            for (i in 0 until examsArr.length()) {
                val e = examsArr.getJSONObject(i)
                exams.add(
                    ExamEntity(
                        id = e.optString("id"),
                        classId = e.optString("classId", classInfo.id),
                        name = e.optString("name"),
                        examType = e.optString("examType", "UNIT_TEST"),
                        maxMarks = e.optDouble("maxMarks", 100.0),
                        dateIso = e.optString("dateIso", e.optString("date", ""))
                    )
                )
            }

            val marks = mutableListOf<StudentPassExamMark>()
            val marksArr = root.optJSONArray("studentMarks") ?: JSONArray()
            for (i in 0 until marksArr.length()) {
                val m = marksArr.getJSONObject(i)
                marks.add(
                    StudentPassExamMark(
                        examId = m.optString("examId"),
                        marksObtained = m.optDouble("marksObtained", 0.0),
                        rank = m.optInt("rank", 1),
                        totalStudents = m.optInt("totalStudents", 1)
                    )
                )
            }

            val attMap = mutableMapOf<String, String>()
            val attObj = root.optJSONObject("studentAttendance") ?: JSONObject()
            val keys = attObj.keys()
            while (keys.hasNext()) {
                val dateKey = keys.next()
                attMap[dateKey] = attObj.optString(dateKey)
            }

            val notices = mutableListOf<NoticeEntity>()
            val noticesArr = root.optJSONArray("notices") ?: JSONArray()
            for (i in 0 until noticesArr.length()) {
                val n = noticesArr.getJSONObject(i)
                notices.add(
                    NoticeEntity(
                        id = n.optString("id"),
                        classId = n.optString("classId", classInfo.id),
                        category = n.optString("category", "NOTICE"),
                        title = n.optString("title"),
                        message = n.optString("message"),
                        dateIso = n.optString("dateIso", n.optString("date", "")),
                        authorName = n.optString("authorName", teacher.fullName),
                        createdAt = n.optLong("createdAt", System.currentTimeMillis())
                    )
                )
            }

            StudentPassData(
                teacher = teacher,
                classInfo = classInfo,
                student = student,
                exams = exams,
                studentMarks = marks,
                overallRank = root.optInt("overallRank", 1),
                totalStudents = root.optInt("totalStudents", 1),
                attendanceByDate = attMap,
                notices = notices
            )
        } catch (e: Exception) {
            null
        }
    }
}
