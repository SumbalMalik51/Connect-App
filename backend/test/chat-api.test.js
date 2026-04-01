const test = require('node:test');
const assert = require('node:assert/strict');
const { createChatServer } = require('../src/server');

function startServer() {
  const server = createChatServer();
  return new Promise((resolve) => {
    server.listen(0, () => {
      const { port } = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${port}`,
      });
    });
  });
}

test('health endpoint returns ok', async (t) => {
  const { server, baseUrl } = await startServer();
  t.after(() => server.close());

  const response = await fetch(`${baseUrl}/health`);
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.ok, true);
});

test('patient conversation is auto-created and can send message', async (t) => {
  const { server, baseUrl } = await startServer();
  t.after(() => server.close());

  const convResponse = await fetch(`${baseUrl}/api/patient/conversation?patientId=patient-1&clinicId=clinic-1`);
  const convData = await convResponse.json();

  assert.equal(convResponse.status, 200);
  assert.ok(convData.conversation.conversationId);

  const sendResponse = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      conversationId: convData.conversation.conversationId,
      senderType: 'patient',
      senderId: 'patient-1',
      messageText: 'Hello from test',
      idempotencyKey: 'test-key-1',
    }),
  });

  const sendData = await sendResponse.json();
  assert.equal(sendResponse.status, 201);
  assert.equal(sendData.message.messageText, 'Hello from test');
});

test('rejects unauthorized admin access for another clinic', async (t) => {
  const { server, baseUrl } = await startServer();
  t.after(() => server.close());

  const response = await fetch(`${baseUrl}/api/admin/conversations?clinicId=clinic-2&adminUserId=admin-1`);
  const data = await response.json();

  assert.equal(response.status, 403);
  assert.equal(data.error, 'Unauthorized clinic access');
});

test('rejects empty message submission', async (t) => {
  const { server, baseUrl } = await startServer();
  t.after(() => server.close());

  const convResponse = await fetch(`${baseUrl}/api/patient/conversation?patientId=patient-1&clinicId=clinic-1`);
  const convData = await convResponse.json();

  const sendResponse = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      conversationId: convData.conversation.conversationId,
      senderType: 'patient',
      senderId: 'patient-1',
      messageText: '   ',
    }),
  });

  const sendData = await sendResponse.json();

  assert.equal(sendResponse.status, 400);
  assert.equal(sendData.error, 'Empty messages are not allowed');
});

test('idempotency key prevents duplicate messages', async (t) => {
  const { server, baseUrl } = await startServer();
  t.after(() => server.close());

  const convResponse = await fetch(`${baseUrl}/api/patient/conversation?patientId=patient-1&clinicId=clinic-1`);
  const convData = await convResponse.json();
  const payload = {
    conversationId: convData.conversation.conversationId,
    senderType: 'patient',
    senderId: 'patient-1',
    messageText: 'Duplicate-safe message',
    idempotencyKey: 'same-key',
  };

  const first = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const firstData = await first.json();

  const second = await fetch(`${baseUrl}/api/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const secondData = await second.json();

  assert.equal(first.status, 201);
  assert.ok(firstData.message.messageId);
  assert.equal(second.status, 200);
  assert.equal(secondData.duplicate, true);
});
