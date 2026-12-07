import { FORMER_PARTICIPANT_NAME, summarizeSettlement } from './settlement-summary';

describe('summarizeSettlement', () => {
  const people = [
    { id: 'a', displayName: 'Alice' },
    { id: 'b', displayName: 'Bob' },
  ];

  it('is settled for an empty trip', () => {
    expect(summarizeSettlement(people, [])).toMatchObject({ isSettled: true, transfers: [] });
  });

  it('names transfers and orders balances from largest creditor to largest debtor', () => {
    const summary = summarizeSettlement(people, [
      {
        id: 'e1',
        payerId: 'a',
        baseAmountMinor: 2000,
        splits: [
          { participantId: 'a', owedBaseMinor: 1000 },
          { participantId: 'b', owedBaseMinor: 1000 },
        ],
      },
    ]);
    expect(summary.balances.map((b) => [b.displayName, b.netMinor])).toEqual([
      ['Alice', 1000],
      ['Bob', -1000],
    ]);
    expect(summary.transfers).toEqual([
      { fromParticipantId: 'b', toParticipantId: 'a', amountMinor: 1000, fromName: 'Bob', toName: 'Alice' },
    ]);
    expect(summary.isSettled).toBe(false);
  });

  it('labels people who are no longer active but still have history', () => {
    const summary = summarizeSettlement(people.slice(0, 1), [
      { id: 'e1', payerId: 'a', baseAmountMinor: 500, splits: [{ participantId: 'ghost', owedBaseMinor: 500 }] },
    ]);
    expect(summary.balances.find((b) => b.participantId === 'ghost')).toMatchObject({
      displayName: FORMER_PARTICIPANT_NAME,
      isActive: false,
    });
  });
});
