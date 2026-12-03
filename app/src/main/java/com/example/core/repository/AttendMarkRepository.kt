package com.example.core.repository

import android.content.Context
import com.example.core.database.AttendMarkDatabase
import com.example.core.database.entity.AttendanceRecordEntity
import com.example.core.database.entity.ClassRoomEntity
import com.example.core.database.entity.ExamEntity
import com.example.core.database.entity.MarkEntryEntity
import com.example.core.database.entity.MessageLogEntity
import com.example.core.database.entity.MessageTemplateEntity
import com.example.core.database.entity.NoticeEntity
import com.example.core.database.entity.SendQueueItemEntity
import com.example.core.database.entity.StudentEntity
import com.example.core.datastore.PreferencesManager
import com.example.core.datastore.TeacherProfile
import com.example.core.sync.SyncPayload
import com.example.core.util.StudentPassHelper
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import org.json.JSONObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

class AttendMarkRepository(context: Context) {
    private val db = AttendMarkDatabase.getDatabase(context)
    private val classDao = db.classDao()
    private val studentDao = db.studentDao()
    private val attendanceDao = db.attendanceDao()
    private val examDao = db.examDao()
    private val markDao = db.markDao()
    private val sendQueueDao = db.sendQueueDao()
    private val messageLogDao = db.messageLogDao()
    private val templateDao = db.messageTemplateDao()
    private val noticeDao = db.noticeDao()
    val preferencesManager = PreferencesManager(context)
    val syncManager = com.example.core.sync.SyncManager(context, preferencesManager)

    private val syncScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private var syncJob: Job? = null

    fun triggerAutoSyncPush() {
        // No-op: Cloud Sync completely disabled
    }

    fun triggerAutoSyncPull() {
        // No-op: Cloud Sync completely disabled
    }

    // Firebase Sync state flows
    val firebaseProjectIdFlow: Flow<String> = preferencesManager.firebaseProjectIdFlow
    val firebaseApiKeyFlow: Flow<String> = preferencesManager.firebaseApiKeyFlow
    val lastSyncTimeFlow: Flow<String> = preferencesManager.lastSyncTimeFlow

    suspend fun saveFirebaseConfig(projectId: String, apiKey: String) =
        preferencesManager.saveFirebaseConfig(projectId, apiKey)
    suspend fun syncPushFirebase(projectId: String, apiKey: String) =
        syncManager.pushToFirebase(projectId, apiKey)
    suspend fun syncPullFirebase(projectId: String, apiKey: String) =
        syncManager.pullFromFirebase(projectId, apiKey)
    suspend fun resolvePairingCode(code: String) =
        syncManager.resolvePairingCode(code)

    // Profile & Preferences
    val profileFlow: Flow<TeacherProfile> = preferencesManager.profileFlow
    val activeClassIdFlow: Flow<String?> = preferencesManager.activeClassIdFlow
    val studentPassJsonFlow: Flow<String> = preferencesManager.studentPassJsonFlow

    suspend fun saveProfile(profile: TeacherProfile) = preferencesManager.saveProfile(profile)
    suspend fun setActiveClassId(classId: String) = preferencesManager.setActiveClassId(classId)
    suspend fun saveStudentPassJson(json: String) = preferencesManager.saveStudentPassJson(json)
    suspend fun clearStudentPassJson() = preferencesManager.clearStudentPassJson()

    // Classes
    val activeClasses: Flow<List<ClassRoomEntity>> = classDao.getAllActiveClasses()

    suspend fun createClass(name: String, subject: String, section: String, academicYear: String): String {
        val id = UUID.randomUUID().toString()
        val entity = ClassRoomEntity(
            id = id,
            name = name,
            subject = subject,
            section = section,
            academicYear = academicYear
        )
        classDao.insertClass(entity)
        triggerAutoSyncPush()
        return id
    }

    suspend fun updateClass(classRoom: ClassRoomEntity) {
        classDao.updateClass(classRoom)
        triggerAutoSyncPush()
    }
    suspend fun deleteClass(classRoom: ClassRoomEntity) {
        classDao.deleteClass(classRoom)
        triggerAutoSyncPush()
    }
    suspend fun deleteClassById(classId: String) {
        classDao.deleteClassById(classId)
        val currentActive = activeClassIdFlow.first()
        if (currentActive == classId) {
            val remaining = activeClasses.first()
            val nextActive = remaining.firstOrNull { it.id != classId }?.id
            if (nextActive != null) {
                setActiveClassId(nextActive)
            } else {
                setActiveClassId("")
            }
        }
        triggerAutoSyncPush()
    }

