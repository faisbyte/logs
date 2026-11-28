import Link from 'next/link';
import { ThemeToggle } from '~/components/theme-toggle';
import { Wordmark } from '~/components/wordmark';
import type { Viewer } from '~/lib/api';
import { signOut } from '~/lib/auth-actions';

/**
 * The views a role can open. Readers get the digest archive and reports only (DECISIONS.md D51); the server enforces it
 * too. Developers start on the overview.
 */
export const navFor = (role: Viewer['role'], costAccess: Viewer['costAccess']) => [
  ...(role === 'developer'
    ? [
        { href: '/overview', label: 'Overview' },
        { href: '/tickets', label: 'Tickets' },
        { href: '/context', label: 'Context' },
        { href: '/team-log', label: 'Team log' },
      ]
    : []),
  { href: '/digests', label: 'Digests' },
  { href: '/reports', label: 'Reports' },
  // Phase 12 (D107): a manager's view, or a developer's own.
  ...(costAccess === 'all' || costAccess === 'own' ? [{ href: '/cost', label: 'Cost' }] : []),
];

export function AppHeader({ viewer }: { viewer: Viewer | null }) {
  return (
    <header className="border-line bg-bg/95 no-print z-40 border-b backdrop-blur sm:sticky sm:top-0">
      {/* Under 640px: the wordmark and controls on one row, the nav on its own full-width row below. */}
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-4 px-4 sm:h-14 sm:flex-nowrap sm:px-6">
        <Link href="/" aria-label="logs, home" className="flex h-12 shrink-0 items-center text-[15px] sm:h-auto">
          <Wordmark />
        </Link>
        {viewer ? (
          <div className="order-last -mx-2 w-full pb-2 sm:order-none sm:mx-0 sm:w-auto sm:min-w-0 sm:flex-1 sm:pb-0">
          <nav aria-label="Main">
            <ul className="flex flex-wrap gap-0.5 text-sm sm:gap-1">
              {navFor(viewer.role, viewer.costAccess).map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className="text-fg-muted hover:text-fg hover:bg-bg-subtle block rounded-md px-2 py-1.5 sm:px-2.5">
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <p className="text-fg-subtle flex min-w-0 px-2 pt-1 font-mono text-xs sm:hidden">
            <span className="truncate">{viewer.developerName}</span>
            <span className="shrink-0">&nbsp;· {viewer.role}</span>
          </p>
          </div>
        ) : (
          <span className="hidden sm:block sm:flex-1" />
        )}
        <div className="ml-auto flex shrink-0 items-center gap-3 sm:ml-0">
          {viewer ? (
            <span className="text-fg-subtle hidden max-w-[14rem] truncate font-mono text-xs sm:inline" title={`${viewer.developerName} · ${viewer.role}`}>
              {viewer.developerName} · {viewer.role}
            </span>
          ) : null}
          <ThemeToggle defaultTheme={viewer?.role === 'reader' ? 'system' : 'dark'} />
          {viewer ? (
            <form action={signOut}>
              <button type="submit" className="text-fg-muted hover:text-fg rounded-md px-2 py-1.5 text-sm">
                Sign out
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </header>
  );
}
