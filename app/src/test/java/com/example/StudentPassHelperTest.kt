package com.example

import com.example.core.util.StudentPassHelper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StudentPassHelperTest {
    @Test
    fun generateUniqueCode_avoidsExistingAndFollowsFormat() {
        val existing = setOf("AM-AAAAAA", "AM-BBBBBB")
        val code = StudentPassHelper.generateUniqueCode(existing)
        assertTrue(code.startsWith("AM-"))
        assertTrue(code.length >= 8)
        assertTrue(code !in existing)
    }

    @Test
    fun parseStudentPassJson_parsesValidPayloadAndRejectsInvalid() {
        val validJson = """
            {
              "type": "attendmark_student_pass_v2",
              "teacher": { "fullName": "Alex Rivera", "schoolName": "Test High", "designation": "Math", "phoneE164": "+14155550100" },
              "classInfo": { "id": "cls_1", "name": "Grade 10", "section": "A", "academicYear": "2026-27" },
              "student": { "id": "stu_1", "classId": "cls_1", "name": "Maya", "rollNo": "101", "uniqueCode": "AM-99X2K3" },
              "exams": [{ "id": "ex_1", "classId": "cls_1", "name": "Algebra", "examType": "UNIT_TEST", "maxMarks": 100, "dateIso": "2026-12-01" }],
              "studentMarks": [{ "examId": "ex_1", "marksObtained": 92, "rank": 1, "totalStudents": 30 }],
              "overallRank": 1,
              "totalStudents": 30,
              "studentAttendance": { "2026-12-01": "PRESENT" },
              "notices": [{ "id": "ntc_1", "classId": "cls_1", "category": "HOMEWORK", "title": "Ch 4", "message": "Solve Q1-Q10", "dateIso": "2026-12-01" }]
            }
        """.trimIndent()

        val parsed = StudentPassHelper.parseStudentPassJson(validJson)
        assertNotNull(parsed)
        assertEquals("AM-99X2K3", parsed!!.student.uniqueCode)
        assertEquals("Maya", parsed.student.name)
        assertEquals(1, parsed.exams.size)
        assertEquals(92.0, parsed.studentMarks[0].marksObtained, 0.01)
        assertEquals("PRESENT", parsed.attendanceByDate["2026-12-01"])
        assertEquals(1, parsed.notices.size)

        assertNull(StudentPassHelper.parseStudentPassJson("""{"type":"other"}"""))
    }
}
