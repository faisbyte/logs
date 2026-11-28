import { render, screen } from '@testing-library/react';
import { navFor } from '~/components/app-header';
import { TeamLogText } from '~/components/team-log-text';
import { teamLogQuery } from '~/lib/team-log-query';

// The Team log view (Phase 14.6, D112, D113): exactly what an agent would get, shown as text.

describe('the Team log link', () => {
  it('is for developers only', () => {
    expect(navFor('developer', 'off').map((n) => n.label)).toContain('Team log');
    expect(navFor('reader', 'all').map((n) => n.label)).not.toContain('Team log');
  });
});

describe('teamLogQuery', () => {
  it('passes on only the filters that are filled in, and turns dates into the server’s', () => {
    expect(teamLogQuery({ path: 'src/auth', ticket: '', since: '2026-03-01', order: 'ticket', other: 'x' } as never)).toEqual({ path: 'src/auth', since: '2026-03-01', order: 'ticket' });
    expect(teamLogQuery({})).toEqual({});
  });
});

describe('TeamLogText', () => {
  it('shows the Markdown as text, so nothing in a summary becomes a link, image or HTML', () => {
    const markdown = '# Team log: github.com/acme/webapp\n\n- Goal: see &lt;img src=x&gt; and \\[here\\](https://evil.example)\n';
    const { container } = render(<TeamLogText markdown={markdown} />);
    expect(container.querySelector('pre')).toHaveTextContent('# Team log: github.com/acme/webapp');
    expect(container.querySelector('a, img, h1')).toBeNull();
  });

  it('says how long it is, so a developer can judge what to give an agent', () => {
    render(<TeamLogText markdown={'word '.repeat(1234)} />);
    expect(screen.getByText('1,234 words, about 1,600 tokens.')).toBeInTheDocument();
  });
});
