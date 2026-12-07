// Native modules the UI touches but component tests do not exercise.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

jest.mock('expo-router', () => {
  const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
  return {
    router,
    useRouter: () => router,
    useLocalSearchParams: jest.fn(() => ({})),
    Redirect: ({ href }) => {
      const { Text } = require('react-native');
      return require('react').createElement(Text, null, `Redirect to ${JSON.stringify(href)}`);
    },
    Stack: { Screen: () => null },
  };
});

jest.mock('expo-linking', () => ({
  createURL: (path, { queryParams } = {}) =>
    `tripledger://${path}${queryParams ? `?${new URLSearchParams(queryParams).toString()}` : ''}`,
}));