    // Students
    fun getStudentsForClass(classId: String): Flow<List<StudentEntity>> = studentDao.getStudentsByClass(classId)
    suspend fun getStudentById(studentId: String): StudentEntity? = studentDao.getStudentById(studentId)
    suspend fun findStudentByUniqueCode(code: String): StudentEntity? =
        studentDao.getStudentByUniqueCode(code.trim().uppercase())

    suspend fun getClassById(classId: String): ClassRoomEntity? = classDao.getClassById(classId)

    suspend fun ensureAllStudentsHaveUniqueCodes() = withContext(Dispatchers.IO) {
        val all = studentDao.getAllStudentsSync()
        val used = all.mapNotNull { it.uniqueCode.trim().uppercase().takeIf { c -> c.isNotBlank() } }.toMutableSet()
        val toUpdate = mutableListOf<StudentEntity>()
        all.forEach { stu ->
            val current = stu.uniqueCode.trim().uppercase()
            if (current.isBlank()) {
                val code = StudentPassHelper.generateUniqueCode(used)
                used.add(code)
                toUpdate.add(stu.copy(uniqueCode = code))
            } else if (current != stu.uniqueCode) {
                toUpdate.add(stu.copy(uniqueCode = current))
            }
        }
        if (toUpdate.isNotEmpty()) {
            studentDao.insertStudents(toUpdate)
        }
    }

    suspend fun regenerateStudentUniqueCode(student: StudentEntity): String = withContext(Dispatchers.IO) {
        val used = studentDao.getAllUniqueCodes().map { it.trim().uppercase() }.toMutableSet()
        val newCode = StudentPassHelper.generateUniqueCode(used)
        studentDao.updateStudent(student.copy(uniqueCode = newCode))
        newCode
    }

    suspend fun addStudent(
        classId: String,
        name: String,
        rollNo: String,
        guardianName: String,
        guardianPhoneE164: String,
        photoUri: String? = null,
        whatsappConsent: Boolean = true,
        notes: String = "",
        uniqueCode: String = ""
    ): String {
        val existingCodes = studentDao.getAllUniqueCodes().map { it.trim().uppercase() }.toSet()
        val cleanCustom = uniqueCode.trim().uppercase()
        val finalCode = if (cleanCustom.isNotBlank() && cleanCustom !in existingCodes) {
            cleanCustom
        } else {
            StudentPassHelper.generateUniqueCode(existingCodes)
        }
        val entity = StudentEntity(
            id = UUID.randomUUID().toString(),
            classId = classId,
            name = name,
            rollNo = rollNo,
            uniqueCode = finalCode,
            guardianName = guardianName,
            guardianPhoneE164 = guardianPhoneE164,
            photoUri = photoUri,
            whatsappConsent = whatsappConsent,
            notes = notes
        )
        studentDao.insertStudent(entity)
        triggerAutoSyncPush()
        return finalCode
    }

    suspend fun addStudentsBatch(students: List<StudentEntity>) {
        val used = studentDao.getAllUniqueCodes().map { it.trim().uppercase() }.toMutableSet()
        val normalized = students.map { s ->
            val clean = s.uniqueCode.trim().uppercase()
            val code = if (clean.isNotBlank() && used.add(clean)) {
                clean
            } else {
                val gen = StudentPassHelper.generateUniqueCode(used)
                used.add(gen)
                gen
            }
            s.copy(uniqueCode = code)
        }
        studentDao.insertStudents(normalized)
        triggerAutoSyncPush()
    }
    suspend fun updateStudent(student: StudentEntity) {
        studentDao.updateStudent(student)
        triggerAutoSyncPush()
    }
    suspend fun deleteStudent(student: StudentEntity) {
        studentDao.deleteStudent(student)
        triggerAutoSyncPush()
    }

    // Attendance
    fun getAttendanceForDate(classId: String, dateIso: String): Flow<List<AttendanceRecordEntity>> =
        attendanceDao.getAttendanceForDate(classId, dateIso)

    fun getAllAttendanceForClass(classId: String): Flow<List<AttendanceRecordEntity>> =
        attendanceDao.getAllAttendanceForClass(classId)

