package expo.modules.nhgatewaynative

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.hoho.android.usbserial.driver.CdcAcmSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialDriver
import com.hoho.android.usbserial.driver.UsbSerialPort
import com.hoho.android.usbserial.driver.UsbSerialProber
import com.hoho.android.usbserial.util.SerialInputOutputManager

// USB serial for a wired NHOS board (PROTOCOL.md 9) over USB OTG, on
// usb-serial-for-android: the ESP32-S3's own USB (CDC-ACM, VID 0x303A) and the
// USB-UART chips of the older boards (CH340, CP210x). The JS side (the host's
// WiredManager) does the framing; this only lists boards, asks Android for
// permission, opens one port and moves bytes.
//
// Boards are found by polling UsbManager.deviceList every second while JS
// listens (cheap, and it sees the board whether or not the attach broadcast
// reached us). Unplugging shows up as the device leaving the list, or as the
// reader failing, whichever is first.
object UsbSerialHub {
  interface Listener {
    fun onSerialPorts(ports: List<Map<String, Any>>)
    fun onSerialData(id: String, data: ByteArray)
    fun onSerialClosed(id: String, reason: String)
  }

  private const val ACTION_USB_PERMISSION = "expo.modules.nhgatewaynative.USB_PERMISSION"
  private const val POLL_MS = 1000L
  private const val WRITE_TIMEOUT_MS = 500
  private val BOARD_VENDORS = setOf(0x303A, 0x1A86, 0x10C4)

  @Volatile var listener: Listener? = null

  private val main = Handler(Looper.getMainLooper())
  private var context: Context? = null
  private var polling = false
  private var lastKey = ""
  private var ports: List<Map<String, Any>> = emptyList()

  private class OpenPort(val id: String, val port: UsbSerialPort, val io: SerialInputOutputManager)
  @Volatile private var open: OpenPort? = null

  private val prober: UsbSerialProber by lazy {
    val table = UsbSerialProber.getDefaultProbeTable()
    // ESP32-S3 USB Serial/JTAG (v1.5.F / v2.0.F) and TinyUSB CDC.
    table.addProduct(0x303A, 0x1001, CdcAcmSerialDriver::class.java)
    table.addProduct(0x303A, 0x0002, CdcAcmSerialDriver::class.java)
    table.addProduct(0x303A, 0x1002, CdcAcmSerialDriver::class.java)
    UsbSerialProber(table)
  }

  fun init(ctx: Context) {
    context = ctx.applicationContext
  }

  private fun usb(): UsbManager? = context?.getSystemService(Context.USB_SERVICE) as? UsbManager

  private fun drivers(): List<UsbSerialDriver> {
    val manager = usb() ?: return emptyList()
    return try {
      prober.findAllDrivers(manager).filter { BOARD_VENDORS.contains(it.device.vendorId) }
    } catch (_: Exception) {
      emptyList()
    }
  }

  private fun describe(device: UsbDevice): Map<String, Any> {
    val label = listOfNotNull(device.manufacturerName, device.productName).joinToString(" ").ifBlank { device.deviceName }
    return mapOf(
      "id" to device.deviceName,
      "name" to label,
      "vendorId" to device.vendorId,
      "productId" to device.productId,
    )
  }

  fun currentPorts(): List<Map<String, Any>> {
    ports = drivers().map { describe(it.device) }
    return ports
  }

  // -- polling --------------------------------------------------------------

  private val pollTask = object : Runnable {
    override fun run() {
      if (!polling) return
      poll()
      main.postDelayed(this, POLL_MS)
    }
  }

  fun startPolling() {
    if (polling) return
    polling = true
    main.post(pollTask)
  }

  fun stopPolling() {
    polling = false
    main.removeCallbacks(pollTask)
  }

  private fun poll() {
    val now = drivers().map { describe(it.device) }.sortedBy { it["id"] as String }
    val key = now.joinToString("|") { "${it["id"]}:${it["vendorId"]}:${it["productId"]}" }
    val current = open
    if (current != null && now.none { it["id"] == current.id }) closeInternal(current, "unplugged")
    if (key != lastKey) {
      lastKey = key
      ports = now
      listener?.onSerialPorts(now)
    }
  }

