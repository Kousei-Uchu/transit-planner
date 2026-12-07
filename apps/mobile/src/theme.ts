import { useColorScheme } from 'react-native';

const light = { bg: '#ffffff', card: '#f3f4f6', fg: '#111827', muted: '#6b7280', line: '#d1d5db', accent: '#0f766e', sel: '#ecfdf5', error: '#b91c1c' };
const dark = { bg: '#0b1220', card: '#1f2937', fg: '#f3f4f6', muted: '#9ca3af', line: '#374151', accent: '#2dd4bf', sel: '#134e4a', error: '#f87171' };
export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === 'dark' ? dark : light);
