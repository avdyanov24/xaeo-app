import { methodNotAllowed } from '../lib/errors.js';

/** Decoded `:name` values from a regex match, or null when a segment is not valid percent-encoding. */
function decodeParams(keys, found) {
  try {
    return Object.fromEntries(keys.map((key, i) => [key, decodeURIComponent(found[i + 1])]));
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}

/**
 * Tiny method + path router. Patterns use `:name` segments, for example `/api/clients/:id`.
 * Handlers receive `(ctx)` where `ctx.params` holds the decoded segment values.
 */
export function createRouter() {
  const routes = [];

  function add(method, pattern, handler) {
    const keys = [];
    const source = pattern
      .split('/')
      .map((part) => {
        if (!part.startsWith(':')) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        keys.push(part.slice(1));
        return '([^/]+)';
      })
      .join('/');
    routes.push({ method, pattern, regex: new RegExp(`^${source}/?$`), keys, handler });
  }

  /**
   * @returns {{ handler: Function, params: Record<string, string> } | null}
   *   null when no route matches the path; throws 405 when the path exists for other methods.
   */
  function match(method, pathname) {
    const allowed = [];
    for (const route of routes) {
      const found = route.regex.exec(pathname);
      if (!found) continue;
      const params = decodeParams(route.keys, found);
      // A segment that is not valid percent-encoding names nothing, so the route does not match.
      if (!params) continue;
      if (route.method !== method && !(method === 'HEAD' && route.method === 'GET')) {
        allowed.push(route.method);
        continue;
      }
      return { handler: route.handler, params };
    }
    if (allowed.length) throw methodNotAllowed([...new Set(allowed)]);
    return null;
  }

  const verb = (method) => (pattern, handler) => add(method, pattern, handler);
  return {
    get: verb('GET'),
    post: verb('POST'),
    put: verb('PUT'),
    patch: verb('PATCH'),
    delete: verb('DELETE'),
    match,
    routes: () => routes.map(({ method, pattern }) => ({ method, pattern })),
  };
}
