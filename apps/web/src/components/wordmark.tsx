import { PRODUCT } from '~/lib/brand';

/** The wordmark: a ruled logbook page (a margin line and three rules) and the name. Flat, in the text colour. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold ${className ?? ''}`}>
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <path d="M4.5 2v12" />
        <path d="M7.5 4.5h6M7.5 8h6M7.5 11.5h4" className="opacity-60" />
      </svg>
      <span>{PRODUCT}</span>
    </span>
  );
}
