import type { ReactNode } from 'react';

type Props = {
  title: string;
  line?: ReactNode;
  /** 1 for a page's opening, 2 for a section inside a page. */
  level?: 1 | 2;
  id?: string;
};

/** A page or section opening: a plain heading and, when it helps, one short line under it. */
export function SectionHeader({ title, line, level = 1, id }: Props) {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <header className="max-w-3xl">
      <Heading id={id} className={`font-medium text-balance ${level === 1 ? 'text-[1.75rem] leading-tight sm:text-[2rem]' : 'text-xl'}`}>
        {title}
      </Heading>
      {line ? <p className="text-fg-muted mt-2 text-[15px] leading-relaxed text-pretty">{line}</p> : null}
    </header>
  );
}
