import { render, screen, within } from '@testing-library/react';
import { CostChart } from '~/components/cost-chart';
import { dailyTotals } from '~/lib/cost-chart';
import { costPresets } from '~/lib/cost-period';
import { costSession } from './fixtures';

// The Cost page's chart: what each day of the period cost, split into work in the shared repo and work elsewhere, every
// day shown (a day with nothing is a real zero, not a gap).

const elsewhere = (date: string, micros: number) => costSession({ date, micros, place: 'outside', repoId: null, developerId: 'bob', developerName: 'Bob' });

describe('dailyTotals', () => {
  it('gives every day of the period in order, zero days included, split by where the work was', () => {
    const days = dailyTotals([costSession({ date: '2026-04-07', micros: 1_250_000 }), elsewhere('2026-04-07', 500_000), costSession({ date: '2026-04-09', micros: 2_000_000 })], '2026-04-06T00:00:00.000Z', '2026-04-10T00:00:00.000Z');
    expect(days).toEqual([
      { date: '2026-04-06', shared: 0, elsewhere: 0 },
      { date: '2026-04-07', shared: 1_250_000, elsewhere: 500_000 },
      { date: '2026-04-08', shared: 0, elsewhere: 0 },
      { date: '2026-04-09', shared: 2_000_000, elsewhere: 0 },
    ]);
  });

  it('counts an unpriced session as nothing, and ignores days outside the period', () => {
    expect(dailyTotals([costSession({ date: '2026-04-06', micros: null }), costSession({ date: '2026-05-01' })], '2026-04-06', '2026-04-07')).toEqual([{ date: '2026-04-06', shared: 0, elsewhere: 0 }]);
  });
});

describe('CostChart', () => {
  const days = dailyTotals([costSession({ date: '2026-04-07', micros: 1_250_000 }), elsewhere('2026-04-07', 500_000)], '2026-04-06', '2026-04-09');

  it('is a figure with one entry per day that a screen reader can read', () => {
    render(<CostChart days={days} />);
    const figure = screen.getByRole('figure', { name: 'Cost by day' });
    const items = within(figure).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[1]).toHaveTextContent('Tue 7 Apr: $1.75, $1.25 in the shared repo and $0.50 elsewhere');
    expect(items[0]).toHaveTextContent('Mon 6 Apr: $0.00');
  });

  it('names the two parts in a legend only when there was work elsewhere', () => {
    const { rerender } = render(<CostChart days={days} />);
    expect(screen.getByText('Shared repo')).toBeInTheDocument();
    expect(screen.getByText('Elsewhere')).toBeInTheDocument();
    rerender(<CostChart days={days.map((d) => ({ ...d, elsewhere: 0 }))} />);
    expect(screen.queryByText('Elsewhere')).toBeNull();
  });

  it('says so when nothing was spent', () => {
    render(<CostChart days={days.map((d) => ({ ...d, shared: 0, elsewhere: 0 }))} />);
    expect(screen.getByText('Nothing recorded in this period.')).toBeInTheDocument();
  });
});

describe('CostChart scale', () => {
  it('labels the half-way line exactly, and zero as $0', () => {
    const { container } = render(<CostChart days={[{ date: '2026-04-07', shared: 4_200_000, elsewhere: 0 }]} />);
    expect([...container.querySelectorAll('[data-axis]')].map((e) => e.textContent)).toEqual(['$5', '$2.50', '$0']);
  });
});

describe('costPresets', () => {
  it('offers the last 30 days, this month and the latest sprints, newest first, and marks the one in use', () => {
    const sprints = [
      { name: 'Sprint 6', from: '2026-03-23T00:00:00.000Z', to: '2026-04-06T00:00:00.000Z' },
      { name: 'Sprint 7', from: '2026-04-06T00:00:00.000Z', to: '2026-04-20T00:00:00.000Z' },
    ];
    const presets = costPresets({ sprint: 'Sprint 7' }, sprints, new Date('2026-04-15T12:00:00.000Z'));
    expect(presets.map((p) => [p.label, p.current])).toEqual([
      ['Last 30 days', false],
      ['This month', false],
      ['Sprint 7', true],
      ['Sprint 6', false],
    ]);
    expect(presets[1]!.search).toEqual({ from: '2026-04-01', to: '2026-04-16' });
    expect(costPresets({}, sprints, new Date('2026-04-15T12:00:00.000Z'))[0]!.current).toBe(true);
  });
});
