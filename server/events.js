// Server-Sent Events hub. Staff receive every report event; students only
// receive events about their own reports.
//
// Connections live in this server instance's memory. When several instances
// run at once, an event reaches the browsers connected to the same instance
// right away; the others pick the change up from the app's 30-second refresh.
const clients = new Set(); // { res, user, ping }

export function subscribe(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 4000\n\n');
  // Comment lines keep the connection (and any proxy in between) from going idle.
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  const client = { res, user: req.user, ping };
  clients.add(client);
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
export function publishReportEvent(event, payload, ownerId) {
  for (const c of clients) {
    if (c.user.role === 'staff') send(c, event, payload.staff);
    else if (c.user.id === ownerId && payload.owner) send(c, event, payload.owner);
  }
}

export function publishToUser(userId, event, data) {
  for (const c of clients) if (c.user.id === userId) send(c, event, data);
}

// Called when the instance shuts down: browsers reconnect to a fresh instance.
export function closeAll() {
  for (const c of clients) {
    clearInterval(c.ping);
    try { c.res.end(); } catch { /* already closed */ }
  }
  clients.clear();
}

export const clientCount = () => clients.size;
