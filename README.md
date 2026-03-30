# Connect-App: Phase 1 Patient ↔ Clinic Chat

This project is a **chat-only** phase-1 implementation for:
- Patient Portal Chat (Borna Care side)
- Clinic Inbox (Borna Connect admin side)

It includes:
- A lightweight backend chat API
- Real-time updates via **SSE** (with polling fallback)
- A simple patient web UI and admin web UI

## 1) Prerequisites

- Node.js 18+ (Node 20 recommended)

Check your version:

```bash
node -v
```

## 2) Start the backend server

From repo root:

```bash
node backend/src/server.js
```

Expected output:

```text
Chat API running on http://localhost:3000
```

Health check:

```bash
curl http://localhost:3000/health
```

Expected response (example):

```json
{"ok":true,"serverTime":"2026-03-30T00:00:00.000Z"}
```

## 3) Serve the frontend files

Because frontend files use ES modules, serve them with a static HTTP server (do not use `file://`).

### Option A: Python static server (no install)

In terminal tab/window #2 from repo root:

```bash
python3 -m http.server 5173
```

Then open:
- Patient UI: `http://localhost:5173/frontend/patient/`
- Admin UI: `http://localhost:5173/frontend/admin/`

### Option B: Node static server (if you prefer)

```bash
npx serve . -l 5173
```

Then open the same URLs above.

## 4) Demo flow (end-to-end)

1. Open **patient UI** and **admin UI** in two browser tabs/windows.
2. From patient side, send a message.
3. Confirm it appears in the admin inbox conversation list/thread.
4. Reply from admin side.
5. Confirm patient receives reply in real time.

## 5) Seed/demo identities used in current phase

The backend uses in-memory seed data:

- Patient:
  - `patientId = patient-1`
- Clinics:
  - `clinic-1` (Downtown)
  - `clinic-2` (Lakeside)
- Admin:
  - `admin-1` belongs to `clinic-1`

The current sample UIs are wired to `patient-1` and `clinic-1`.

## 6) Useful API checks

### Get patient conversation (auto-create if missing)

```bash
curl "http://localhost:3000/api/patient/conversation?patientId=patient-1&clinicId=clinic-1"
```

### Get admin conversation list

```bash
curl "http://localhost:3000/api/admin/conversations?clinicId=clinic-1&adminUserId=admin-1"
```

### Send a message (example)

```bash
curl -X POST "http://localhost:3000/api/messages" \
  -H "Content-Type: application/json" \
  -d '{
    "conversationId":"<PUT_CONVERSATION_ID_HERE>",
    "senderType":"patient",
    "senderId":"patient-1",
    "messageText":"Hello clinic",
    "idempotencyKey":"demo-1"
  }'
```

## 7) Current limitations (phase 1)

- In-memory data store only (data resets on server restart)
- No formal authentication middleware yet (IDs are demo values)
- No file attachments, voice/video, SMS, or email

## 8) Troubleshooting

- **Blank frontend page**: make sure you are using `http://localhost:5173/...`, not opening HTML directly from disk.
- **No real-time updates**: check backend is running on `:3000`; SSE falls back to polling every 3 seconds if stream drops.
- **403 unauthorized**: verify patient/admin ID and clinic combination matches seed access rules.
