'use strict';
// Server-Sent Events hub. Staff receive every report event; students only
// receive events about their own reports.
const clients = new Set(); // { res, user }

function subscribe(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 4000\n\n');
  const client = { res, user: req.user };
  clients.add(client);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(client);
  });
}

function send(client, event, data) {
  try {
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    clients.delete(client);
  }
}

// ownerId: the reporter of the report concerned.
function publishReportEvent(event, payload, ownerId) {
  for (const c of clients) {
    if (c.user.role === 'staff') send(c, event, payload.staff);
    else if (c.user.id === ownerId && payload.owner) send(c, event, payload.owner);
  }
}

function publishToUser(userId, event, data) {
  for (const c of clients) if (c.user.id === userId) send(c, event, data);
}

module.exports = { subscribe, publishReportEvent, publishToUser, clientCount: () => clients.size };
