package dev.dsh.mobile.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.view.CameraController
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.core.content.ContextCompat
import dev.dsh.mobile.core.design.DshSpace
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Camera QR scanner for pairing strings. Frames are decoded by ZXing; only
 * `dshpair://` payloads are handed back, everything else keeps scanning.
 */
@Composable
fun QrScannerScreen(onScanned: (String) -> Unit, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val context = LocalContext.current
    var granted by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
                PackageManager.PERMISSION_GRANTED,
        )
    }
    var asked by remember { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { result ->
        granted = result
        asked = true
    }

    LaunchedEffect(Unit) {
        if (!granted) launcher.launch(Manifest.permission.CAMERA)
    }

    if (!granted) {
        PermissionPrompt(
            denied = asked,
            onRequest = { launcher.launch(Manifest.permission.CAMERA) },
            onSettings = {
                context.startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", context.packageName, null),
                    ),
                )
            },
            onClose = onClose,
        )
        return
    }

    CameraPreview(onScanned = onScanned, onClose = onClose)
}

@Composable
private fun PermissionPrompt(
    denied: Boolean,
    onRequest: () -> Unit,
    onSettings: () -> Unit,
    onClose: () -> Unit,
) {
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
            .padding(DshSpace.xl),
        verticalArrangement = Arrangement.spacedBy(DshSpace.md, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("需要相机权限", style = MaterialTheme.typography.titleLarge)
        Text(
            if (denied) {
                "没有相机权限就无法扫码。可以到系统设置里手动开启，或返回后粘贴配对串。"
            } else {
                "扫描宿主生成的配对二维码需要访问相机。"
            },
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Button(onClick = onRequest, modifier = Modifier.fillMaxWidth()) { Text("允许使用相机") }
        if (denied) {
            OutlinedButton(onClick = onSettings, modifier = Modifier.fillMaxWidth()) { Text("打开系统设置") }
        }
        TextButton(onClick = onClose) { Text("返回，手动粘贴") }
    }
}

@Composable
private fun CameraPreview(onScanned: (String) -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val mainExecutor = remember(context) { ContextCompat.getMainExecutor(context) }
    val analyzerExecutor = remember { Executors.newSingleThreadExecutor() }
    val controller = remember(context) {
        LifecycleCameraController(context).apply {
            cameraSelector = CameraSelector.DEFAULT_BACK_CAMERA
            setEnabledUseCases(CameraController.IMAGE_ANALYSIS)
            setImageAnalysisBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        }
    }
    val delivered = remember { AtomicBoolean(false) }
    val decoding = remember { AtomicBoolean(false) }
    var hint by remember { mutableStateOf("把配对二维码放进框内") }
    var cameraError by remember { mutableStateOf<String?>(null) }
    var torch by remember { mutableStateOf(false) }

    DisposableEffect(controller, lifecycleOwner) {
        controller.setImageAnalysisAnalyzer(analyzerExecutor) { proxy ->
            analyze(proxy, mainExecutor, delivered, decoding) { raw ->
                hint = "已识别，正在配对…"
                onScanned(raw)
            }
        }
        try {
            controller.bindToLifecycle(lifecycleOwner)
        } catch (error: Exception) {
            cameraError = error.message ?: "相机启动失败"
        }
        onDispose {
            controller.clearImageAnalysisAnalyzer()
            controller.unbind()
            analyzerExecutor.shutdown()
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        AndroidView(
            factory = { viewContext ->
                PreviewView(viewContext).apply {
                    scaleType = PreviewView.ScaleType.FILL_CENTER
                    this.controller = controller
                }
            },
            modifier = Modifier.fillMaxSize(),
        )

        Box(
            Modifier
                .fillMaxWidth(0.7f)
                .aspectRatio(1f)
                .align(Alignment.Center)
                .border(2.dp, Color.White, RoundedCornerShape(16.dp)),
        )

        Row(
            Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = DshSpace.md, vertical = DshSpace.sm),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onClose) {
                Text("关闭", color = Color.White)
            }
            TextButton(
                onClick = {
                    torch = !torch
                    runCatching { controller.enableTorch(torch) }
                        .onFailure { torch = false }
                },
            ) {
                Text(if (torch) "关灯" else "手电筒", color = Color.White)
            }
        }

        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .padding(DshSpace.xl),
            verticalArrangement = Arrangement.spacedBy(DshSpace.xs),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(hint, color = Color.White, style = MaterialTheme.typography.bodyMedium)
            if (cameraError != null) {
                Text(
                    "相机不可用：$cameraError",
                    color = Color(0xFFFFB4AB),
                    style = MaterialTheme.typography.bodySmall,
                    textAlign = TextAlign.Center,
                )
                TextButton(onClick = onClose) {
                    Text("返回，手动粘贴", color = Color.White)
                }
            }
        }
    }
}

@androidx.annotation.OptIn(ExperimentalGetImage::class)
private fun analyze(
    proxy: ImageProxy,
    mainExecutor: java.util.concurrent.Executor,
    delivered: AtomicBoolean,
    decoding: AtomicBoolean,
    onPairCode: (String) -> Unit,
) {
    if (delivered.get() || !decoding.compareAndSet(false, true)) {
        proxy.close()
        return
    }
    try {
        val media = proxy.image ?: return
        val plane = media.planes.firstOrNull() ?: return
        val width = media.width
        val height = media.height
        val rowStride = plane.rowStride
        // CameraX Y planes are one byte per pixel; padded rows are supported.
        if (plane.pixelStride != 1 || width <= 0 || height <= 0 || rowStride < width) return
        val buffer = plane.buffer
        buffer.rewind()
        val yuv = ByteArray(rowStride * height)
        val copy = minOf(buffer.remaining(), yuv.size)
        buffer.get(yuv, 0, copy)
        val raw = QrDecoder.decodeYuv(yuv, rowStride, width, height)
        if (raw != null && delivered.compareAndSet(false, true)) {
            mainExecutor.execute { onPairCode(raw) }
        }
    } catch (_: Exception) {
        // A dropped frame is normal while the camera settles; try the next one.
    } finally {
        decoding.set(false)
        proxy.close()
    }
}
