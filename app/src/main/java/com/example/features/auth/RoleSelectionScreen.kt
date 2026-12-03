package com.example.features.auth

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material.icons.filled.CloudDownload
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.FileOpen
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.School
import androidx.compose.material.icons.filled.Work
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.core.datastore.TeacherProfile
import com.example.core.repository.AttendMarkRepository
import com.example.core.sync.SyncPayload
import com.example.core.sync.SyncResult
import com.example.core.util.StudentPassHelper
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RoleSelectionScreen(
    repository: AttendMarkRepository,
    onEnterTeacherMode: () -> Unit,
    onNeedsTeacherOnboarding: () -> Unit,
    onEnterStudentMode: (studentId: String, source: String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val profile by repository.profileFlow.collectAsState(initial = TeacherProfile())
    val storedPassJson by repository.studentPassJsonFlow.collectAsState(initial = "")
    val storedProjId by repository.firebaseProjectIdFlow.collectAsState(initial = "")
    val storedApiKey by repository.firebaseApiKeyFlow.collectAsState(initial = "")

    var selectedMode by remember { mutableStateOf("teacher") } // "teacher" or "student"

    // Teacher Email + PIN state
    var savedTeachers by remember { mutableStateOf<List<AttendMarkRepository.SavedTeacherSummary>>(emptyList()) }
    var teacherEmailInput by remember { mutableStateOf("") }
    var teacherPinInput by remember { mutableStateOf("") }
    var teacherError by remember { mutableStateOf("") }

    // Student Unique No. state
    var studentCodeInput by remember { mutableStateOf("") }
    var studentError by remember { mutableStateOf("") }
    var studentStatus by remember { mutableStateOf("") }

    // Student Cloud Lookup state
    var showCloudLookup by remember { mutableStateOf(false) }
    var firebaseProjInput by remember(storedProjId) { mutableStateOf(storedProjId) }
    var firebaseApiInput by remember(storedApiKey) { mutableStateOf(storedApiKey) }
    var isSyncing by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        repository.purgeAccountsWithoutEmail()
        repository.ensureAllStudentsHaveUniqueCodes()
        repository.saveCurrentTeacherSnapshot()
        val accounts = repository.getSavedTeacherAccounts()
        savedTeachers = accounts
        if (teacherEmailInput.isBlank() && accounts.size == 1) {
            teacherEmailInput = accounts.first().email
        }
    }

    val passJsonLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            scope.launch {
                try {
                    val raw = context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() } ?: ""
                    val parsedPass = StudentPassHelper.parseStudentPassJson(raw)
                    if (parsedPass != null) {
                        if (!parsedPass.teacher.email.trim().contains("@")) {
                            studentError = "This Student Pass belongs to an older account without a Teacher Email ID."
                        } else {
                            repository.saveStudentPassJson(raw)
                            studentStatus = "Student Pass loaded for ${parsedPass.student.name}. Enter your Unique No. above to enter."
                            studentError = ""
                        }
                    } else {
                        // Try SyncPayload / Full Backup JSON
                        val moshi = Moshi.Builder().add(KotlinJsonAdapterFactory()).build()
                        val payload = moshi.adapter(SyncPayload::class.java).fromJson(raw)
                        if (payload != null && payload.classes.isNotEmpty()) {
                            repository.syncManager.importPayload(payload)
                            studentStatus = "Class backup loaded (${payload.students.size} students). Enter your Unique No. above."
                            studentError = ""
                        } else {
                            studentError = "Unrecognized JSON file. Ask your teacher for a Student Pass JSON."
                        }
                    }
                } catch (e: Exception) {
                    studentError = "Could not read file: ${e.localizedMessage}"
                }
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Spacer(modifier = Modifier.height(16.dp))

        // Header Brand
        Box(
            modifier = Modifier
                .size(68.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                Icons.Default.School,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(34.dp)
            )
        }
        Spacer(modifier = Modifier.height(12.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                text = "AttendMark",
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.ExtraBold
            )
            Spacer(modifier = Modifier.width(8.dp))
            Surface(
                color = MaterialTheme.colorScheme.primaryContainer,
                shape = RoundedCornerShape(999.dp)
            ) {
                Text(
                    text = "v2.0",
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onPrimaryContainer
                )
            }
        }
        Text(
            text = "Select your mode before login",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = 4.dp, bottom = 20.dp)
        )

        // Two-Mode Selector Cards
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            ModeSelectorCard(
                title = "Teacher Mode",
                subtitle = "Register & marks",
                icon = Icons.Default.Work,
                selected = selectedMode == "teacher",
                accentColor = MaterialTheme.colorScheme.primary,
                onClick = {
                    selectedMode = "teacher"
                    teacherError = ""
                },
                modifier = Modifier.weight(1f)
            )
            ModeSelectorCard(
                title = "Student Mode",
                subtitle = "Unique No. login",
                icon = Icons.Default.School,
                selected = selectedMode == "student",
                accentColor = Color(0xFF0284C7),
                onClick = {
                    selectedMode = "student"
                    studentError = ""
                },
                modifier = Modifier.weight(1f)
            )
        }

        Spacer(modifier = Modifier.height(20.dp))

        if (selectedMode == "teacher") {
            val matchedTeacher = remember(savedTeachers, teacherEmailInput) {
                val q = teacherEmailInput.trim().lowercase()
                savedTeachers.firstOrNull { it.key == q || it.email.trim().lowercase() == q }
            }

            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(18.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
            ) {
                Column(modifier = Modifier.padding(20.dp)) {
                    if (savedTeachers.isNotEmpty()) {
                        Text(
                            text = "Saved Teacher Accounts",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(modifier = Modifier.height(8.dp))
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            savedTeachers.forEach { acc ->
                                val labelEmail = acc.email.ifBlank { acc.key }
                                val isSel = teacherEmailInput.trim().lowercase() == labelEmail.lowercase()
                                FilterChip(
                                    selected = isSel,
                                    onClick = {
                                        teacherEmailInput = labelEmail
                                        teacherPinInput = ""
                                        teacherError = ""
                                    },
                                    label = {
                                        Text(
                                            text = "${acc.fullName} (${acc.email.ifBlank { "Set Email" }})",
                                            fontSize = 11.sp
                                        )
                                    }
                                )
                            }
                        }

                        Spacer(modifier = Modifier.height(12.dp))

                        OutlinedTextField(
                            value = teacherEmailInput,
                            onValueChange = {
                                teacherEmailInput = it
                                teacherError = ""
                            },
                            label = { Text("Teacher Email ID (Unique ID) *") },
                            placeholder = { Text("e.g. teacher@school.edu") },
                            leadingIcon = { Icon(Icons.Default.Email, contentDescription = null) },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )

                        if (matchedTeacher?.hasPin == true) {
                            Spacer(modifier = Modifier.height(12.dp))
                            OutlinedTextField(
                                value = teacherPinInput,
                                onValueChange = {
                                    teacherPinInput = it
                                    teacherError = ""
                                },
                                label = { Text("Teacher Passcode / PIN *") },
                                leadingIcon = { Icon(Icons.Default.Lock, contentDescription = null) },
                                visualTransformation = PasswordVisualTransformation(),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }

                        if (teacherError.isNotBlank()) {
                            Spacer(modifier = Modifier.height(8.dp))
                            Text(
                                text = teacherError,
                                color = MaterialTheme.colorScheme.error,
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.SemiBold
                            )
                        }

                        Spacer(modifier = Modifier.height(16.dp))
                        Button(
                            onClick = {
                                val target = matchedTeacher
                                if (target == null) {
                                    teacherError = "No teacher account found for that Email ID. Tap '+ Register New Teacher' below."
                                    return@Button
                                }
                                if (target.hasPin && teacherPinInput.trim() != target.pin.trim()) {
                                    teacherError = "Incorrect Teacher PIN. Please try again."
                                    return@Button
                                }
                                scope.launch {
                                    val switched = repository.switchToTeacherAccount(target.key)
                                    if (switched) {
                                        onEnterTeacherMode()
                                    } else {
                                        teacherError = "Could not load teacher account."
                                    }
                                }
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(50.dp),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("Sign In to Teacher Mode", fontWeight = FontWeight.Bold)
                        }

                        Spacer(modifier = Modifier.height(10.dp))
                        TextButton(
                            onClick = onNeedsTeacherOnboarding,
                            modifier = Modifier.align(Alignment.CenterHorizontally)
                        ) {
                            Text("+ Register New Teacher Account", fontWeight = FontWeight.Bold)
                        }
                    } else {
                        Text(
                            text = "Set Up Teacher Account",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            text = "Create your local teacher profile with your unique Email ID to manage classes, generate student Unique Numbers, record marks, and publish notices.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(modifier = Modifier.height(16.dp))
                        Button(
                            onClick = onNeedsTeacherOnboarding,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(50.dp),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("Create Teacher Profile", fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        } else {
            Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(18.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
            ) {
                Column(modifier = Modifier.padding(20.dp)) {
                    Surface(
                        color = Color(0xFFE0F2FE),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(Icons.Default.Key, contentDescription = null, tint = Color(0xFF0369A1))
                            Spacer(modifier = Modifier.width(10.dp))
                            Text(
                                text = "Students can only enter using the Unique No. provided by their teacher (e.g. AM-48291).",
                                style = MaterialTheme.typography.bodySmall,
                                color = Color(0xFF0C4A6E)
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(14.dp))

                    OutlinedTextField(
                        value = studentCodeInput,
                        onValueChange = {
                            studentCodeInput = it.uppercase()
                            studentError = ""
                        },
                        label = { Text("Student Unique Number *") },
                        placeholder = { Text("e.g. AM-48291") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
                        textStyle = MaterialTheme.typography.bodyLarge.copy(
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.Bold
                        ),
                        modifier = Modifier.fillMaxWidth()
                    )

                    if (studentError.isNotBlank()) {
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            text = studentError,
                            color = MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.SemiBold
                        )
                    }

                    if (studentStatus.isNotBlank()) {
                        Spacer(modifier = Modifier.height(8.dp))
                        Text(
                            text = studentStatus,
                            color = MaterialTheme.colorScheme.primary,
                            style = MaterialTheme.typography.bodySmall
                        )
                    }

                    Spacer(modifier = Modifier.height(14.dp))

                    Button(
                        onClick = {
                            val code = studentCodeInput.trim().uppercase()
                            if (code.isBlank()) {
                                studentError = "Please enter your Unique Student Number."
                                return@Button
                            }
                            scope.launch {
                                val dbMatch = repository.findStudentAcrossTeachers(code)
                                if (dbMatch != null) {
                                    onEnterStudentMode(dbMatch.id, "db")
                                    return@launch
                                }
                                val passMatch = StudentPassHelper.parseStudentPassJson(storedPassJson)
                                if (passMatch != null && passMatch.student.uniqueCode.equals(code, ignoreCase = true)) {
                                    onEnterStudentMode(passMatch.student.id, "pass")
                                    return@launch
                                }
                                studentError = "Invalid Unique Number. Check with your teacher or load your Student Pass / Cloud Sync below."
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF0284C7)),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(50.dp),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Text("Enter Student Portal", fontWeight = FontWeight.Bold)
                    }

                    Spacer(modifier = Modifier.height(16.dp))
                    Text(
                        text = "On your own device? Load Teacher Data",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(8.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(
                            onClick = { passJsonLauncher.launch(arrayOf("application/json", "*/*")) },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(Icons.Default.FileOpen, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Import Pass", fontSize = 12.sp)
                        }
                        OutlinedButton(
                            onClick = { showCloudLookup = !showCloudLookup },
                            modifier = Modifier.weight(1f),
                            shape = RoundedCornerShape(10.dp)
                        ) {
                            Icon(Icons.Default.CloudDownload, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Teacher Sync", fontSize = 12.sp)
                        }
                    }

                    AnimatedVisibility(visible = showCloudLookup) {
                        Column(modifier = Modifier.padding(top = 12.dp)) {
                            OutlinedTextField(
                                value = firebaseProjInput,
                                onValueChange = { firebaseProjInput = it },
                                label = { Text("Teacher Firebase Project ID") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Spacer(modifier = Modifier.height(8.dp))
                            OutlinedTextField(
                                value = firebaseApiInput,
                                onValueChange = { firebaseApiInput = it },
                                label = { Text("Web API Key (Optional)") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Spacer(modifier = Modifier.height(10.dp))
                            Button(
                                onClick = {
                                    scope.launch {
                                        isSyncing = true
                                        repository.saveFirebaseConfig(firebaseProjInput, firebaseApiInput)
                                        when (val res = repository.syncPullFirebase(firebaseProjInput, firebaseApiInput)) {
                                            is SyncResult.Success -> {
                                                studentStatus = "Synced class records! Now enter your Unique No. above."
                                                studentError = ""
                                            }
                                            is SyncResult.Error -> {
                                                studentError = res.message
                                            }
                                        }
                                        isSyncing = false
                                    }
                                },
                                enabled = !isSyncing && firebaseProjInput.isNotBlank(),
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp)
                            ) {
                                if (isSyncing) {
                                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                                    Spacer(modifier = Modifier.width(8.dp))
                                }
                                Text("Fetch Class Data")
                            }
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(24.dp))
    }
}

@Composable
private fun ModeSelectorCard(
    title: String,
    subtitle: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    selected: Boolean,
    accentColor: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val borderColor = if (selected) accentColor else MaterialTheme.colorScheme.outlineVariant
    val bgColor = if (selected) accentColor.copy(alpha = 0.08f) else MaterialTheme.colorScheme.surface
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(16.dp))
            .background(bgColor)
            .border(width = if (selected) 2.dp else 1.dp, color = borderColor, shape = RoundedCornerShape(16.dp))
            .clickable(onClick = onClick)
            .padding(14.dp)
    ) {
        Box(
            modifier = Modifier
                .size(36.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(if (selected) accentColor else MaterialTheme.colorScheme.surfaceVariant),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                icon,
                contentDescription = null,
                tint = if (selected) Color.White else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(20.dp)
            )
        }
        Spacer(modifier = Modifier.height(10.dp))
        Text(text = title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        Text(
            text = subtitle,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}
