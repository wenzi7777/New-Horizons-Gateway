package expo.modules.nhgatewaynative

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.PowerManager
import android.provider.Settings
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.Inet4Address
import java.net.NetworkInterface

class NhGatewayNativeModule : Module(), UdpHub.Listener, UsbSerialHub.Listener {
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext

  private fun files(): NhFiles {
    NhFiles.init(context)
    return NhFiles
  }

  override fun definition() = ModuleDefinition {
    Name("NhGatewayNative")

    Events("onDatagram", "onTimeServed", "onUpdateProgress", "onSerial")

    OnCreate {
      UdpHub.listener = this@NhGatewayNativeModule
      UsbSerialHub.listener = this@NhGatewayNativeModule
      appContext.reactContext?.let {
        NhFiles.init(it.applicationContext)
        UsbSerialHub.init(it.applicationContext)
        // Installers left by an earlier in-app update.
        val app = it.applicationContext
        Thread { runCatching { ApkUpdater.cleanDownloads(app) } }.start()
      }
    }
    OnDestroy {
      if (UdpHub.listener === this@NhGatewayNativeModule) UdpHub.listener = null
      if (UsbSerialHub.listener === this@NhGatewayNativeModule) UsbSerialHub.listener = null
      UsbSerialHub.stopPolling()
      UsbSerialHub.closeAll()
      // The JS that held these handles is gone (reload or teardown): close
      // them so nothing keeps writing to a file no one will finish. A capture
      // left this way is converted by the next start's recovery.
      RawCapture.stopAll()
      NhFiles.closeAll()
    }

    Function("startService") {
      val intent = Intent(context, GatewayService::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
      true
    }

    Function("stopService") {
      context.stopService(Intent(context, GatewayService::class.java))
      true
    }

    // Ends the whole app: the relay service, the screen and the process. Swiping
    // the app away leaves the foreground service (and its state) running.
    Function("quitApp") {
      RawCapture.stopAll()
      NhFiles.closeAll()
      UsbSerialHub.closeAll()
      context.stopService(Intent(context, GatewayService::class.java))
      appContext.currentActivity?.finishAndRemoveTask()
      Handler(Looper.getMainLooper()).postDelayed({ Process.killProcess(Process.myPid()) }, 400)
      true
    }

    Function("isRunning") { UdpHub.running }

    Function("send") { localPort: Int, ip: String, dstPort: Int, base64: String ->
      UdpHub.send(localPort, ip, dstPort, Base64.decode(base64, Base64.NO_WRAP))
    }

    // Doubles: JS numbers hold integers exactly up to 2^53, which covers
    // epoch microseconds for the next few hundred years.
    Function("nowEpochUs") { UdpHub.nowEpochUs().toDouble() }

    Function("stats") {
      mapOf(
        "running" to UdpHub.running,
        "datagramsIn" to UdpHub.datagramsIn.get().toDouble(),
        "datagramsOut" to UdpHub.datagramsOut.get().toDouble(),
        "timeRequests" to UdpHub.timeRequests.get().toDouble(),
        "sendErrors" to UdpHub.sendErrors.get().toDouble(),
        "lastError" to UdpHub.lastError
      )
    }

    // Every up IPv4 interface. The hotspot shows up as ap0 / swlan0 /
    // wlan1 depending on the vendor; the UI just lists them all.
    Function("networkInterfaces") {
      val result = mutableListOf<Map<String, String>>()
      for (nif in NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()) {
        if (!nif.isUp || nif.isLoopback) continue
        for (address in nif.inetAddresses.toList()) {
          if (address is Inet4Address) {
            result.add(mapOf("name" to nif.name, "address" to (address.hostAddress ?: "")))
          }
        }
      }
      result
    }

    // -- files (paths relative to the app's external files dir) --------------

    Function("filesRoot") { files().root().absolutePath }
    Function("fileExists") { path: String -> files().exists(path) }
    Function("mkdirp") { path: String -> files().mkdirp(path) }
    Function("fileSize") { path: String -> files().size(path).toDouble() }
    Function("fileOpen") { path: String -> files().open(path) }
    Function("fileAppend") { handle: Int, text: String -> files().append(handle, text) }
    Function("fileFlush") { handle: Int -> files().flush(handle) }
    Function("fileClose") { handle: Int -> files().close(handle) }
    Function("writeAtomic") { path: String, text: String -> files().writeAtomic(path, text) }
    Function("readText") { path: String -> files().readText(path) }
    Function("readBytes") { path: String, offset: Double, length: Int -> files().readBytes(path, offset.toLong(), length) }
    Function("stat") { path: String -> files().stat(path) }
    Function("listDir") { path: String -> files().list(path) }
    Function("deletePath") { path: String -> files().delete(path) }
    Function("movePath") { from: String, to: String -> files().move(from, to) }
    Function("treeSize") { path: String -> files().treeSize(path).toDouble() }
    Function("freeBytes") { files().freeBytes().toDouble() }

    // Off the JS thread: an hour of recording is a few hundred MB.
    AsyncFunction("zipDir") { path: String, zipName: String, skipSuffix: String ->
      files().zipDir(context, path, zipName, skipSuffix)
    }

    // -- .nhraw capture ----------------------------------------------------------

    Function("rawStart") { uid: String, path: String, startEpochUs: Double, firstEvent: ByteArray? ->
      files()
      RawCapture.start(uid, path, startEpochUs.toLong(), firstEvent)
    }
    Function("rawAppend") { handle: Int, source: Int, payload: ByteArray ->
      RawCapture.append(handle, source, payload).toDouble()
    }
    Function("rawFlush") { handle: Int -> RawCapture.flush(handle) }
    Function("rawFlushAll") { RawCapture.flushAll() }
    Function("rawStop") { handle: Int -> RawCapture.stop(handle) }
    Function("rawStats") { handle: Int -> RawCapture.stats(handle) }

    // In-app update (ApkUpdater): download + verify, then Android's installer.
    AsyncFunction("updateDownload") { url: String, sha256: String, size: Double ->
      try {
        ApkUpdater.download(context, url, sha256, size.toLong()) { received, total ->
          sendEvent("onUpdateProgress", mapOf("received" to received.toDouble(), "total" to total.toDouble()))
        }
      } catch (error: ApkUpdater.UpdateError) {
        throw expo.modules.kotlin.exception.CodedException(error.message ?: "update_failed")
      }
    }
    Function("updateCanInstall") { ApkUpdater.canInstall(context) }
    Function("updateOpenInstallSettings") { ApkUpdater.openInstallSettings(context); true }
    Function("updateInstall") { path: String ->
      try {
        ApkUpdater.install(context, path)
      } catch (error: ApkUpdater.UpdateError) {
        throw expo.modules.kotlin.exception.CodedException(error.message ?: "update_failed")
      }
      true
    }
    Function("installedVersion") { ApkUpdater.installedVersion(context) }

    // For the sync policy "wifi_only": online = any active network (a lab
    // Wi-Fi without internet still reaches a local Desktop), metered as Android
    // judges it (mobile data, a metered hotspot); null when unknown.
    Function("networkState") {
      val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      if (connectivity == null) {
        mapOf("online" to true, "metered" to null)
      } else {
        mapOf("online" to (connectivity.activeNetwork != null), "metered" to connectivity.isActiveNetworkMetered)
      }
    }

    Function("isIgnoringBatteryOptimizations") {
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      power.isIgnoringBatteryOptimizations(context.packageName)
    }

    // -- USB serial (wired boards, UsbSerialHub) ------------------------------------

    Function("serialPorts") {
      UsbSerialHub.init(context)
      UsbSerialHub.currentPorts()
    }
    /** Polls for boards (and sends onSerial "ports") while on. */
    Function("serialWatch") { on: Boolean ->
      UsbSerialHub.init(context)
      if (on) UsbSerialHub.startPolling() else UsbSerialHub.stopPolling()
    }
    AsyncFunction("serialOpen") { id: String, baud: Int, promise: Promise ->
      UsbSerialHub.init(context)
      UsbSerialHub.open(id, baud) { ok -> promise.resolve(ok) }
    }
    Function("serialWrite") { id: String, base64: String ->
      UsbSerialHub.write(id, Base64.decode(base64, Base64.NO_WRAP))
    }
    Function("serialClose") { id: String -> UsbSerialHub.close(id) }
    AsyncFunction("serialSetSignals") { id: String, dtr: Boolean, rts: Boolean ->
      UsbSerialHub.setSignals(id, dtr, rts)
    }
    AsyncFunction("serialSetBaud") { id: String, baud: Int ->
      UsbSerialHub.setBaud(id, baud)
    }

    Function("requestIgnoreBatteryOptimizations") {
      @SuppressLint("BatteryLife")
      val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
        data = Uri.parse("package:${context.packageName}")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    }
  }

  override fun onDatagram(localPort: Int, ip: String, srcPort: Int, data: ByteArray, rxEpochUs: Long) {
    sendEvent(
      "onDatagram",
      mapOf(
        "localPort" to localPort,
        "ip" to ip,
        "srcPort" to srcPort,
        "data" to Base64.encodeToString(data, Base64.NO_WRAP),
        "rxEpochUs" to rxEpochUs.toDouble()
      )
    )
  }

  override fun onTimeServed(seq: Int, turnaroundUs: Long) {
    sendEvent("onTimeServed", mapOf("seq" to seq, "turnaroundUs" to turnaroundUs.toDouble()))
  }

  override fun onSerialPorts(ports: List<Map<String, Any>>) {
    sendEvent("onSerial", mapOf("type" to "ports", "ports" to ports))
  }

  override fun onSerialData(id: String, data: ByteArray) {
    sendEvent("onSerial", mapOf("type" to "data", "id" to id, "data" to Base64.encodeToString(data, Base64.NO_WRAP)))
  }

  override fun onSerialClosed(id: String, reason: String) {
    sendEvent("onSerial", mapOf("type" to "closed", "id" to id, "reason" to reason))
  }
}
