import { render, screen } from '@testing-library/react';
import { NavList } from '~/components/main-nav';

// Where you are: the current view is marked for sight and for screen readers, including inside it (a ticket under Tickets).
describe('NavList', () => {
  const items = [
    { href: '/overview', label: 'Overview' },
    { href: '/tickets', label: 'Tickets' },
    { href: '/cost', label: 'Cost' },
  ];

  it('marks the view you are on as the current page, and only that one', () => {
    render(<NavList items={items} pathname="/tickets/PROJ-201" />);
    expect(screen.getByRole('link', { name: 'Tickets' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: 'Cost' })).not.toHaveAttribute('aria-current');
  });

  it('marks nothing on a page outside the nav', () => {
    render(<NavList items={items} pathname="/sign-in" />);
    expect(screen.queryByRole('link', { current: 'page' })).toBeNull();
  });
});
