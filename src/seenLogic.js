// v96: pure part of the "last seen" ping (kept apart from the Supabase code so it can be tested).
export const PING_EVERY = 6 * 3600 * 1000
export const dueToPing = (last, now = Date.now()) => !(Number(last) > 0) || now - Number(last) >= PING_EVERY
