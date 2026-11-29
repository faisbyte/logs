import type { ReactNode } from 'react';

/** What a command prints, on the terminal palette, which stays dark in both themes. The command is its label. */
export function TerminalPanel({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={`terminal overflow-hidden rounded-xl border ${className ?? ''}`}>
      <div className="terminal-bar flex h-9 items-center border-b px-4">
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{title}</span>
      </div>
      <div className="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed">{children}</div>
    </section>
  );
}