    suspend fun markStudentAttendance(classId: String, studentId: String, dateIso: String, status: String) {
        val id = "$classId-$studentId-$dateIso"
        val record = AttendanceRecordEntity(
            id = id,
            classId = classId,
            studentId = studentId,
            dateIso = dateIso,
            status = status,
            updatedAt = System.currentTimeMillis()
        )
        attendanceDao.insertOrUpdateAttendance(record)
        triggerAutoSyncPush()
    }

    suspend fun markAllStudents(classId: String, studentIds: List<String>, dateIso: String, status: String) {
        val records = studentIds.map { studentId ->
            AttendanceRecordEntity(
                id = "$classId-$studentId-$dateIso",
                classId = classId,
                studentId = studentId,
                dateIso = dateIso,
                status = status,
                updatedAt = System.currentTimeMillis()
            )
        }
        attendanceDao.insertOrUpdateAttendanceBatch(records)
        triggerAutoSyncPush()
    }

    // Exams & Marks
    fun getExamsForClass(classId: String): Flow<List<ExamEntity>> = examDao.getExamsForClass(classId)

    suspend fun createExam(classId: String, name: String, examType: String, maxMarks: Double, dateIso: String): String {
        val id = UUID.randomUUID().toString()
        val exam = ExamEntity(
            id = id,
            classId = classId,
            name = name,
            examType = examType,
            maxMarks = maxMarks,
            dateIso = dateIso
        )
        examDao.insertExam(exam)
        triggerAutoSyncPush()
        return id
    }

    suspend fun deleteExam(exam: ExamEntity) {
        examDao.deleteExam(exam)
        triggerAutoSyncPush()
    }

    fun getAttendanceForStudent(studentId: String): Flow<List<AttendanceRecordEntity>> =
        attendanceDao.getAttendanceForStudent(studentId)

    fun getMarksForExam(examId: String): Flow<List<MarkEntryEntity>> = markDao.getMarksForExam(examId)
    fun getMarksForStudent(studentId: String): Flow<List<MarkEntryEntity>> = markDao.getMarksForStudent(studentId)
    fun getAllMarksForClass(classId: String): Flow<List<MarkEntryEntity>> = markDao.getAllMarksForClass(classId)
    suspend fun getAllMarksForClassSync(classId: String): List<MarkEntryEntity> = markDao.getAllMarksForClassSync(classId)
    suspend fun getStudentsForClassSync(classId: String): List<StudentEntity> =
        studentDao.getAllStudentsSync().filter { it.classId == classId }

    // Notices & Homework
    fun getNoticesForClass(classId: String): Flow<List<NoticeEntity>> = noticeDao.getNoticesForClass(classId)

    suspend fun createNotice(
        classId: String,
        category: String,
        title: String,
        message: String,
        authorName: String
    ) {
        val dateIso = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        val entity = NoticeEntity(
            id = "ntc_${System.currentTimeMillis()}",
            classId = classId,
            category = category,
            title = title,
            message = message,
            dateIso = dateIso,
            authorName = authorName
        )
        noticeDao.insertNotice(entity)
    }

    suspend fun deleteNotice(notice: NoticeEntity) {
        noticeDao.deleteNotice(notice)
    }

    suspend fun exportStudentPassFile(context: Context, student: StudentEntity): java.io.File? =
        withContext(Dispatchers.IO) {
            val classInfo = classDao.getClassById(student.classId) ?: return@withContext null
            val profile = profileFlow.first()
            val classStudents = studentDao.getAllStudentsSync().filter { it.classId == classInfo.id }
            val classExams = examDao.getAllExamsSync().filter { it.classId == classInfo.id }
            val classMarks = markDao.getAllMarksForClassSync(classInfo.id)
            val studentAttendance = attendanceDao.getAllAttendanceSync().filter {
                it.classId == classInfo.id && it.studentId == student.id
            }
            val classNotices = noticeDao.getAllNoticesSync().filter {
                it.classId.isBlank() || it.classId == classInfo.id
            }
            StudentPassHelper.createStudentPassFile(
                context = context,
                teacher = profile,
                classInfo = classInfo,
                student = student,
                classStudents = classStudents,
                classExams = classExams,
                classMarks = classMarks,
                studentAttendance = studentAttendance,
                classNotices = classNotices
            )
        }

