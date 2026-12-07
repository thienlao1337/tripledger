import { render, screen, userEvent } from '@testing-library/react-native';

import { RouteError } from './route-error';

describe('RouteError', () => {
  it('reassures, shows the cause and retries', async () => {
    const user = userEvent.setup();
    const retry = jest.fn(() => Promise.resolve());
    await render(<RouteError error={new Error('no such table: trips')} retry={retry} />);
    expect(screen.getByText('Something went wrong on this screen')).toBeOnTheScreen();
    expect(screen.getByText(/Your trips and expenses are safe on this device/)).toBeOnTheScreen();
    expect(screen.getByText('no such table: trips')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
