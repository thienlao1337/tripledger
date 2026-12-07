import { findDuplicates } from './duplicates';

const person = (id: string, displayName: string, createdAt: number, kind: 'SELF' | 'LOCAL' = 'LOCAL') => ({
  id,
  displayName,
  kind,
  createdAt,
});

describe('findDuplicates', () => {
  it('groups names that differ only in case and spaces, keeping the first one added', () => {
    const groups = findDuplicates([
      person('2', 'dana ', 20),
      person('1', 'Dana', 10),
      person('3', 'Bob', 5),
      person('4', 'DANA', 30),
    ]);
    expect(groups).toEqual([
      { keep: person('1', 'Dana', 10), duplicates: [person('2', 'dana ', 20), person('4', 'DANA', 30)] },
    ]);
  });

  it("keeps this device's own participant, even if it was added later", () => {
    const [group] = findDuplicates([person('1', 'Alice', 10), person('2', 'alice', 20, 'SELF')]);
    expect(group?.keep.id).toBe('2');
  });

  it('finds nothing when every name is unique', () => {
    expect(findDuplicates([person('1', 'Alice', 1), person('2', 'Bob', 2)])).toEqual([]);
  });
});
