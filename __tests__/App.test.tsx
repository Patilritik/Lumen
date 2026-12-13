/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

test('renders correctly', async () => {
  await ReactTestRenderer.act(() => {
    ReactTestRenderer.create(<App />);
  });
});

test('offers colored screen lights and a blinking white flash control', async () => {
  const renderers: ReactTestRenderer.ReactTestRenderer[] = [];
  await ReactTestRenderer.act(() => {
    renderers.push(ReactTestRenderer.create(<App />));
  });

  const tree = JSON.stringify(renderers[0].toJSON());
  expect(tree).toContain('Red');
  expect(tree).toContain('Green');
  expect(tree).toContain('Yellow');
  expect(tree).toContain('Black');
  expect(tree).toContain('Blink white flash');
  expect(tree).toContain('Overlay transparency');
  expect(tree).toContain('Use screen as a reading light');
  expect(
    renderers[0].root.findByProps({
      accessibilityLabel: 'Reading light overlay transparency',
    }).props.accessibilityValue,
  ).toEqual({ min: 0, max: 100, now: 70 });

  await ReactTestRenderer.act(() => {
    renderers[0].unmount();
  });
});
