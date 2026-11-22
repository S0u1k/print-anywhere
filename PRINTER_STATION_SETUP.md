# POCKETPRINT BRIDGE — PRINTER STATION OPERATOR SETUP GUIDE

This guide explains how a shop owner, librarian, college lab manager, or kiosk operator can set up and run an autonomous PocketPrint Station using a **Canon PIXMA MG2570S** printer.

---

## Prerequisites
1. **Physical Hardware**:
   - Canon PIXMA MG2570S Printer (with ink cartridges and A4 paper loaded).
   - Standard USB Type-A to Type-B printer cable.
   - Either:
     - **Windows Laptop/PC** with Canon MG2500 series drivers installed, OR
     - **Android Phone** with USB OTG adapter and the PocketPrint Gateway app.
2. **Web Dashboard**:
   - Access [print-anywhere-three.vercel.app](https://print-anywhere-three.vercel.app/) in your browser.

---

## 5-Step Operator Setup

### Step 1: Connect Your Printer Gateway
- **Option A (Windows Laptop Host)**:
  1. Plug the Canon printer into your laptop via USB.
  2. Verify that Windows detects "Canon MG2500 series Printer" under Devices and Printers.
  3. Start the laptop agent:
     ```bash
     npm --prefix backend run agent
     ```
  4. Your laptop will appear as an **ONLINE** Windows Host Gateway in the PocketPrint dashboard.
- **Option B (Android Phone USB OTG Gateway)**:
  1. Plug the USB OTG adapter into your phone and connect the printer cable.
  2. Open the PocketPrint Android Gateway app and grant USB host permission when prompted.
  3. Your phone will register as an **ONLINE** Android USB Gateway.

---

### Step 2: Open Station Management
1. Log into PocketPrint Bridge or continue using your Guest Workspace.
2. Click **Printer Station (QR)** in the sidebar or mobile menu.
3. Your workspace is automatically provisioned with a default station (e.g. `station-xxxx`).
4. Click **Pricing & Hardware Configuration** to customize:
   - **Station Name**: e.g., "Main Library Print Kiosk" or "QuickPrint Cyber Cafe".
   - **Target Printer**: Select your Canon PIXMA MG2570S from the dropdown.

---

### Step 3: Configure Your Pricing Rates
Under **Pricing & Hardware Configuration**, set your rates:
- **Black & White Rate per Page**: e.g. `₹2.00`
- **Color Rate per Page**: e.g. `₹10.00`
- **Duplex Rate per Side**: e.g. `₹1.50`
- **Minimum Order Amount**: e.g. `₹2.00`
- Click **Save Station Pricing & Settings**.

---

### Step 4: Print and Display Your Station QR Poster
1. Go to the **Station QR Poster & Links** tab.
2. You will see a live preview of your station's branded A4 poster:
   - Includes your station name, big high-contrast QR code, step-by-step instructions, and rate cards.
3. Click **Print A4 Poster**:
   - Your browser's print dialog will open with print-optimized CSS.
   - Print the poster on your Canon PIXMA MG2570S and place it on your service counter or shop front window.
4. You can also click **Download QR PNG** to design custom banners or stickers.

---

### Step 5: Process Customer Orders
1. Open the **Live Order Queue** tab on your laptop or phone.
2. When walk-in customers scan the poster and place an order, it appears live in the queue with:
   - Order Number (e.g. `PP-000123`).
   - Customer Pickup Code (e.g. `4829`).
   - Document count, page breakdown, and total payable amount.
3. When the customer approaches your counter:
   - Verify their 4-digit pickup code.
   - Click **Print All** to dispatch the print jobs to your Canon printer.
   - Accept payment (cash/UPI) and click **Mark Paid**.
   - When printing finishes, click **Mark Ready** or **Complete**.
