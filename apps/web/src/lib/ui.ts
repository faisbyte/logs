// Shared control styles, so every button, field and segmented control has one size, radius and state (8px controls,
// 6px inside a 2px-padded group, hover and press as surface steps).

export const button =
  'border-line-strong bg-bg-elev text-fg hover:bg-bg-subtle inline-flex items-center justify-center rounded-lg border px-3 py-1.5 text-sm transition-[background-color,transform] duration-150 active:scale-[0.98] disabled:opacity-60';

export const smallButton =
  'border-line-strong bg-bg-elev text-fg hover:bg-bg-subtle inline-flex items-center justify-center rounded-lg border px-2.5 py-1 text-sm transition-[background-color,transform] duration-150 active:scale-[0.98] disabled:opacity-60';

/** The one primary action on a view: ink on paper, paper on ink. */
export const primaryButton =
  'bg-fg text-bg hover:bg-fg/90 inline-flex items-center justify-center rounded-lg px-3.5 py-1.5 text-sm font-medium transition-[background-color,transform] duration-150 active:scale-[0.98] disabled:opacity-60';

export const field = 'border-line-strong bg-bg-elev mt-1.5 w-full rounded-lg border px-2.5 py-1.5 text-sm';
export const fieldLabel = 'text-fg-muted block text-[13px]';

export const segmentGroup = 'border-line bg-bg-elev inline-flex flex-wrap items-center gap-0.5 rounded-lg border p-0.5';
export const segment = (on: boolean) =>
  `rounded-md px-2.5 py-1 text-sm transition-colors duration-150 ${on ? 'bg-bg-subtle text-fg shadow-[inset_0_0_0_1px_var(--line-strong)]' : 'text-fg-muted hover:text-fg'}`;