    suspend fun recordMark(
        examId: String,
        studentId: String,
        marksObtained: Double,
        isAbsent: Boolean = false,
        isExempt: Boolean = false,
        remarks: String = ""
    ) {
        val id = "$examId-$studentId"
        val entry = MarkEntryEntity(
            id = id,
            examId = examId,
            studentId = studentId,
            marksObtained = marksObtained,
            isAbsent = isAbsent,
            isExempt = isExempt,
            remarks = remarks
        )
        markDao.insertOrUpdateMark(entry)
        triggerAutoSyncPush()
    }

    // WhatsApp Send Queue
    fun getQueueItems(batchId: String): Flow<List<SendQueueItemEntity>> = sendQueueDao.getQueueItemsForBatch(batchId)

    suspend fun createSendQueue(
        batchId: String,
        items: List<SendQueueItemEntity>
    ) {
        sendQueueDao.insertQueueItems(items)
    }

    suspend fun updateQueueItemStatus(itemId: String, status: String) {
        sendQueueDao.updateStatus(itemId, status, System.currentTimeMillis())
    }

    // Message Templates & Logs
    fun getAllTemplates(): Flow<List<MessageTemplateEntity>> = templateDao.getAllTemplates()
    suspend fun updateTemplate(template: MessageTemplateEntity) = templateDao.updateTemplate(template)
    fun getRecentLogs(): Flow<List<MessageLogEntity>> = messageLogDao.getRecentLogs()

    suspend fun logMessage(
        studentId: String,
        studentName: String,
        recipientPhoneE164: String,
        templateType: String,
        messageBody: String,
        status: String
    ) {
        val log = MessageLogEntity(
            id = UUID.randomUUID().toString(),
            studentId = studentId,
            studentName = studentName,
            recipientPhoneE164 = recipientPhoneE164,
            templateType = templateType,
            messageBody = messageBody,
            status = status
        )
        messageLogDao.insertLog(log)
    }

    suspend fun wipeAllData() = withContext(Dispatchers.IO) {
        db.clearAllTables()
        preferencesManager.clearAllData()
    }

    // ---------------- Multi-Teacher Account Management (v2.0) ---------------- //

    data class SavedTeacherSummary(
        val key: String,
        val fullName: String,
        val email: String,
        val schoolName: String,
        val hasPin: Boolean,
        val pin: String
    )

    private val syncPayloadAdapter by lazy {
        Moshi.Builder().add(KotlinJsonAdapterFactory()).build().adapter(SyncPayload::class.java)
    }

    private fun isValidTeacherEmail(email: String): Boolean =
        email.trim().contains("@")

    private fun normalizeTeacherKey(profile: TeacherProfile): String {
        val cleanEmail = profile.email.trim().lowercase(Locale.US)
        return if (isValidTeacherEmail(cleanEmail)) cleanEmail else ""
    }

    suspend fun purgeAccountsWithoutEmail() = withContext(Dispatchers.IO) {
        // 1. Clean multi-teacher store: remove any legacy or no-email teacher snapshots and their data
        val raw = preferencesManager.teacherAccountsJsonFlow.first()
        val accountsObj = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
        val cleanedObj = JSONObject()
        var storeChanged = false

        val keys = accountsObj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val entry = accountsObj.optJSONObject(k)
            val pObj = entry?.optJSONObject("profile")
            val entryEmail = pObj?.optString("email", "")?.trim()?.lowercase(Locale.US) ?: ""
            if (!k.startsWith("__legacy__") && isValidTeacherEmail(k) && isValidTeacherEmail(entryEmail)) {
                cleanedObj.put(entryEmail, entry)
                if (k != entryEmail) storeChanged = true
            } else {
                storeChanged = true
            }
        }
        val cleanedJson = cleanedObj.toString()
        if (storeChanged) {
            preferencesManager.saveTeacherAccountsJson(cleanedJson)
        }

