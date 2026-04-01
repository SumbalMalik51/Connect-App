const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;

/**
 * In-memory phase-1 store. Replace with a DB repository in production.
 */
const db = {
  clinics: [
    { clinicId: 'clinic-1', clinicName: 'Borna Downtown Clinic' },
    { clinicId: 'clinic-2', clinicName: 'Borna Lakeside Clinic' },
  ],
  patients: [
    {
      patientId: 'patient-1',
      patientName: 'Alex Johnson',
      patientPortalAccountId: 'portal-1',
      clinicIds: ['clinic-1', 'clinic-2'],
    },
  ],
  adminUsers: [
    { adminUserId: 'admin-1', clinicId: 'clinic-1', name: 'Nina Patel', role: 'staff' },
    { adminUserId: 'admin-2', clinicId: 'clinic-2', name: 'Diego Rivera', role: 'staff' },
  ],
  conversations: [],
  messages: [],
  idempotencyKeys: new Set(),
};

const sseClients = {
  // clinicId => Set(response)
  byClinic: new Map(),
  // patientId => Set(response)
  byPatient: new Map(),
};

function json(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

function serveFile(res, filePath, contentType = 'text/plain') {
  try {
    const content = fs.readFileSync(filePath);
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('File not found');
  }
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
  });
}

function now() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function getConversation(patientId, clinicId) {
  return db.conversations.find((c) => c.patientId === patientId && c.clinicId === clinicId);
}

function authorizePatient(patientId, clinicId) {
  const patient = db.patients.find((p) => p.patientId === patientId);
  return Boolean(patient && patient.clinicIds.includes(clinicId));
}

function authorizeAdmin(adminUserId, clinicId) {
  const admin = db.adminUsers.find((a) => a.adminUserId === adminUserId);
  return Boolean(admin && admin.clinicId === clinicId);
}

function sendSSE(stream, event, payload) {
  stream.write(`event: ${event}\n`);
  stream.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function broadcastMessage(message) {
  const conversation = db.conversations.find((c) => c.conversationId === message.conversationId);
  if (!conversation) return;

  const clinicSubs = sseClients.byClinic.get(conversation.clinicId) || new Set();
  clinicSubs.forEach((res) => sendSSE(res, 'message.created', message));

  const patientSubs = sseClients.byPatient.get(conversation.patientId) || new Set();
  patientSubs.forEach((res) => sendSSE(res, 'message.created', message));
}

function unreadCountForAdmin(conversationId) {
  return db.messages.filter((m) => m.conversationId === conversationId && m.senderType === 'patient' && !m.readAt).length;
}

function unreadCountForPatient(conversationId) {
  return db.messages.filter((m) => m.conversationId === conversationId && m.senderType === 'admin' && !m.readAt).length;
}

function listConversationMessages(conversationId) {
  return db.messages
    .filter((m) => m.conversationId === conversationId)
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt));
}

