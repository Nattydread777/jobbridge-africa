const entries = new Map();
const MAX_CACHE_ENTRIES = 128;
const PENDING_CACHE_TTL_MS = 60_000;

const serializeStable = (value) => {
  if (Array.isArray(value)) return `[${value.map(serializeStable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${serializeStable(value[key])}`
    )).join(',')}}`;
  }
  return JSON.stringify(value);
};

const touch = (key, entry) => {
  entries.delete(key);
  entries.set(key, entry);
};

const evictExpired = (now) => {
  for (const [key, entry] of entries) {
    if (!entry.promise && entry.expiresAt <= now) entries.delete(key);
  }
};

const reserveCacheEntry = (key) => {
  while (entries.size >= MAX_CACHE_ENTRIES && !entries.has(key)) {
    const oldestKey = entries.keys().next().value;
    if (oldestKey === undefined) break;
    entries.delete(oldestKey);
  }
};

export const createResponseCacheKey = (namespace, value) => (
  `${namespace}:${serializeStable(value)}`
);

export const getCachedResponse = (key, now = Date.now()) => {
  const entry = entries.get(key);
  if (!entry || entry.promise || entry.expiresAt <= now) {
    if (entry && entry.expiresAt <= now) entries.delete(key);
    return undefined;
  }
  touch(key, entry);
  return entry.value;
};

export const setCachedResponse = (key, value, ttlMs, now = Date.now()) => {
  evictExpired(now);
  reserveCacheEntry(key);
  entries.set(key, { value, expiresAt: now + ttlMs });
};

export const getOrLoadCachedResponse = async (key, load, ttlMs, now = Date.now()) => {
  const cached = entries.get(key);
  if (cached && cached.expiresAt > now) {
    touch(key, cached);
    return cached.promise || cached.value;
  }
  if (cached) entries.delete(key);

  evictExpired(now);
  reserveCacheEntry(key);
  const entry = { value: undefined, expiresAt: now + PENDING_CACHE_TTL_MS, promise: null };
  entry.promise = Promise.resolve()
    .then(load)
    .then((value) => {
      entry.value = value;
      entry.promise = null;
      entry.expiresAt = Date.now() + ttlMs;
      return value;
    })
    .catch((error) => {
      entries.delete(key);
      throw error;
    });
  entries.set(key, entry);
  return entry.promise;
};

export const clearResponseCache = () => entries.clear();
