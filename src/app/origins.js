// A loopback HTTPS proxy must preserve Host and supply its transport hint.
// Forwarded headers never expand this allowlist.
export function publicOrigin(value) {
  if (value === undefined || value === '') return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.origin === value && !url.hostname.includes('*')) return url.origin;
  } catch {}
  throw new Error('STUDIO_PUBLIC_ORIGIN must be one exact HTTPS origin, without a path, credentials, query or fragment.');
}

export function originPolicy(port, externalOrigin) {
  const origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
  if (externalOrigin) origins.push(publicOrigin(externalOrigin));
  const hosts = new Map(origins.map(origin => [new URL(origin).host, origin]));
  return request => {
    const origin = hosts.get(request.headers.host);
    if (!origin || (request.headers.origin && request.headers.origin !== origin)) return undefined;
    if (!['GET', 'HEAD'].includes(request.method) &&
        (request.headers.origin !== origin || request.headers['x-studio-request'] !== '1')) return undefined;
    return origin;
  };
}
