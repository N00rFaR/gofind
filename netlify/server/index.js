// Netlify Server entry: runs the GoFind API (Express) for every /api/* request.
// The front end in public/ is served as static files by Netlify.
import { onStart, onShutdown } from '@netlify/server';
import app from '../../server/app.js';
import { ensureSeeded, closeDatabase } from '../../server/db.js';
import { closeAll as closeLiveUpdates } from '../../server/events.js';
import { activeProvider } from '../../server/auth.js';

export const config = {
  path: '/api/*',
};

// Create the test accounts (when DEV_ACCOUNT_PASSWORD is set). This never
// throws: if the database is not reachable yet, sign-in retries it later.
onStart(async () => {
  await ensureSeeded();
});

app.listen(process.env.PORT || 3000, () => {
  console.log(`GoFind API listening on port ${process.env.PORT || 3000} (sign-in: ${activeProvider().label})`);
});

onShutdown(async ({ drained }) => {
  // Browsers' EventSource reconnects on its own, to a fresh instance.
  closeLiveUpdates();
  await drained;
  await closeDatabase();
});

// Never let one bad request take the whole server down.
process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