        // 2. Clean active local DataStore + Room DB if it belongs to a legacy/no-email account or orphan no-email data
        val current = profileFlow.first()
        if (!isValidTeacherEmail(current.email)) {
            val hasAnyActiveData = current.isOnboarded ||
                current.fullName.isNotBlank() ||
                current.schoolName.isNotBlank() ||
                classDao.getAllClassesSync().isNotEmpty() ||
                studentDao.getAllStudentsSync().isNotEmpty() ||
                examDao.getAllExamsSync().isNotEmpty() ||
                attendanceDao.getAllAttendanceSync().isNotEmpty() ||
                noticeDao.getAllNoticesSync().isNotEmpty()

            if (hasAnyActiveData) {
                val passJson = preferencesManager.studentPassJsonFlow.first()
                db.clearAllTables()
                preferencesManager.clearAllData()
                if (cleanedJson != "{}") {
                    preferencesManager.saveTeacherAccountsJson(cleanedJson)
                }
                if (passJson.isNotBlank()) {
                    val parsedPass = StudentPassHelper.parseStudentPassJson(passJson)
                    if (parsedPass != null && isValidTeacherEmail(parsedPass.teacher.email)) {
                        preferencesManager.saveStudentPassJson(passJson)
                    }
                }
                return@withContext
            }
        }