  // -- open / write / close -------------------------------------------------------

  /** Opens a board, asking Android for permission first if needed; `done(false)` when refused or failed. */
  fun open(id: String, baud: Int, done: (Boolean) -> Unit) {
    val ctx = context ?: return done(false)
    val manager = usb() ?: return done(false)
    if (open?.id == id) return done(true)
    val driver = drivers().firstOrNull { it.device.deviceName == id } ?: return done(false)
    if (manager.hasPermission(driver.device)) {
      done(openWithPermission(manager, driver, baud))
      return
    }
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(c: Context, intent: Intent) {
        if (intent.action != ACTION_USB_PERMISSION) return
        try {
          c.unregisterReceiver(this)
        } catch (_: Exception) {
        }
        val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
        done(granted && openWithPermission(manager, driver, baud))
      }
    }
    ContextCompat.registerReceiver(ctx, receiver, IntentFilter(ACTION_USB_PERMISSION), ContextCompat.RECEIVER_NOT_EXPORTED)
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
    val intent = Intent(ACTION_USB_PERMISSION).setPackage(ctx.packageName)
    manager.requestPermission(driver.device, PendingIntent.getBroadcast(ctx, 0, intent, flags))
  }

  private fun openWithPermission(manager: UsbManager, driver: UsbSerialDriver, baud: Int): Boolean {
    val connection = manager.openDevice(driver.device) ?: return false
    val port = driver.ports.firstOrNull() ?: return false.also { connection.close() }
    val id = driver.device.deviceName
    return try {
      port.open(connection)
      port.setParameters(baud, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
      try {
        port.setDTR(true)
        port.setRTS(true)
      } catch (_: Exception) {
        // Not every chip has the lines.
      }
      val io = SerialInputOutputManager(port, object : SerialInputOutputManager.Listener {
        override fun onNewData(data: ByteArray) {
          listener?.onSerialData(id, data)
        }

        override fun onRunError(e: Exception) {
          val current = open
          if (current != null && current.id == id) closeInternal(current, e.message ?: "io_error")
        }
      })
      open?.let { closeInternal(it, "replaced") }
      open = OpenPort(id, port, io)
      io.start()
      true
    } catch (e: Exception) {
      try {
        port.close()
      } catch (_: Exception) {
      }
      false
    }
  }

  fun write(id: String, data: ByteArray) {
    val current = open ?: throw IllegalStateException("serial_not_open")
    if (current.id != id) throw IllegalStateException("serial_not_open")
    current.port.write(data, WRITE_TIMEOUT_MS)
  }

  /** DTR/RTS (flashing a blank board resets the chip into its ROM loader with them). */
  fun setSignals(id: String, dtr: Boolean, rts: Boolean) {
    val current = open ?: throw IllegalStateException("serial_not_open")
    if (current.id != id) throw IllegalStateException("serial_not_open")
    current.port.setDTR(dtr)
    current.port.setRTS(rts)
  }

  fun setBaud(id: String, baud: Int) {
    val current = open ?: throw IllegalStateException("serial_not_open")
    if (current.id != id) throw IllegalStateException("serial_not_open")
    current.port.setParameters(baud, 8, UsbSerialPort.STOPBITS_1, UsbSerialPort.PARITY_NONE)
  }

  fun close(id: String) {
    val current = open ?: return
    if (current.id == id) closeInternal(current, null)
  }

  fun closeAll() {
    open?.let { closeInternal(it, null) }
  }

  /** reason null: closed on request (no event); otherwise the port went away on its own. */
  @Synchronized
  private fun closeInternal(current: OpenPort, reason: String?) {
    if (open !== current) return
    open = null
    try {
      current.io.setListener(null)
      current.io.stop()
    } catch (_: Exception) {
    }
    try {
      current.port.close()
    } catch (_: Exception) {
    }
    if (reason != null) listener?.onSerialClosed(current.id, reason)
  }
}
