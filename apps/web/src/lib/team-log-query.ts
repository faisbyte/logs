const KEYS = ['path', 'ticket', 'developer', 'since', 'until', 'order'] as const;
export type TeamLogSearch = Partial<Record<(typeof KEYS)[number], string>>;

/** The filters that are filled in, as the server's query parameters. Dates stay as typed; the server checks them. */
export function teamLogQuery(search: TeamLogSearch): Record<string, string> {
  return Object.fromEntries(KEYS.flatMap((k) => (search[k] ? [[k, search[k]!]] : [])));
}