        // 3. Clean imported Student Pass if its teacher lacks a valid Email ID
        val passJson = preferencesManager.studentPassJsonFlow.first()
        if (passJson.isNotBlank()) {
            val parsedPass = StudentPassHelper.parseStudentPassJson(passJson)
            if (parsedPass == null || !isValidTeacherEmail(parsedPass.teacher.email)) {
                preferencesManager.clearStudentPassJson()
            }
        }
    }

    suspend fun getSavedTeacherAccounts(): List<SavedTeacherSummary> = withContext(Dispatchers.IO) {
        purgeAccountsWithoutEmail()
        val raw = preferencesManager.teacherAccountsJsonFlow.first()
        val accountsObj = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
        val result = mutableListOf<SavedTeacherSummary>()

        val keys = accountsObj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val entry = accountsObj.optJSONObject(k) ?: continue
            val pObj = entry.optJSONObject("profile") ?: continue
            val fullName = pObj.optString("fullName", "")
            val email = pObj.optString("email", "")
            if (fullName.isBlank() || !isValidTeacherEmail(email)) continue
            val pin = pObj.optString("appLockPin", "")
            val lockEnabled = pObj.optBoolean("appLockEnabled", false)
            result.add(
                SavedTeacherSummary(
                    key = k,
                    fullName = fullName,
                    email = email,
                    schoolName = pObj.optString("schoolName", ""),
                    hasPin = lockEnabled && pin.isNotBlank(),
                    pin = pin
                )
            )
        }

        // Also include currently active onboarded teacher if not yet snapshotted
        val current = profileFlow.first()
        val currentKey = normalizeTeacherKey(current)
        if (current.isOnboarded && currentKey.isNotBlank() && result.none { it.key == currentKey }) {
            result.add(
                SavedTeacherSummary(
                    key = currentKey,
                    fullName = current.fullName,
                    email = current.email,
                    schoolName = current.schoolName,
                    hasPin = current.appLockEnabled && current.appLockPin.isNotBlank(),
                    pin = current.appLockPin
                )
            )
        }
        result
    }

    suspend fun saveCurrentTeacherSnapshot() = withContext(Dispatchers.IO) {
        val profile = profileFlow.first()
        if (!profile.isOnboarded) return@withContext
        val key = normalizeTeacherKey(profile)
        if (key.isBlank()) return@withContext

        val activeClassId = activeClassIdFlow.first() ?: ""
        val payload = syncManager.exportPayload()
        val payloadJson = syncPayloadAdapter.toJson(payload)

        val raw = preferencesManager.teacherAccountsJsonFlow.first()
        val accountsObj = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }

        val entry = JSONObject().apply {
            put("profile", JSONObject().apply {
                put("fullName", profile.fullName)
                put("phoneE164", profile.phoneE164)
                put("email", profile.email)
                put("photoUri", profile.photoUri)
                put("schoolName", profile.schoolName)
                put("designation", profile.designation)
                put("preferredWhatsAppApp", profile.preferredWhatsAppApp)
                put("appLockEnabled", profile.appLockEnabled)
                put("appLockPin", profile.appLockPin)
                put("lowAttendanceThreshold", profile.lowAttendanceThreshold)
            })
            put("activeClassId", activeClassId)
            put("payloadJson", payloadJson)
        }
        accountsObj.put(key, entry)
        preferencesManager.saveTeacherAccountsJson(accountsObj.toString())
    }

    suspend fun updateTeacherEmail(oldEmail: String, newEmail: String): Boolean = withContext(Dispatchers.IO) {
        val cleanNew = newEmail.trim().lowercase(Locale.US)
        if (!cleanNew.contains("@")) return@withContext false

        val current = profileFlow.first()
        val oldKey = if (oldEmail.isNotBlank()) oldEmail.trim().lowercase(Locale.US) else normalizeTeacherKey(current)

        val raw = preferencesManager.teacherAccountsJsonFlow.first()
        val accountsObj = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }

        if (cleanNew != oldKey && accountsObj.has(cleanNew)) {
            return@withContext false
        }
        if (oldKey.isNotBlank() && oldKey != cleanNew && accountsObj.has(oldKey)) {
            val existing = accountsObj.optJSONObject(oldKey)
            accountsObj.remove(oldKey)
            if (existing != null) {
                existing.optJSONObject("profile")?.put("email", cleanNew)
                accountsObj.put(cleanNew, existing)
            }
            preferencesManager.saveTeacherAccountsJson(accountsObj.toString())
        }
        true
    }

    suspend fun switchToTeacherAccount(emailOrKey: String): Boolean = withContext(Dispatchers.IO) {
        val targetKey = emailOrKey.trim().lowercase(Locale.US)
        val current = profileFlow.first()
        val currentKey = normalizeTeacherKey(current)
        if (current.isOnboarded && currentKey == targetKey) {
            return@withContext true
        }

        // Save outgoing teacher's data first
        saveCurrentTeacherSnapshot()

        val raw = preferencesManager.teacherAccountsJsonFlow.first()
        val accountsObj = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
        val entry = accountsObj.optJSONObject(targetKey) ?: return@withContext false
        val pObj = entry.optJSONObject("profile") ?: return@withContext false

        db.clearAllTables()
        val restoredProfile = TeacherProfile(
            fullName = pObj.optString("fullName", ""),
            phoneE164 = pObj.optString("phoneE164", ""),
            email = pObj.optString("email", ""),
            photoUri = pObj.optString("photoUri", ""),
            schoolName = pObj.optString("schoolName", ""),
            designation = pObj.optString("designation", ""),
            preferredWhatsAppApp = pObj.optString("preferredWhatsAppApp", "com.whatsapp"),
            appLockEnabled = pObj.optBoolean("appLockEnabled", false),
            appLockPin = pObj.optString("appLockPin", ""),
            lowAttendanceThreshold = pObj.optInt("lowAttendanceThreshold", 75),
            isOnboarded = true
        )
        preferencesManager.saveProfile(restoredProfile)
        preferencesManager.setActiveClassId(entry.optString("activeClassId", ""))

        val payloadJson = entry.optString("payloadJson", "")
        if (payloadJson.isNotBlank()) {
            val payload = syncPayloadAdapter.fromJson(payloadJson)
            if (payload != null) {
                syncManager.importPayload(payload)
            }
        }
        true
    }

    suspend fun prepareNewTeacherRegistration() = withContext(Dispatchers.IO) {
        saveCurrentTeacherSnapshot()
        val preservedAccounts = preferencesManager.teacherAccountsJsonFlow.first()
        db.clearAllTables()
        preferencesManager.clearAllData()
        preferencesManager.saveTeacherAccountsJson(preservedAccounts)
    }

    suspend fun findStudentAcrossTeachers(uniqueCode: String): StudentEntity? = withContext(Dispatchers.IO) {
        val direct = findStudentByUniqueCode(uniqueCode)
        if (direct != null) return@withContext direct

        val cleanCode = uniqueCode.trim().uppercase(Locale.US)
        val raw = preferencesManager.teacherAccountsJsonFlow.first()
        val accountsObj = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
        val keys = accountsObj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val entry = accountsObj.optJSONObject(k) ?: continue
            val payloadJson = entry.optString("payloadJson", "")
            if (payloadJson.isBlank()) continue
            val payload = try { syncPayloadAdapter.fromJson(payloadJson) } catch (_: Exception) { null } ?: continue
            val matched = payload.students.firstOrNull { it.uniqueCode.trim().uppercase(Locale.US) == cleanCode }
            if (matched != null) {
                if (switchToTeacherAccount(k)) {
                    return@withContext findStudentByUniqueCode(cleanCode)
                }
            }
        }
        null
    }
}
