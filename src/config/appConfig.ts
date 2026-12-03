import { Platform } from 'react-native';

export const APP_CONFIG = {
  /** Main consumer header title displayed in the UI */
  title: "What's up today?",
  /** Banner shown when today's edition is not yet published and yesterday's is shown */
  preparingBanner: "Today's edition is being prepared.",
  /** Show per-topic accent colors and flat simple icons in the drawer and card pills */
  showTopicColorsAndIcons: true,
  /** Support contact email used in the consumer app's Support link */
  supportEmail: 'clempo-support@tusharroy.com',
  /** Admin email addresses (full access including Tier 2 free-text policy instructions) */
  adminEmails: [
    'txrroy@gmail.com',
    'riteshtiwari@gmail.com',
    'riteshtiwari.research@gmail.com',
  ] as readonly string[],
  /** Editor email addresses (access to queue, Tier 1 settings, analytics, and sources) */
  editorEmails: [] as readonly string[],
} as const;

export function getApiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL;
  if (configured) return configured.replace(/\/$/, '');

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const { hostname, port } = window.location;
    const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1';
    if (isLocalHost && port && port !== '3000') {
      return 'http://localhost:3000';
    }
    return '';
  }

  return 'http://localhost:3000';
}
