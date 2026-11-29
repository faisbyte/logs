import { render, screen } from '@testing-library/react';
import { SectionHeader } from '~/components/section-header';

describe('SectionHeader', () => {
  it('opens a page with a plain heading and one short line, and no numbered label above it', () => {
    const { container } = render(<SectionHeader title="Tickets" line="Every ticket with approved AI work, by sprint." />);
    expect(screen.getByRole('heading', { level: 1, name: 'Tickets' })).toBeInTheDocument();
    expect(screen.getByText('Every ticket with approved AI work, by sprint.')).toBeInTheDocument();
    expect(container.querySelectorAll('p')).toHaveLength(1);
    expect(container.innerHTML).not.toMatch(/uppercase|tracking-/);
  });

  it('can sit at a lower heading level inside a page', () => {
    render(<SectionHeader title="Write a report" level={2} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Write a report' })).toBeInTheDocument();
  });
});
