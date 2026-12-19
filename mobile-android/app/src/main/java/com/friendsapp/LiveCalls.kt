package com.friendsapp

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import org.json.JSONObject

@Composable
fun LiveCalls(token: String, stars: Boolean) {
    val context = LocalContext.current
    val origin = BuildConfig.CALL_ORIGIN.trimEnd('/')
    val server = Uri.parse(origin)
    fun trusted(uri: Uri): Boolean = uri.scheme == server.scheme &&
        uri.authority == server.authority && (uri.scheme == "https" || uri.host == "localhost")
    val permissions = mapOf(
        PermissionRequest.RESOURCE_AUDIO_CAPTURE to Manifest.permission.RECORD_AUDIO,
        PermissionRequest.RESOURCE_VIDEO_CAPTURE to Manifest.permission.CAMERA
    )
    var pending by remember { mutableStateOf<PermissionRequest?>(null) }
    val requestPermissions = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        pending?.let { request ->
            if (request.resources.all { key ->
                context.checkSelfPermission(permissions.getValue(key)) == PackageManager.PERMISSION_GRANTED
            }) request.grant(request.resources) else request.deny()
        }
        pending = null
    }
    val tab by rememberUpdatedState(if (stars) "stars" else "match")
    val web = remember(token) {
        WebView(context).apply {
            settings.javaScriptEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) {
                    if (pending != null || !trusted(request.origin) ||
                        request.resources.any { it !in permissions }) {
                        request.deny()
                        return
                    }
                    pending = request
                    requestPermissions.launch(request.resources.map { permissions.getValue(it) }.toTypedArray())
                }
                override fun onPermissionRequestCanceled(request: PermissionRequest) {
                    if (pending === request) pending = null
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                    !trusted(request.url) || request.url.path != "/calls"

                override fun onPageFinished(view: WebView, url: String) {
                    val uri = Uri.parse(url)
                    if (trusted(uri) && uri.path == "/calls") {
                        view.evaluateJavascript("location.hash='$tab';window.startCalls?.(${JSONObject.quote(token)})", null)
                    }
                }
            }
            loadUrl("$origin/calls#$tab")
        }
    }
    AndroidView(factory = { web }, modifier = Modifier.fillMaxSize(), update = {
        it.evaluateJavascript("if(window.startCalls) location.hash='$tab'", null)
    })
    DisposableEffect(web) {
        onDispose {
            pending?.deny()
            pending = null
            web.loadUrl("about:blank")
            web.destroy()
        }
    }
}
