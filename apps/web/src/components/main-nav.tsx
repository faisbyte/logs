'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

type Item = { href: string; label: string };

const current = (href: string, pathname: string) => pathname === href || pathname.startsWith(`${href}/`);

/** The nav links, with the view you are on marked: a surface step for sight, aria-current for screen readers. */
export function NavList({ items, pathname }: { items: Item[]; pathname: string }) {
  return (
    <ul className="flex flex-wrap gap-1 text-sm">
      {items.map((item) => {
        const here = current(item.href, pathname);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={here ? 'page' : undefined}
              className={`block rounded-md px-2.5 py-1.5 transition-colors duration-150 ${here ? 'bg-bg-subtle text-fg' : 'text-fg-muted hover:text-fg hover:bg-bg-subtle'}`}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function MainNav({ items }: { items: Item[] }) {
  return (
    <nav aria-label="Main">
      <NavList items={items} pathname={usePathname()} />
    </nav>
  );
}
