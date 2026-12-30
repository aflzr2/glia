export const GLIA_VERSION = '0.1.0';

export function getAppInfo(): { name: string; version: string } {
  return {
    name: 'Glia',
    version: GLIA_VERSION,
  };
}
