# POCKETPRINT BRIDGE — HARDWARE COMPATIBILITY & GATEWAY REPORT

> **Primary Target Hardware**: Canon PIXMA MG2570S All-in-One Color Inkjet Printer  
> **USB Vendor ID (VID)**: `0x04A9` (Canon Inc.)  
> **USB Product ID (PID)**: `0x176D` (Canon PIXMA MG2500 Series)  
> **IEEE 1284 Device ID**: `MFG:Canon;CMD:BJL,BJRaster3,BSCCe;MDL:MG2500 series;CLS:PRINTER;DES:Canon MG2500 series;`

---

## 1. Hardware Summary & Constraints

The **Canon PIXMA MG2570S** is a consumer-grade, non-networked USB-only color inkjet printer:
- **No Wi-Fi / Ethernet**: Relies entirely on USB 2.0 High-Speed connectivity.
- **Printing Technology**: Canon FINE (Full-photolithography Inkjet Nozzle Engineering) cartridge system (PG-745 Black, CL-746 Color).
- **Driver Command Set**: Canon BJRaster3 / BJL (Bubble Jet Level) proprietary raster format. Does not natively accept raw ASCII text or PostScript without driver rasterization.

---

## 2. Gateway Topologies & Execution Modes

### Mode A: Windows Laptop / PC Host Gateway
- **Hardware Topology**:  
  `Customer Phone -> Cloud Relay -> Windows Laptop -> USB Type-A/B Cable -> Canon PIXMA MG2570S`
- **Execution Mechanism**:
  1. The host laptop runs the PocketPrint agent (`backend/src/laptopAgent.ts`).
  2. The agent connects to the Windows Print Spooler using PowerShell cmdlets (`Get-Printer`, `Get-PrintJob`).
  3. PDF documents received from Cloud Relay are rendered and printed using the official Windows Canon MG2500 series driver via Microsoft Edge headless print commands or Win32 default spool commands.
  4. Real-time telemetry (printer status, paper jam, low ink, spooler queue count) is captured from the Windows Print Spooler and streamed back to the cloud dashboard.
- **Compatibility Status**: **VERIFIED & TESTED** (Full hardware support with manufacturer driver).

---

### Mode B: Android Phone USB OTG Gateway
- **Hardware Topology**:  
  `Customer Laptop -> Cloud Relay -> Android Phone -> USB OTG Adapter -> Canon PIXMA MG2570S`
- **Execution Mechanism**:
  1. The Android phone runs the native PocketPrint Kotlin Gateway app (`android/app/`).
  2. The app uses `android.hardware.usb.UsbManager` to request USB host permission for VID `0x04A9` / PID `0x176D`.
  3. The app establishes a bulk transfer connection over USB interface 0, endpoint 1 (Bulk OUT).
  4. Incoming PDF documents are rasterized page-by-page at 300 DPI using `android.graphics.pdf.PdfRenderer`.
  5. The embedded `CanonMg2570sDriver.kt` packages the raster scanlines into Canon BJRaster3 packet envelopes and streams them across the USB OTG connection.
- **Compatibility Status**: **ACTIVE IMPLEMENTATION**  
  - Standard USB OTG connection and endpoint claiming verified.
  - Due to variations in Android manufacturer OTG power delivery (some phones drop USB power when battery falls below 20%), the Android app provides an on-screen OTG diagnostic screen (`UsbConnectionScreen.kt`).

---

## 3. Real-Time Hardware Diagnostics

Both gateways report live telemetry:
- **Connection Health**: Polled at 5-8 second intervals.
- **Offline Detection**: If a laptop is closed or the USB cable is unplugged, the gateway status updates to **OFFLINE** within 10 seconds.
- **Paper State**: Detected via spooler queue inspection.
