import { createChangeSource } from './change-source';

describe('createChangeSource', () => {
  const manual = () => {
    let pending: (() => void) | null = null;
    const source = createChangeSource((flush) => {
      pending = flush;
    });
    return { source, tick: () => pending?.() };
  };

  it('coalesces many row events in one tick into a single notification', () => {
    const { source, tick } = manual();
    const onChange = jest.fn();
    source.subscribe(['expenses', 'expense_splits'], onChange);

    for (let i = 0; i < 20; i++) source.notify(i % 2 ? 'expenses' : 'expense_splits');
    expect(onChange).not.toHaveBeenCalled();
    tick();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('only notifies subscribers of the tables that changed', () => {
    const { source, tick } = manual();
    const trips = jest.fn();
    const queue = jest.fn();
    source.subscribe(['trips'], trips);
    source.subscribe(['sync_queue'], queue);

    source.notify('sync_queue');
    tick();
    expect(trips).not.toHaveBeenCalled();
    expect(queue).toHaveBeenCalledTimes(1);
  });

  it('stops notifying after unsubscribe', () => {
    const { source, tick } = manual();
    const onChange = jest.fn();
    const unsubscribe = source.subscribe(['trips'], onChange);
    unsubscribe();
    source.notify('trips');
    tick();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('versions table sets once per batch, for useSyncExternalStore', () => {
    const { source, tick } = manual();
    expect(source.version(['trips', 'expenses'])).toBe(0);
    source.notify('expenses');
    source.notify('expenses');
    expect(source.version(['trips', 'expenses'])).toBe(0); // not flushed yet
    tick();
    expect(source.version(['trips', 'expenses'])).toBe(1);
    expect(source.version(['trips'])).toBe(0);
  });
});
