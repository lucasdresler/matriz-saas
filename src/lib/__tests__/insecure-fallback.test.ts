import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Insecure fallback absence', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('proxy.ts does not use insecure fallback for AUTH_SECRET', () => {
    const code = fs.readFileSync(
      path.join(process.cwd(), 'src/proxy.ts'),
      'utf-8'
    );
    expect(code).not.toContain("|| 'AllLogicAgillexHubSecretKey2026MasterKey!'");
  });

  it('proxy.ts does not use insecure fallback for API_SECRET_KEY', () => {
    const code = fs.readFileSync(
      path.join(process.cwd(), 'src/proxy.ts'),
      'utf-8'
    );
    expect(code).not.toContain("|| 'MatrizSuperSecretApiKey2026'");
  });
});