function createChatServer() {
  return http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const method = req.method;

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  // Serve browser pages directly from backend
  if (method === 'GET' && (url.pathname === '/' || url.pathname === '/patient' || url.pathname === '/patient/')) {
    return serveFile(res, path.join(__dirname, '../../frontend/patient/index.html'), 'text/html');
  }
  if (method === 'GET' && (url.pathname === '/admin' || url.pathname === '/admin/')) {
    return serveFile(res, path.join(__dirname, '../../frontend/admin/index.html'), 'text/html');
  }
  if (method === 'GET' && (url.pathname === '/patient-chat.js' || url.pathname === '/patient/patient-chat.js')) {
    return serveFile(res, path.join(__dirname, '../../frontend/patient/patient-chat.js'), 'application/javascript');
  }
  if (method === 'GET' && (url.pathname === '/clinic-inbox.js' || url.pathname === '/admin/clinic-inbox.js')) {
    return serveFile(res, path.join(__dirname, '../../frontend/admin/clinic-inbox.js'), 'application/javascript');
  }

  // Health
  if (method === 'GET' && url.pathname === '/health') {
    return json(res, 200, { ok: true, serverTime: now() });
  }

  // SSE subscription endpoint (WebSocket alternative for phase 1)
  // /events?scope=patient&patientId=... or /events?scope=clinic&clinicId=...
  if (method === 'GET' && url.pathname === '/events') {
    const scope = url.searchParams.get('scope');
    const clinicId = url.searchParams.get('clinicId');
    const patientId = url.searchParams.get('patientId');

    if (scope === 'clinic' && clinicId) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
        'Cache-Control': 'no-cache',
      });
      if (!sseClients.byClinic.has(clinicId)) sseClients.byClinic.set(clinicId, new Set());
      sseClients.byClinic.get(clinicId).add(res);
      sendSSE(res, 'connected', { scope, clinicId, at: now() });
      req.on('close', () => sseClients.byClinic.get(clinicId)?.delete(res));
      return;
    }

    if (scope === 'patient' && patientId) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
        'Cache-Control': 'no-cache',
      });
      if (!sseClients.byPatient.has(patientId)) sseClients.byPatient.set(patientId, new Set());
      sseClients.byPatient.get(patientId).add(res);
      sendSSE(res, 'connected', { scope, patientId, at: now() });
      req.on('close', () => sseClients.byPatient.get(patientId)?.delete(res));
      return;
    }

    return json(res, 400, { error: 'Invalid event scope or identity' });
  }

  // Admin: list conversations for clinic
  // GET /api/admin/conversations?clinicId=...&adminUserId=...
  if (method === 'GET' && url.pathname === '/api/admin/conversations') {
    const clinicId = url.searchParams.get('clinicId');
    const adminUserId = url.searchParams.get('adminUserId');
    if (!clinicId || !adminUserId) return json(res, 400, { error: 'clinicId and adminUserId are required' });
    if (!authorizeAdmin(adminUserId, clinicId)) return json(res, 403, { error: 'Unauthorized clinic access' });

    const conversations = db.conversations
      .filter((c) => c.clinicId === clinicId)
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
      .map((c) => {
        const patient = db.patients.find((p) => p.patientId === c.patientId);
        const lastMessage = listConversationMessages(c.conversationId).at(-1) || null;
        return {
          ...c,
          patientName: patient?.patientName || 'Unknown Patient',
          latestMessagePreview: lastMessage?.messageText || '',
          unreadForAdmin: unreadCountForAdmin(c.conversationId),
        };
      });

    return json(res, 200, { conversations });
  }

  // Patient: get or create conversation by selected clinic
  // GET /api/patient/conversation?patientId=...&clinicId=...
  if (method === 'GET' && url.pathname === '/api/patient/conversation') {
    const patientId = url.searchParams.get('patientId');
    const clinicId = url.searchParams.get('clinicId');
    if (!patientId || !clinicId) return json(res, 400, { error: 'patientId and clinicId are required' });
    if (!authorizePatient(patientId, clinicId)) return json(res, 403, { error: 'Unauthorized clinic selection' });

    let conversation = getConversation(patientId, clinicId);
    if (!conversation) {
      conversation = {
        conversationId: makeId('conv'),
        clinicId,
        patientId,
        status: 'open',
        createdAt: now(),
        updatedAt: now(),
        lastMessageAt: now(),
      };
      db.conversations.push(conversation);
    }

    return json(res, 200, {
      conversation,
      messages: listConversationMessages(conversation.conversationId),
      unreadForPatient: unreadCountForPatient(conversation.conversationId),
    });
  }

  // Shared: send message
  // POST /api/messages
  if (method === 'POST' && url.pathname === '/api/messages') {
    try {
      const body = await parseBody(req);
      const { conversationId, senderType, senderId, messageText, idempotencyKey } = body;

      if (!conversationId || !senderType || !senderId || !messageText) return json(res, 400, { error: 'Missing required fields' });
      if (!['patient', 'admin'].includes(senderType)) return json(res, 400, { error: 'senderType must be patient or admin' });
      if (!messageText.trim()) return json(res, 400, { error: 'Empty messages are not allowed' });

      const conversation = db.conversations.find((c) => c.conversationId === conversationId);
      if (!conversation) return json(res, 404, { error: 'Conversation not found' });

      if (senderType === 'patient' && !authorizePatient(senderId, conversation.clinicId)) return json(res, 403, { error: 'Patient unauthorized' });
      if (senderType === 'admin' && !authorizeAdmin(senderId, conversation.clinicId)) return json(res, 403, { error: 'Admin unauthorized' });

      if (idempotencyKey) {
        const unique = `${conversationId}:${idempotencyKey}`;
        if (db.idempotencyKeys.has(unique)) return json(res, 200, { duplicate: true });
        db.idempotencyKeys.add(unique);
      }

      const sentAt = now();
      const message = {
        messageId: makeId('msg'),
        conversationId,
        senderType,
        senderId,
        messageText: messageText.trim(),
        sentAt,
        readAt: null,
        deliveryStatus: 'sent',
      };
      db.messages.push(message);

      conversation.lastMessageAt = sentAt;
      conversation.updatedAt = sentAt;

      broadcastMessage(message);

      return json(res, 201, { message });
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
  }

  // Mark messages as read
  // POST /api/messages/read
  if (method === 'POST' && url.pathname === '/api/messages/read') {
    try {
      const body = await parseBody(req);
      const { conversationId, actorType, actorId } = body;

      if (!conversationId || !actorType || !actorId) return json(res, 400, { error: 'Missing required fields' });
      if (!['patient', 'admin'].includes(actorType)) return json(res, 400, { error: 'actorType must be patient or admin' });

      const conversation = db.conversations.find((c) => c.conversationId === conversationId);
      if (!conversation) return json(res, 404, { error: 'Conversation not found' });

      if (actorType === 'patient' && !authorizePatient(actorId, conversation.clinicId)) return json(res, 403, { error: 'Patient unauthorized' });
      if (actorType === 'admin' && !authorizeAdmin(actorId, conversation.clinicId)) return json(res, 403, { error: 'Admin unauthorized' });

      const readAt = now();
      let updated = 0;
      db.messages.forEach((m) => {
        if (m.conversationId !== conversationId) return;
        const oppositeSender = actorType === 'patient' ? 'admin' : 'patient';
        if (m.senderType === oppositeSender && !m.readAt) {
          m.readAt = readAt;
          m.deliveryStatus = 'read';
          updated += 1;
        }
      });

      return json(res, 200, { updated });
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
  }

  // Polling fallback: recent messages after timestamp
  // GET /api/messages/poll?conversationId=...&after=ISO
  if (method === 'GET' && url.pathname === '/api/messages/poll') {
    const conversationId = url.searchParams.get('conversationId');
    const after = url.searchParams.get('after');
    if (!conversationId || !after) return json(res, 400, { error: 'conversationId and after are required' });

    const messages = listConversationMessages(conversationId).filter((m) => m.sentAt > after);
    return json(res, 200, { messages });
  }

  return json(res, 404, { error: 'Not found' });
  });
}

const server = createChatServer();

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Chat API running on http://localhost:${PORT}`);
  });
}

module.exports = { createChatServer };
