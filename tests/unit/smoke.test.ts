import { describe, expect, it } from 'vitest';
import { getAppInfo } from '../../src/index.js';

describe('Glia bootstrap', () => {
  it('exports application metadata', () => {
    expect(getAppInfo()).toEqual({
      name: 'Glia',
      version: '0.4.0',
    });
  });
});
