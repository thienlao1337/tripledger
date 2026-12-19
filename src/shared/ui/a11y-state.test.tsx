import { render, screen } from '@testing-library/react-native';

import { Button } from './button';
import { Chip } from './chip';
import { SegmentedControl } from './segmented-control';

// These controls set state through aria-* props: react-native-web maps only those to the
// DOM, so the web build would otherwise announce every chip as unchecked and every tab
// as unselected.
describe('accessibility state of shared controls', () => {
  it('chips report checked', async () => {
    await render(
      <>
        <Chip label="EUR" selected onPress={() => {}} />
        <Chip label="USD" selected={false} onPress={() => {}} />
      </>,
    );
    expect(screen.getByRole('radio', { name: 'EUR' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'USD' })).not.toBeChecked();
  });

  it('segments report selected', async () => {
    const segments = [
      { value: 'a', label: 'Expenses' },
      { value: 'b', label: 'Balances' },
    ] as const;
    await render(
      <SegmentedControl segments={segments} value="b" onChange={() => {}} accessibilityLabel="Trip sections" />,
    );
    expect(screen.getByRole('tab', { name: 'Balances' })).toBeSelected();
    expect(screen.getByRole('tab', { name: 'Expenses' })).not.toBeSelected();
  });

  it('a loading button is busy and disabled', async () => {
    await render(<Button title="Sync now" loading onPress={() => {}} />);
    const button = screen.getByRole('button', { name: 'Sync now' });
    expect(button).toBeBusy();
    expect(button).toBeDisabled();
  });
});
