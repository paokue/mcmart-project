import {
  groupPrice,
  laoDay,
  nextGroupTier,
  nextSuperstoreDay,
  parseSuperstoreSettings,
  pinInServiceArea,
  provinceNames,
  superstoreCutoff,
  superstoreDays,
  superstoreDeliveryFee,
  superstoreServiceArea,
  superstoreStage,
  SUPERSTORE_DEFAULTS,
} from '@talad/shared';
import { describe, expect, it } from 'vitest';

const s = { ...SUPERSTORE_DEFAULTS, cutoff: '18:00', leadDays: 3, closedDates: [] as string[] };
// 2026-12-06 10:00 in Vientiane (UTC+7).
const morning = new Date('2026-12-06T03:00:00Z');
// 2026-12-06 19:00 in Vientiane: after the cut-off for the 7th.
const evening = new Date('2026-12-06T12:00:00Z');

describe('Superstore days and cut-off', () => {
  it('uses Vientiane dates', () => {
    expect(laoDay(new Date('2026-12-06T18:30:00Z'))).toBe('2026-12-07');
  });

  it('closes orders for a day at the cut-off the evening before', () => {
    expect(superstoreCutoff(s, '2026-12-07').toISOString()).toBe('2026-12-06T11:00:00.000Z');
  });

  it('offers tomorrow before the cut-off, the day after once it has passed', () => {
    expect(superstoreDays(s, morning)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
    expect(superstoreDays(s, evening)).toEqual(['2026-12-08', '2026-12-09', '2026-12-10']);
  });

  it('skips closed days', () => {
    expect(superstoreDays({ ...s, closedDates: ['2026-12-07'] }, morning)).toEqual(['2026-12-08', '2026-12-09', '2026-12-10']);
  });

  it('counts down to the next cut-off', () => {
    expect(nextSuperstoreDay(s, morning)).toEqual({ day: '2026-12-07', cutoffAt: new Date('2026-12-06T11:00:00Z') });
  });
});

describe('Superstore delivery fee', () => {
  const areas = [
    { province: 'VT' as const, districts: [], fee: 15_000 },
    { province: 'VT' as const, districts: ['Xaysettha'], fee: 10_000 },
  ];
  it('prefers a named district, then the whole province', () => {
    expect(superstoreDeliveryFee({ areas, freeDeliveryOver: null }, { province: 'VT', district: ' xaysettha ' }, 300_000)).toBe(10_000);
    expect(superstoreDeliveryFee({ areas, freeDeliveryOver: null }, { province: 'VT', district: 'Sikhottabong' }, 300_000)).toBe(15_000);
  });
  it('charges the other-areas fee where no area matches, when there is one', () => {
    expect(superstoreDeliveryFee({ areas, freeDeliveryOver: null, otherFee: 20_000 }, { province: 'BK', district: 'Houayxay' }, 300_000)).toBe(20_000);
    expect(superstoreDeliveryFee({ areas, freeDeliveryOver: null, otherFee: null }, { province: 'BK', district: 'Houayxay' }, 300_000)).toBeNull();
  });
  it('is free from the threshold and null outside the area', () => {
    expect(superstoreDeliveryFee({ areas, freeDeliveryOver: 500_000 }, { province: 'VT', district: 'X' }, 500_000)).toBe(0);
    expect(superstoreDeliveryFee({ areas, freeDeliveryOver: 500_000 }, { province: 'LP', district: 'X' }, 600_000)).toBeNull();
  });
});

describe('Superstore group prices', () => {
  const tiers = [
    { minQuantity: 100, price: 45_000 },
    { minQuantity: 300, price: 40_000 },
  ];
  it('drops as everyone orders more', () => {
    expect(groupPrice(tiers, 50_000, 99)).toBe(50_000);
    expect(groupPrice(tiers, 50_000, 100)).toBe(45_000);
    expect(groupPrice(tiers, 50_000, 312)).toBe(40_000);
  });
  it('says how many more units unlock the next price', () => {
    expect(nextGroupTier(tiers, 50_000, 80)).toEqual({ minQuantity: 100, price: 45_000, more: 20 });
    expect(nextGroupTier(tiers, 50_000, 400)).toBeNull();
  });
});

describe('Superstore settings and stages', () => {
  it('fills malformed settings from the defaults', () => {
    const v = parseSuperstoreSettings({ minOrder: 150_000, cutoff: '25:00', slots: [{ id: 'x', start: '10:00', end: '09:00', capacity: 5 }] });
    expect(v.minOrder).toBe(150_000);
    expect(v.cutoff).toBe('23:00');
    expect(v.slots).toEqual(SUPERSTORE_DEFAULTS.slots);
  });
  it('names the stage the customer sees', () => {
    expect(superstoreStage({ status: 'CONFIRMED', cutoffPassed: false, notHome: false })).toBe('paid');
    expect(superstoreStage({ status: 'CONFIRMED', cutoffPassed: true, notHome: false })).toBe('buying');
    expect(superstoreStage({ status: 'PACKED', cutoffPassed: true, notHome: true })).toBe('notHome');
  });
});

describe('Superstore service area', () => {
  it('serves only Vientiane Capital by default', () => {
    expect(superstoreServiceArea(SUPERSTORE_DEFAULTS)).toEqual(['VT']);
    expect(provinceNames(['VT'], 'lo')).toBe('ນະຄອນຫຼວງວຽງຈັນ');
    expect(superstoreDeliveryFee(SUPERSTORE_DEFAULTS, { province: 'BK', district: 'Houayxay' }, 300_000)).toBeNull();
  });
  it('delivers everywhere once an other-areas fee is set', () => {
    expect(superstoreServiceArea({ ...SUPERSTORE_DEFAULTS, otherFee: 20_000 })).toBeNull();
  });
  it('accepts pins across the capital and refuses ones in other provinces', () => {
    // Sikhottabong, Sangthong and Pak Ngum are in the capital.
    expect(pinInServiceArea(SUPERSTORE_DEFAULTS, { latitude: 17.98, longitude: 102.57 })).toBe(true);
    expect(pinInServiceArea(SUPERSTORE_DEFAULTS, { latitude: 18.28, longitude: 102.18 })).toBe(true);
    expect(pinInServiceArea(SUPERSTORE_DEFAULTS, { latitude: 18.12, longitude: 102.97 })).toBe(true);
    // Luang Prabang and Pakse are not.
    expect(pinInServiceArea(SUPERSTORE_DEFAULTS, { latitude: 19.89, longitude: 102.13 })).toBe(false);
    expect(pinInServiceArea(SUPERSTORE_DEFAULTS, { latitude: 15.12, longitude: 105.8 })).toBe(false);
    expect(pinInServiceArea({ ...SUPERSTORE_DEFAULTS, radiusKm: null }, { latitude: 15.12, longitude: 105.8 })).toBe(true);
  });
  it('keeps a saved center and radius, and drops bad ones', () => {
    const v = parseSuperstoreSettings({ center: { latitude: 17.95, longitude: 102.61 }, radiusKm: 25 });
    expect(v.center).toEqual({ latitude: 17.95, longitude: 102.61 });
    expect(v.radiusKm).toBe(25);
    expect(parseSuperstoreSettings({ center: { latitude: 'x' }, radiusKm: null })).toMatchObject({ center: SUPERSTORE_DEFAULTS.center, radiusKm: null });
  });
});
