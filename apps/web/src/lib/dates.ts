// Dates as people read them on screen. Everything is UTC, as the server records it.

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
const short = format({ weekday: 'short', day: 'numeric', month: 'short' });
const long = format({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const dayMonth = format({ day: 'numeric', month: 'short' });

const at = (date: string) => new Date(`${date.slice(0, 10)}T00:00:00.000Z`);

/** "Tue 7 Apr" */
export const shortDay = (date: string) => short.format(at(date)).replace(',', '');
/** "Tue 7 Apr 2026" */
export const longDay = (date: string) => long.format(at(date)).replace(',', '');
/** "7 Apr" */
export const dayAndMonth = (date: string) => dayMonth.format(at(date));
