const api = window.location.origin.startsWith('http') ? window.location.origin : 'http://localhost:3000';
const patientId = 'patient-1';
const clinicId = 'clinic-1';

const messagesEl = document.getElementById('messages');
const sendBtn = document.getElementById('send');
const msgInput = document.getElementById('msg');

let conversationId = null;
let latestTimestamp = new Date(0).toISOString();

function renderMessage(m) {
  const row = document.createElement('div');
  row.className = `row ${m.senderType}`;
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = `<div>${m.messageText}</div><small>${new Date(m.sentAt).toLocaleString()}</small>`;
  row.appendChild(bubble);
  messagesEl.appendChild(row);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

async function loadConversation() {
  const r = await fetch(`${api}/api/patient/conversation?patientId=${patientId}&clinicId=${clinicId}`);
  const data = await r.json();
  conversationId = data.conversation.conversationId;
  messagesEl.innerHTML = '';
  if (!data.messages.length) {
    messagesEl.innerHTML = '<p>No messages yet. Start the conversation.</p>';
  }
  data.messages.forEach((m) => {
    renderMessage(m);
    latestTimestamp = m.sentAt;
  });
}

async function sendMessage() {
  const text = msgInput.value.trim();
  if (!text) return;

  const res = await fetch(`${api}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      conversationId,
      senderType: 'patient',
      senderId: patientId,
      messageText: text,
      idempotencyKey: crypto.randomUUID(),
    }),
  });
  const data = await res.json();
  if (data.message) {
    renderMessage(data.message);
    latestTimestamp = data.message.sentAt;
  }
  msgInput.value = '';
}

function startRealtime() {
  const source = new EventSource(`${api}/events?scope=patient&patientId=${patientId}`);
  source.addEventListener('message.created', (evt) => {
    const message = JSON.parse(evt.data);
    if (message.conversationId !== conversationId || message.senderType !== 'admin') return;
    renderMessage(message);
    latestTimestamp = message.sentAt;
  });
  source.onerror = () => {
    source.close();
    setInterval(async () => {
      const r = await fetch(`${api}/api/messages/poll?conversationId=${conversationId}&after=${encodeURIComponent(latestTimestamp)}`);
      const d = await r.json();
      d.messages.forEach((m) => {
        if (m.senderType === 'admin') renderMessage(m);
        latestTimestamp = m.sentAt;
      });
    }, 3000);
  };
}

sendBtn.addEventListener('click', sendMessage);
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendMessage();
});

await loadConversation();
startRealtime();
