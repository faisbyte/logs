import { render, screen } from '@testing-library/react';
import { ForecastPanel } from '~/components/forecast-panel';
import { forecast } from './fixtures';

// The forecast panel at the top of the Cost page (Phase 13, D110).

describe('ForecastPanel', () => {
  it('shows the month as a range with what is spent so far, this repo’s share, and how past forecasts did', () => {
    render(<ForecastPanel result={{ status: 'ok', forecast: forecast() }} />);
    expect(screen.getByRole('heading', { name: 'Forecast' })).toBeInTheDocument();
    expect(screen.getByText('$1,800.00 to $2,400.00')).toBeInTheDocument();
    expect(screen.getByText(/most likely \$1,950\.00/)).toBeInTheDocument();
    expect(screen.getByText(/\$1,640\.00 spent so far, \$1,200\.00 of it on work in this repo\./)).toBeInTheDocument();
    expect(screen.getByText('Past 4-week forecasts landed in their range 8 of 10 times.')).toBeInTheDocument();
    expect(screen.getByText(/Estimated from the last 56 days of the 4 developers registered now/)).toBeInTheDocument();
  });

  it('adds the sprint under way', () => {
    const sprint = { name: 'Sprint 9', from: '2026-11-23', to: '2026-12-07', spentMicros: 500_000_000, thisRepoMicros: 400_000_000, low: 900_000_000, mid: 1_000_000_000, high: 1_200_000_000 };
    render(<ForecastPanel result={{ status: 'ok', forecast: forecast({ sprint }) }} />);
    expect(screen.getByText('Sprint 9')).toBeInTheDocument();
    expect(screen.getByText('$900.00 to $1,200.00')).toBeInTheDocument();
  });

  it.each([
    ['within', 'Within the $3,000.00 budget'],
    ['may-exceed', 'Might go over the $3,000.00 budget'],
    ['likely-over', 'Likely to go over the $3,000.00 budget'],
    ['over', 'Already over the $3,000.00 budget'],
  ] as const)('says plainly where a %s budget stands, with no advice', (status, text) => {
    const month = { ...forecast().month, budget: { micros: 3_000_000_000, status } };
    const { container } = render(<ForecastPanel result={{ status: 'ok', forecast: forecast({ month }) }} />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/should|recommend|switch|upgrade|downgrade/i);
  });

  it('says when the range was widened, and when nothing could be checked yet', () => {
    render(<ForecastPanel result={{ status: 'ok', forecast: forecast({ widened: true, coverage: 0.9, accuracy: { windows: 0, hits: 0, typicalMissMicros: null } }) }} />);
    expect(screen.getByText(/wider than usual, because past forecasts missed too often/)).toBeInTheDocument();
    expect(screen.getByText('No past forecasts to check yet.')).toBeInTheDocument();
  });

  it('waits for enough tracking, and says how long', () => {
    render(<ForecastPanel result={{ status: 'not-enough-data', historyDays: 9, neededDays: 28 }} />);
    expect(screen.getByText('Not enough data yet: 9 of 28 days of tracking. The forecast appears after 4 weeks.')).toBeInTheDocument();
  });

  it('never names or counts any one developer', () => {
    const { container } = render(<ForecastPanel result={{ status: 'ok', forecast: forecast() }} />);
    expect(container.textContent).not.toMatch(/alice|bob|per developer|each developer/i);
  });
});

describe('ForecastPanel budget meter', () => {
  it('draws spent so far, the range and the budget on one scale, and reads it out', () => {
    const month = { ...forecast().month, budget: { micros: 3_000_000_000, status: 'within' as const } };
    render(<ForecastPanel result={{ status: 'ok', forecast: forecast({ month }) }} />);
    const meter = screen.getByRole('img', { name: 'Spent $1,640.00 so far; forecast $1,800.00 to $2,400.00 for the month; budget $3,000.00' });
    // 1,640 of a 3,000 scale, and the range from 1,800 to 2,400.
    expect(meter.querySelector('[data-part="spent"]')).toHaveStyle({ width: '54.67%' });
    expect(meter.querySelector('[data-part="range"]')).toHaveStyle({ left: '60%', width: '20%' });
    expect(meter.querySelector('[data-part="budget"]')).toHaveStyle({ left: '100%' });
  });

  it('labels the ends of the scale: zero, and the budget or the top of the range', () => {
    const month = { ...forecast().month, budget: { micros: 3_000_000_000, status: 'within' as const } };
    const { rerender } = render(<ForecastPanel result={{ status: 'ok', forecast: forecast({ month }) }} />);
    expect(screen.getByTestId('meter-scale')).toHaveTextContent(/^\$0\s*\$3,000\.00 budget$/);
    rerender(<ForecastPanel result={{ status: 'ok', forecast: forecast() }} />);
    expect(screen.getByTestId('meter-scale')).toHaveTextContent(/^\$0\s*\$2,400\.00$/);
  });

  it('scales to the top of the range when there is no budget, or the range goes past it', () => {
    render(<ForecastPanel result={{ status: 'ok', forecast: forecast() }} />);
    const meter = screen.getByRole('img', { name: /^Spent \$1,640\.00 so far; forecast \$1,800\.00 to \$2,400\.00 for the month$/ });
    expect(meter.querySelector('[data-part="range"]')).toHaveStyle({ left: '75%', width: '25%' });
    expect(meter.querySelector('[data-part="budget"]')).toBeNull();
  });
});
