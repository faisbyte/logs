import { describe, expect, it } from 'vitest';
import { backtest, daysBetween, forecastRange, type DayTotal } from '../../src/cost/forecast.js';

// The repository cost forecast (Phase 13, DECISIONS.md D110, D111): arithmetic on past days, tested on made-up data.

const DAY = 86_400_000;
/** Consecutive days from a start date, with each day's spend from a function of its date. */
const days = (from: string, count: number, micros: (date: Date, i: number) => number): DayTotal[] =>
  Array.from({ length: count }, (_, i) => {
    const date = new Date(Date.parse(`${from}T00:00:00.000Z`) + i * DAY);
    return { date: date.toISOString().slice(0, 10), micros: micros(date, i) };
  });
const weekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;
/** A small, fixed pseudo-random sequence, so the made-up data is the same on every run. */
const noise = (i: number) => ((i * 7919) % 101) / 100;

describe('daysBetween', () => {
  it('lists the UTC dates in [from, to)', () => {
    expect(daysBetween('2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01']);
    expect(daysBetween('2026-12-01', '2026-12-01')).toEqual([]);
  });
});

describe('forecastRange', () => {
  it('forecasts steady spending exactly', () => {
    const history = days('2026-10-01', 56, () => 10_000_000);
    expect(forecastRange(history, daysBetween('2026-11-26', '2026-12-06'), { seed: 'r' })).toEqual({ low: 100_000_000, mid: 100_000_000, high: 100_000_000 });
  });

  it('keeps weekdays and weekends apart', () => {
    const history = days('2026-10-05', 56, (d) => (weekend(d) ? 0 : 10_000_000));
    // 2026-11-30 is a Monday: a week ahead holds 5 weekdays and 2 weekend days.
    expect(forecastRange(history, daysBetween('2026-11-30', '2026-12-07'), { seed: 'r' })).toEqual({ low: 50_000_000, mid: 50_000_000, high: 50_000_000 });
  });

  it('gives uneven spending a range around the typical total, wider for higher coverage', () => {
    const history = days('2026-10-05', 56, (_, i) => (i % 2 ? 20_000_000 : 0));
    const ahead = daysBetween('2026-11-30', '2026-12-30');
    const r80 = forecastRange(history, ahead, { seed: 'r' });
    const r90 = forecastRange(history, ahead, { seed: 'r', coverage: 0.9 });
    expect(r80.low).toBeLessThan(r80.mid);
    expect(r80.mid).toBeLessThan(r80.high);
    // On average 10 dollars a day for 30 days.
    expect(Math.abs(r80.mid - 300_000_000)).toBeLessThan(30_000_000);
    expect(r90.low).toBeLessThanOrEqual(r80.low);
    expect(r90.high).toBeGreaterThanOrEqual(r80.high);
  });

  it('gives the same answer every time for the same seed', () => {
    const history = days('2026-10-05', 56, (_, i) => noise(i) * 30_000_000);
    const ahead = daysBetween('2026-11-30', '2026-12-30');
    expect(forecastRange(history, ahead, { seed: 'a' })).toEqual(forecastRange(history, ahead, { seed: 'a' }));
  });

  it('forecasts nothing for no days ahead, and from days of one kind when the other has no history', () => {
    const history = days('2026-10-05', 56, () => 1_000_000);
    expect(forecastRange(history, [], { seed: 'r' })).toEqual({ low: 0, mid: 0, high: 0 });
    const weekdaysOnly = history.filter((d) => !weekend(new Date(`${d.date}T00:00:00.000Z`)));
    expect(forecastRange(weekdaysOnly, ['2026-12-05'], { seed: 'r' })).toEqual({ low: 1_000_000, mid: 1_000_000, high: 1_000_000 });
  });
});

describe('backtest', () => {
  it('checks 4-week forecasts made weekly against what happened, and finds steady noisy spending in range about 4 times in 5', () => {
    const history = days('2026-04-06', 182, (d, i) => (weekend(d) ? 0 : 5_000_000 + noise(i) * 20_000_000));
    const result = backtest(history, { seed: 'r' });
    expect(result.windows).toBeGreaterThanOrEqual(15);
    expect(result.hits / result.windows).toBeGreaterThanOrEqual(0.7);
    expect(result.typicalMissMicros).toBeGreaterThan(0);
  });

  it('keeps its promise on uneven spending too: a few big days, many small ones and some with none', () => {
    // Twelve made-up teams (fewer make the measurement itself too noisy). With 4 to 8 weeks of history the recent average is itself uncertain, and the range must allow
    // for that, or it catches the real total far less often than 4 times in 5.
    let hits = 0;
    let windows = 0;
    for (const team of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      let x = team * 12345;
      const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
      const history = days('2026-04-06', 182, (d) => (weekend(d) ? 0 : rnd() < 0.15 ? 0 : 2_000_000 + Math.round(-Math.log(rnd() + 1e-9) * 10_000_000)));
      const result = backtest(history, { seed: 'r' });
      hits += result.hits;
      windows += result.windows;
    }
    expect(hits / windows).toBeGreaterThanOrEqual(0.72);
  });

  it('shows a much lower hit rate when spending suddenly rises', () => {
    const history = days('2026-04-06', 182, (d, i) => (weekend(d) ? 0 : (i > 90 ? 40_000_000 : 5_000_000) + noise(i) * 2_000_000));
    const result = backtest(history, { seed: 'r' });
    expect(result.hits / result.windows).toBeLessThan(0.7);
  });

  it('needs 4 weeks of history plus 4 weeks to check against', () => {
    expect(backtest(days('2026-10-01', 55, () => 1), { seed: 'r' })).toEqual({ windows: 0, hits: 0, typicalMissMicros: null });
    expect(backtest(days('2026-10-01', 56, () => 1), { seed: 'r' }).windows).toBe(1);
  });
});
