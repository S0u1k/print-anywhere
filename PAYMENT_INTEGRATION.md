# POCKETPRINT BRIDGE — PAYMENT INTEGRATION SPECIFICATION

This document outlines the payment architecture, financial data models, and verification standards for PocketPrint Bridge stations.

---

## 1. Principles of Payment Integrity

1. **Zero Falsification**:
   - The application NEVER simulates or fakes a successful online payment transaction.
   - If an online payment provider (e.g. Razorpay, Stripe) is not configured with live API credentials, the UI marks online payments as unavailable and directs customers to **Pay at Counter**.
2. **Server-Authoritative Calculations**:
   - Total prices are strictly recalculated on the server (`calculateOrderPricingServer`).
   - The server never trusts financial numbers, discounts, or subtotals sent by the customer's web browser.
3. **Integer Currency Representation**:
   - All monetary values are represented as integer **paise** (1 Rupee = 100 paise) or cents to prevent floating-point rounding errors.
   - Example: ₹2.50 = `250` paise.

---

## 2. Supported Payment Methods

### Method 1: Pay at Counter (Default / Zero-Config)
- **Workflow**:
  1. Customer selects **Pay at Counter** in the order screen.
  2. Order is created with `paymentMethod = 'PAY_AT_COUNTER'` and `paymentStatus = 'PAID_COUNTER'` (or pending verification).
  3. Customer receives a unique **4-digit Pickup Code** (e.g., `4829`).
  4. When the customer arrives at the desk, the operator verifies the pickup code, collects cash or scanned QR UPI payment, and clicks **Print All** or **Mark Paid**.
- **Benefits**:
  - Requires zero third-party payment gateway accounts.
  - Zero transaction fees.
  - Immediate deployment for any print shop, kiosk, or college campus.

---

### Method 2: Verified Online Payment (Razorpay / Stripe)
- **Configuration**:
  - Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in `.env`.
- **Workflow**:
  1. Customer selects **Online Payment**.
  2. Server creates an order on the payment provider API with the server-verified amount.
  3. Customer completes UPI/Card checkout in the checkout modal.
  4. The payment provider sends an asynchronous HTTP POST webhook to `/api/payments/webhook`.
  5. The server validates the cryptographic HMAC signature (`X-Razorpay-Signature`).
  6. Server marks the order `paymentStatus = 'PAID_ONLINE'` and automatically advances `printStatus = 'QUEUED'`.

> [!CAUTION]
> An order is NEVER marked as paid based solely on a frontend redirect or client-side callback. Only a verified server-to-server webhook callback can authorize the order.

---

## 3. Station Pricing Schema

Every station owner configures their own rates under **Pricing & Hardware Configuration**:

```json
{
  "blackWhitePerPagePaise": 200,
  "colorPerPagePaise": 1000,
  "duplexPerPagePaise": 150,
  "a3SurchargePaise": 500,
  "minOrderAmountPaise": 200,
  "currency": "INR",
  "enablePayAtCounter": true,
  "enableOnlinePayment": false
}
```
