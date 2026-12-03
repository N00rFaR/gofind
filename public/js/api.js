// Thin wrapper around fetch. Every call sends the X-Requested-With header the
// server requires for state-changing requests (CSRF protection).
export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data || {};
  }
}

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = { 'X-Requested-With': 'GoFind', Accept: 'application/json' };
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError('I can\'t reach the GoFind server right now. If you are running it yourself, check that the Terminal window with "npm start" is still open, then try again.', 0);
  }
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') window.dispatchEvent(new CustomEvent('gofind:signed-out'));
    throw new ApiError(data.error || 'Something went wrong. Please try again.', res.status, data);
  }
  return data;
}
