import { deriveJoinStatus, type JoinParamsResult, parseJoinParams } from './join-link';

const TRIP = '3f1c2a7e-9b4d-4c1e-8f2a-5d6e7f8a9b0c';

describe('parseJoinParams', () => {
  it('accepts a valid link and trims the name', () => {
    expect(parseJoinParams({ tripId: TRIP, name: '  Dana ' })).toEqual({
      ok: true,
      params: { tripId: TRIP, name: 'Dana' },
    });
  });

  it('takes the first value of a repeated query key', () => {
    expect(parseJoinParams({ tripId: [TRIP, 'x'], name: ['Dana', 'Eve'] })).toMatchObject({
      ok: true,
      params: { name: 'Dana' },
    });
  });

  it.each([
    [{}, 'not valid'],
    [{ tripId: 'not-a-uuid', name: 'Dana' }, 'not valid'],
    [{ tripId: TRIP }, 'no valid name'],
    [{ tripId: TRIP, name: '   ' }, 'no valid name'],
    [{ tripId: TRIP, name: 'x'.repeat(41) }, 'no valid name'],
    [{ tripId: "'; DROP TABLE trips; --", name: 'Dana' }, 'not valid'],
  ])('rejects %j', (raw, message) => {
    const result = parseJoinParams(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(message);
  });
});

describe('deriveJoinStatus', () => {
  const params: JoinParamsResult = { ok: true, params: { tripId: TRIP, name: 'Dana' } };
  const base = { params, tripExists: false, isMember: false, pending: null, online: true, lastSyncedAt: null };
  const pending = { tripId: TRIP, name: 'Dana', savedAt: 1000 };

  it('walks through the states of an invite for a trip this device has not seen', () => {
    expect(deriveJoinStatus(base)).toEqual({ kind: 'JOINING' });
    expect(deriveJoinStatus({ ...base, pending, online: false })).toEqual({ kind: 'WAITING_FOR_NETWORK' });
    expect(deriveJoinStatus({ ...base, pending, lastSyncedAt: 900 })).toEqual({ kind: 'WAITING_FOR_SYNC' });
    expect(deriveJoinStatus({ ...base, pending, lastSyncedAt: 1100 })).toEqual({ kind: 'NOT_FOUND' });
    expect(deriveJoinStatus({ ...base, tripExists: true, isMember: true })).toEqual({ kind: 'JOINED', tripId: TRIP });
  });

  it('reports invalid links before anything else', () => {
    expect(deriveJoinStatus({ ...base, params: { ok: false, message: 'bad' } })).toEqual({
      kind: 'INVALID',
      message: 'bad',
    });
  });
});
