/**
 * Turns the CORS_ORIGINS setting into the list NestJS's enableCors accepts.
 *
 * Entries are separated by commas. An entry ending in ":*" means "this host on any port",
 * so `http://localhost:*` lets the web app run on whichever port is free.
 * The host itself must still match exactly.
 */
export function parseCorsOrigins(value: string | undefined): Array<string | RegExp> {
  return (value ?? 'http://localhost:*')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
    .map((origin) => {
      if (!origin.endsWith(':*')) return origin;
      const host = origin.slice(0, -2).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`^${host}:\\d{1,5}$`);
    });
}
