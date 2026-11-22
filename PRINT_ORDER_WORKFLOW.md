# POCKETPRINT BRIDGE — PRINT ORDER WORKFLOW

This document outlines the complete end-to-end data flow and state machine of a print order from initial customer scanning to final paper delivery from the **Canon PIXMA MG2570S**.

---

## 1. End-to-End Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Customer as Customer (Mobile Phone)
    participant Relay as PocketPrint Cloud Relay
    actor Operator as Station Operator (Dashboard)
    participant Agent as Print Gateway (Windows / Android)
    participant Printer as Canon PIXMA MG2570S

    Customer->>Customer: Scans Station QR Poster
    Customer->>Relay: GET /api/station-public/:slug
    Relay-->>Customer: Returns station details, status & rates
    
    Customer->>Relay: POST /api/orders/upload (PDF/JPG/PNG)
    Relay-->>Customer: Returns analyzed documents & page counts
    
    Customer->>Customer: Selects color, copies, duplex
    Customer->>Relay: POST /api/orders/calculate-price
    Relay-->>Customer: Returns verified integer paise total
    
    Customer->>Relay: POST /api/orders/create (Pay at counter / Online)
    Relay-->>Customer: Returns Order # (PP-000123), Pickup Code (4829), Token
    
    Relay-)Operator: Live queue updates with Order #PP-000123
    Customer->>Operator: Approaches counter & gives Pickup Code #4829
    
    Operator->>Operator: Verifies code & accepts payment
    Operator->>Relay: POST /api/stations/:id/orders/:orderId/action (PRINT_ALL)
    
    Relay->>Agent: Dispatches job:incoming via Socket.IO
    Agent->>Relay: Downloads document with single-use token
    Agent->>Printer: Sends raw raster / win32 spool data via USB
    
    Printer-->>Agent: Paper feeding -> Print Head moves -> Output delivered
    Agent->>Relay: Reports SPOOLER_COMPLETED / PRINTING
    Relay-)Customer: Live tracker updates: READY_FOR_PICKUP / COMPLETED
    Operator->>Customer: Hands over physical printouts
```

---

## 2. Order Print State Machine

An order transitions through clearly defined statuses:

```mermaid
stateDiagram-v2
    [*] --> ORDER_RECEIVED
    ORDER_RECEIVED --> WAITING_FOR_PAYMENT: Online Payment Required
    ORDER_RECEIVED --> QUEUED: Pay at Counter Selected
    WAITING_FOR_PAYMENT --> QUEUED: Online Webhook / Counter Verified
    QUEUED --> PROCESSING: Operator approves / Spooler prepares
    PROCESSING --> PRINTING: Driver actively transmitting data
    PRINTING --> READY_FOR_PICKUP: Physical printout delivered to tray
    READY_FOR_PICKUP --> COMPLETED: Customer collects order
    QUEUED --> CANCELLED: Operator / Customer cancellation
    PRINTING --> FAILED: Hardware paper jam / ink error
```

### Status Definitions:
- **`ORDER_RECEIVED`**: Order logged into the database; files stored and verified.
- **`WAITING_FOR_PAYMENT`**: Awaiting verified payment webhook callback.
- **`QUEUED`**: Order approved and waiting for printer gateway transmission.
- **`PROCESSING`**: Document rendered to device raster or spooled into Windows memory.
- **`PRINTING`**: Print head actively printing on the Canon PIXMA MG2570S.
- **`READY_FOR_PICKUP`**: Printing complete; documents ready on the counter tray.
- **`COMPLETED`**: Customer has collected their order.
- **`CANCELLED`**: Cancelled by customer or operator prior to printing.
- **`FAILED`**: Hardware error reported by the print driver (e.g., out of paper, paper jam).

---

## 3. Real-Time Telemetry & Customer Feedback

The customer tracking screen (`/order/:orderId?token=...`) polls `/api/orders/track/:orderId` every 3.5 seconds.
- Every state transition is recorded as an immutable **`OrderAuditEvent`** with an actor (`CUSTOMER`, `OPERATOR`, `GATEWAY`, `SYSTEM`) and message.
- The customer sees an animated live stepper that transitions automatically without requiring manual page reloads.
