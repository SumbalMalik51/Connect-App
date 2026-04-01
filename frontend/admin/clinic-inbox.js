const api = window.location.origin.startsWith('http') ? window.location.origin : 'http://localhost:3000';
const clinicId = 'clinic-1';
const adminUserId = 'admin-1';

const listEl = document.getElementById('list');
const threadEl = document.getElementById('thread');
const sendBtn = document.getElementById('send');
const msgInput = document.getElementById('msg');

let conversations = [];
let selected = null;
let latestTimestamp = new Date(0).toISOString();

function renderConversations() {
  listEl.innerHTML = '';
  if (!conversations.length) {
    listEl.innerHTML = '<p style="padding:10px">No conversations yet.</p>';
    return;
  }

  conversations.forEach((c) => {
    const div = document.createElement('div');
    div.className = `item ${selected?.conversationId === c.conversationId ? 'active' : ''}`;
    div.innerHTML = `
      <div><strong>${c.patientName}</strong></div>
      <div>${c.latestMessagePreview || 'No messages yet'}</div>
      <small>${new Date(c.lastMessageAt).toLocaleString()} ${c.unreadForAdmin ? `<span class="unread">(${c.unreadForAdmin} unread)</span>` : ''}</small>
    `;
    div.onclick = () => selectConversation(c);
    listEl.appendChild(div);
  });
}

function appendMessage(m) {
  const row = document.createElement('div');
  row.className = `row ${m.senderType}`;
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = `<div>${m.messageText}</div><small>${new Date(m.sentAt).toLocaleString()}</small>`;
  row.appendChild(bubble);
  threadEl.appendChild(row);
  threadEl.scrollTop = threadEl.scrollHeight;
}

async function loadConversations() {
  const res = await fetch(`${api}/api/admin/conversations?clinicId=${clinicId}&adminUserId=${adminUserId}`);
  const data = await res.json();
  conversations = data.conversations;
  renderConversations();
}

async function selectConversation(conversation) {
  selected = conversation;
  renderConversations();
  const patientRes = await fetch(`${api}/api/patient/conversation?patientId=${conversation.patientId}&clinicId=${clinicId}`);
  const data = await patientRes.json();
  threadEl.innerHTML = '';
  data.messages.forEach((m) => {
    appendMessage(m);
    latestTimestamp = m.sentAt;
  });

  await fetch(`${api}/api/messages/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId: selected.conversationId, actorType: 'admin', actorId: adminUserId }),
  });

  await loadConversations();
}

async function sendMessage() {
  if (!selected) return;
  const text = msgInput.value.trim();
  if (!text) return;

  const res = await fetch(`${api}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      conversationId: selected.conversationId,
      senderType: 'admin',
      senderId: adminUserId,
      messageText: text,
      idempotencyKey: crypto.randomUUID(),
    }),
  });
  const data = await res.json();
  if (data.message) {
    appendMessage(data.message);
    latestTimestamp = data.message.sentAt;
    await loadConversations();
  }
  msgInput.value = '';
}

function startRealtime() {
  const source = new EventSource(`${api}/events?scope=clinic&clinicId=${clinicId}`);
  source.addEventListener('message.created', async (evt) => {
    const message = JSON.parse(evt.data);
    await loadConversations();
    if (selected?.conversationId === message.conversationId && message.senderType === 'patient') {
      appendMessage(message);
      latestTimestamp = message.sentAt;
    }
  });

  source.onerror = () => {
    source.close();
    setInterval(async () => {
      if (!selected) return;
      const r = await fetch(`${api}/api/messages/poll?conversationId=${selected.conversationId}&after=${encodeURIComponent(latestTimestamp)}`);
      const d = await r.json();
      d.messages.forEach((m) => {
        if (m.senderType === 'patient') appendMessage(m);
        latestTimestamp = m.sentAt;
      });
    }, 3000);
  };
}

sendBtn.onclick = sendMessage;
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendMessage();
});

await loadConversations();
startRealtime();
