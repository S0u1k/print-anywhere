# POCKETPRINT BRIDGE — QR PRINT ARCHITECTURE

> **Document Version**: 2.0.0  
> **Target Hardware**: Canon PIXMA MG2570S  
> **Production URL**: [print-anywhere-three.vercel.app](https://print-anywhere-three.vercel.app/)  
> **Repository**: [github.com/S0u1k/print-anywhere](https://github.com/S0u1k/print-anywhere)

---

## 1. Dual QR Architecture Overview

PocketPrint Bridge incorporates two distinct, non-overlapping QR code subsystems to deliver high-security hardware pairing and zero-friction customer kiosk printing:

```mermaid
flowchart TD
    subgraph TypeA["TYPE A: Device Pairing QR"]
        PhoneA["Android Phone Gateway"] -->|Generates Session| RelayA["Cloud Relay (/api/pairing)"]
        RelayA -->|Ephemeral Token / 2 min expiry| QrA["Dynamic Pairing QR & 8-Digit PIN"]
        LaptopA["Windows Laptop"] -->|Scans QR / Inputs PIN| RelayA
        RelayA -->|Binds Workspace ID| SharedWorkspace["Unified Operator Workspace"]
    end

    subgraph TypeB["TYPE B: Printer Station QR"]
        StationOwner["Station Owner / Shop Operator"] -->|Configures Station| StationEntity["Station Entity (/api/stations)"]
        StationEntity -->|Generates Persistent Slug| StationQr["Permanent Station QR Poster"]
        Customer["Customer (Android/iOS/PC Camera)"] -->|Scans Poster QR| CustomerWeb["Customer Web Portal (/print/:slug)"]
        CustomerWeb -->|Uploads PDF/Images| CloudRelay["Cloud Relay (/api/orders)"]
        CloudRelay -->|Routes Order| SharedWorkspace
    end
```

### Comparative Analysis:

| Architectural Metric | Type A: Device Pairing QR | Type B: Printer Station QR |
| :--- | :--- | :--- |
| **Purpose** | Link physical laptop & phone to same workspace | Allow customers to print documents self-service |
| **Audience** | Station owner / print shop staff | Walk-in customers & public users |
| **Lifespan** | Ephemeral (Expires in 2-10 minutes) | Persistent (Active until owner regenerates/revokes) |
| **Payload** | One-time pairing session ID & cryptographic token | Public URL (`https://.../print/:stationSlug`) |
| **Permissions Granted** | High (Device registration & spooler execution) | Zero (Guest order submission only) |
| **Authentication** | Workspace claim handshake & token exchange | Anonymous guest customer session |
| **Database Path** | `/pairingSessions/{sessionId}` | `/stations/{stationId}` & `/orders/{orderId}` |

---

## 2. Type A: Device Pairing Engine

1. **Generation**:
   - Initiator device sends `POST /api/pairing/session`.
   - Generates collision-resistant 8-character code (e.g., `4829-1053`) and unique `qrToken`.
   - Stores session with `PENDING` status, `expiresAt = Date.now() + 10 * 60 * 1000`.
2. **Scanning & Verification**:
   - Claimer device opens camera via HTML5 `getUserMedia`.
   - Continuous frame scanning via `jsqr` decodes `{ sessionId, qrToken, pairingCode }`.
   - Claimer sends `POST /api/pairing/claim`.
   - Server validates token, associates claimer device, sets status to `CLAIMED`, and emits `pairing:claimed` over Socket.IO.
3. **Completion**:
   - Initiator confirms and exchanges workspace tokens.
   - Status updates to `COMPLETED`. Both devices synchronize to the same `workspaceId`.

---

## 3. Type B: Printer Station QR-to-Print Engine

1. **Station Identity & Slugs**:
   - Station owners create stations via `POST /api/stations`.
   - Each station receives a unique, human-readable slug (e.g., `campus-hub-1`).
   - The public QR poster encodes: `https://print-anywhere-three.vercel.app/print/campus-hub-1`.
   - Zero private secrets or admin credentials are embedded in the QR payload.
2. **Customer Order Lifecycle**:
   - Customer scans QR code with any standard camera application (iOS Camera, Google Lens, Chrome, etc.).
   - Browser opens `/print/:stationSlug`.
   - Client requests `GET /api/station-public/:slug`.
   - Server returns public station metadata, printer online status, and rate card.
   - Customer uploads PDF, JPG, or PNG files via `POST /api/orders/upload`.
   - Server validates file integrity, inspects PDF page count, and returns document IDs.
   - Customer configures copies, color mode, paper size, and duplex options.
   - Server calculates price via `POST /api/orders/calculate-price` (client amount is never trusted).
   - Customer places order (`POST /api/orders/create`), generating an Order # (`PP-000123`), 4-digit pickup code (`4829`), and customer token.
   - Customer tracking page streams live status updates from `ORDER_RECEIVED` to `COMPLETED`.
3. **Operator Control & Spooling**:
   - Operator views incoming orders on the Live Station Dashboard.
   - Operator clicks **Print All** or **Print File**.
   - Cloud Relay converts order documents into `PrintJob`s and dispatches them via Socket.IO to the physical printer gateway (Mode A Windows Agent or Mode B Android USB Gateway).
   - Physical printer driver processes the job on the Canon PIXMA MG2570S.

---

## 4. Security & Data Protection Guarantees

1. **Zero Secret Exposure**:
   - Public station QR codes contain only the station's public URL.
   - Administrative endpoints (`/api/stations/*`) require session authentication (JWT / Workspace token).
2. **Customer Privacy**:
   - Order tracking endpoints (`/api/orders/track/:orderId`) enforce token matching (`?token=customerToken`).
   - Customers cannot view other customers' orders or document names.
3. **Automated Document Retention**:
   - Customer files are retained for the station's configured retention window (default: 24 hours).
   - Expired files are automatically cleaned up from temporary storage to prevent disk exhaustion.
