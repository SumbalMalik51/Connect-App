# Borna Connect Phase 1 Chat (Patient Portal ↔ Clinic Inbox)

## 1) System design overview

- **Goal:** Real-time, two-way chat between a patient in Borna Care and clinic staff in Borna Connect.
- **Channels included:** Chat only.
- **Channels excluded:** Voice, video, SMS, email, file sharing, AI summaries, group/internal chats.
- **Core architecture:**
  - Patient UI (portal) and Admin UI (clinic inbox)
  - Chat API (conversation + message endpoints)
  - Real-time transport via SSE (WebSocket alternative) with polling fallback
  - Access control at patient self-scope + clinic scope

## 2) Database schema (phase 1)

```sql
create table clinics (
  clinic_id text primary key,
  clinic_name text not null
);

create table patients (
  patient_id text primary key,
  patient_name text not null,
  patient_portal_account_id text not null unique
);

create table patient_clinic_links (
  patient_id text not null references patients(patient_id),
  clinic_id text not null references clinics(clinic_id),
  primary key (patient_id, clinic_id)
);

create table admin_users (
  admin_user_id text primary key,
  clinic_id text not null references clinics(clinic_id),
  name text not null,
  role text not null
);

create table conversations (
  conversation_id text primary key,
  clinic_id text not null references clinics(clinic_id),
  patient_id text not null references patients(patient_id),
  status text not null default 'open',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  unique (clinic_id, patient_id)
);

create table messages (
  message_id text primary key,
  conversation_id text not null references conversations(conversation_id),
  sender_type text not null check (sender_type in ('patient', 'admin')),
  sender_id text not null,
  message_text text not null,
  sent_at timestamptz not null default now(),
  read_at timestamptz,
  delivery_status text not null default 'sent'
);

create index idx_messages_conversation_sent_at on messages(conversation_id, sent_at);
```

## 3) API endpoints

- `GET /api/admin/conversations?clinicId=...&adminUserId=...`
  - Clinic-scoped inbox list with unread counts and latest preview.
- `GET /api/patient/conversation?patientId=...&clinicId=...`
  - Returns patient+clinic thread; auto-creates conversation if absent.
- `POST /api/messages`
  - Send message (`senderType`, `senderId`, `conversationId`, `messageText`, optional `idempotencyKey`).
- `POST /api/messages/read`
  - Marks opposite-party messages as read for a conversation.
- `GET /events?scope=patient|clinic&...`
  - Real-time subscription for new messages.
- `GET /api/messages/poll?conversationId=...&after=...`
  - Polling fallback if real-time stream drops.

## 4) Frontend component structure

### Patient Portal Chat
- `PatientChatContainer`
- `ClinicHeader`
- `MessageList`
- `MessageBubble`
- `MessageComposer`
- `ConnectionStateBanner`

### Clinic Inbox
- `ClinicInboxPage`
- `ConversationList`
- `ConversationListItem`
- `ChatThread`
- `ReplyComposer`
- `UnreadBadge`

## 5) Real-time event flow

1. Patient sends message via `POST /api/messages`.
2. API persists message, updates conversation timestamps.
3. API publishes `message.created` event to clinic and patient streams.
4. Admin inbox receives event and updates list/thread in-place.
5. Admin replies through same send endpoint.
6. Patient portal receives event and appends message.
7. If stream fails, each UI starts polling every 3 seconds.

## 6) Access control rules

- **Patient rules:**
  - Must match authenticated patient identity.
  - Must be linked to selected clinic.
  - Can only read/write in own patient+clinic conversations.
- **Admin rules:**
  - Must belong to clinic for requested inbox/conversation.
  - Cannot access other clinics’ conversations.
- **Global:**
  - Conversation uniqueness: one active thread per patient+clinic pair.
  - Empty messages rejected.
  - Unauthorized access returns `403`.

## 7) Step-by-step implementation plan

1. Define DB schema + indexes + uniqueness constraints.
2. Build conversation and message repositories/services.
3. Add HTTP endpoints with request validation.
4. Add auth guards and clinic-scoped checks.
5. Add real-time transport and event fanout.
6. Add polling fallback endpoint.
7. Build patient chat UI (selected clinic scoped).
8. Build admin inbox UI (clinic scoped list + thread).
9. Add read/unread updates on thread open.
10. Add tests for authorization, empty message, duplicate prevention, cross-clinic isolation.

## 8) Sample core backend service contract (clean code example)

```ts
interface SendMessageInput {
  conversationId: string;
  senderType: 'patient' | 'admin';
  senderId: string;
  messageText: string;
  idempotencyKey?: string;
}

async function sendMessage(input: SendMessageInput): Promise<Message> {
  validateNonEmpty(input.messageText);
  const conversation = await getConversationById(input.conversationId);
  assertSenderAuthorized(input.senderType, input.senderId, conversation.clinicId);
  if (input.idempotencyKey) await assertNotDuplicate(input.conversationId, input.idempotencyKey);
  const message = await createMessageRecord(input);
  await updateConversationLastMessageAt(input.conversationId, message.sentAt);
  await publishMessageCreated(message);
  return message;
}
```
