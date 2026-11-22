# POCKETPRINT BRIDGE — STATION QR SETUP & TECHNICAL SPECIFICATION

This document details the generation, verification, URL slug resolution, and security policies governing **Type B (Printer Station QR)** codes.

---

## 1. Technical Anatomy of a Station QR

A Station QR code is a persistent, public pointer that allows walk-in customers to reach a specific station's self-service printing web application.

```
Format: URL
Target: https://print-anywhere-three.vercel.app/print/<STATION_SLUG>
Example: https://print-anywhere-three.vercel.app/print/central-library-1
```

### QR Code Generator Parameters:
- **Renderer**: `QRCode.toCanvas` / `QRCode.toDataURL` (`qrcode` v1.5.4).
- **Error Correction Level**: Medium (`M` - 15% recovery) or High (`H` - 30% recovery for high-noise printed posters).
- **Color Contrast**: Pure Dark `#000000` on Pure Light `#FFFFFF` to ensure instant decoding under dim lighting conditions across low-end mobile camera sensors.

---

## 2. Public vs Administrative Boundary

> [!IMPORTANT]
> The public station QR code MUST NEVER contain administrative access tokens, database credentials, or permanent device keys.

- **Public Endpoint**: `GET /api/station-public/:slug`
  - Returns only safe station presentation metadata: `name`, `slug`, `location`, `isActive`, `pricing`, `supportedFormats`.
  - Returns target printer name and online/offline status.
  - Strips all internal hashes (`ownershipKeyHash`, `recoveryKeyHash`, `stationQrToken`).
- **Owner Endpoint**: `PATCH /api/stations/:id`
  - Modifies pricing, target printer binding, or station status.
  - Requires valid session authentication (`Bearer <JWT>` or guest workspace authorization).

---

## 3. Station Slug Resolution & Collision Handling

When an operator names their station (e.g., "Campus Library Hub"):
1. The server normalizes the string:
   ```ts
   const cleanSlug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
   ```
2. The server verifies uniqueness in `DataStore`:
   - If `campus-library-hub` exists, it appends `-1`, `-2`, etc.
3. Slugs can be customized anytime from the operator dashboard under **Pricing & Hardware Configuration**.

---

## 4. QR Poster Generation & Physical Print Specifications

The Operator Dashboard provides an embedded, styled A4 print layout:
- **Header**: Station name and brand identifier.
- **Center**: 200x200px high-contrast QR code.
- **Call-to-Action**: "SCAN → UPLOAD → PREVIEW → PRINT".
- **Instructions**: "Works on Android, iPhone, Windows & Mac without installing any app".
- **Footer**: Live rate cards (B&W rate, Color rate, Paper size).

### Printing the Poster:
- Click **Print A4 Poster** in the dashboard.
- Standard `@media print` rules hide the navigation bar, sidebars, and control buttons, printing only the clean white poster.

---

## 5. Security Regeneration & Revocation

If a printed poster is defaced, stolen, or placed in an unauthorized location:
1. Open **Station QR Poster & Links** in the Operator Dashboard.
2. Click **Regenerate Station QR**:
   - The server issues a new cryptographic `stationQrToken`.
   - The operator can optionally change the station slug.
   - Any previous QR poster scanning attempts will be rejected with an informative error message:
     *"This QR code has been revoked or expired. Please scan the current poster at the counter."*
