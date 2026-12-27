import { findOwnParticipant } from './own-participant';

const alice = { id: 'a', displayName: 'Alice', kind: 'SELF' as const, deletedAt: null };
const bob = { id: 'b', displayName: 'Bob', kind: 'INVITED' as const, deletedAt: null };

it('is the remembered participant, not whoever created the trip', () => {
  expect(findOwnParticipant([alice, bob], 'b')).toBe(bob);
});

it('falls back to the creator for trips created before this was remembered', () => {
  expect(findOwnParticipant([alice, bob], null)).toBe(alice);
});

it('follows a merge to the person that was kept', () => {
  const merged = { ...bob, deletedAt: 1 };
  const kept = { ...bob, id: 'b2', displayName: ' bob ' };
  expect(findOwnParticipant([alice, merged, kept], 'b')).toBe(kept);
});

it('is nobody when that person was removed: never someone else', () => {
  expect(findOwnParticipant([alice, { ...bob, deletedAt: 1 }], 'b')).toBeNull();
  expect(findOwnParticipant([alice], 'gone')).toBeNull();
});
