import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/db.ts', () => ({
  query: vi.fn(),
}));

import { query } from '@/lib/db';
import {
  hostingProvisioningService,
  categorizeProvisioningError,
} from '@/lib/hosting-provisioning';

const mockQuery = query as ReturnType<typeof vi.fn>;

const ORG_ID = '00000000-0000-0000-0000-000000000001';
const SUB_ID = 'sub_123';
const DOMAIN = 'exemplo.com.br';

function baseRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'host_1',
    organization_id: ORG_ID,
    asaas_subscription_id: SUB_ID,
    domain: DOMAIN,
    username: null,
    package: null,
    server_ip: null,
    cpanel_url: null,
    status: 'pending' as const,
    last_error: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('HostingProvisioningService — registro de intencao', () => {
  it('registra intencao de provisionamento com status pending', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 }) // getByDomain
      .mockResolvedValueOnce({ rows: [baseRow({ status: 'pending' })], rowCount: 1 }); // insert

    const row = await hostingProvisioningService.registerIntent({
      organizationId: ORG_ID,
      asaasSubscriptionId: SUB_ID,
      domain: DOMAIN,
    });

    expect(row.status).toBe('pending');
    expect(row.domain).toBe(DOMAIN);
    expect(row.organization_id).toBe(ORG_ID);
    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes("VALUES ($1, $2, $3, 'pending')"))).toBe(true);
    expect(sqls.some((s) => s.includes('ON CONFLICT (domain) DO UPDATE'))).toBe(true);
  });

  it('ja provisionado ativo: retorna existente sem novo insert (idempotencia)', async () => {
    const active = baseRow({
      status: 'active',
      username: 'user1',
      package: 'top_essencial',
      server_ip: '1.2.3.4',
      cpanel_url: 'https://host:2083',
    });
    mockQuery.mockResolvedValueOnce({ rows: [active], rowCount: 1 }); // soh o select

    const row = await hostingProvisioningService.registerIntent({
      organizationId: ORG_ID,
      asaasSubscriptionId: SUB_ID,
      domain: DOMAIN,
    });

    expect(row.status).toBe('active');
    expect(row.username).toBe('user1');
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('reabre registro falhado para reprocessamento sem duplicar', async () => {
    const failed = baseRow({ status: 'failed', last_error: 'external' });
    mockQuery
      .mockResolvedValueOnce({ rows: [failed], rowCount: 1 }) // getByDomain
      .mockResolvedValueOnce({ rows: [baseRow({ status: 'pending' })], rowCount: 1 }); // ON CONFLICT update

    const row = await hostingProvisioningService.registerIntent({
      organizationId: ORG_ID,
      asaasSubscriptionId: 'sub_novo',
      domain: DOMAIN,
    });

    expect(row.status).toBe('pending');
    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('ON CONFLICT (domain) DO UPDATE'))).toBe(true);
    expect(sqls.some((s) => s.includes("status = 'pending'"))).toBe(true);
  });

  it('consulta por assinatura, dominio e organizacao+dominio', async () => {
    const row = baseRow();
    mockQuery.mockResolvedValueOnce({ rows: [row], rowCount: 1 });

    await hostingProvisioningService.getBySubscription(SUB_ID);
    await hostingProvisioningService.getByDomain(DOMAIN);
    await hostingProvisioningService.getByOrganizationAndDomain(ORG_ID, DOMAIN);

    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('WHERE asaas_subscription_id = $1'))).toBe(true);
    expect(sqls.some((s) => s.includes('WHERE domain = $1'))).toBe(true);
    expect(sqls.some((s) => s.includes('WHERE organization_id = $1 AND domain = $2'))).toBe(true);
  });
});

describe('HostingProvisioningService — persistência do resultado WHM', () => {
  it('persiste o resultado do WHM e marca como active apenas se pendente/falho', async () => {
    const pending = baseRow({ status: 'pending' });
    const updated = baseRow({
      status: 'active',
      username: 'user1',
      package: 'top_essencial',
      server_ip: '1.2.3.4',
      cpanel_url: 'https://host:2083',
    });
    mockQuery.mockResolvedValueOnce({ rows: [updated], rowCount: 1 });

    const result = await hostingProvisioningService.markProvisioned({
      hostingAccountId: pending.id,
      domain: DOMAIN,
      username: 'user1',
      package: 'top_essencial',
      serverIp: '1.2.3.4',
      cpanelUrl: 'https://host:2083',
    });

    expect(result?.status).toBe('active');
    expect(result?.username).toBe('user1');
    expect(result?.package).toBe('top_essencial');
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain("status = 'active'");
    expect(sql).toContain("AND status IN ('pending', 'failed')");
    expect(sql).not.toContain('rawResponse');
  });

  it('nao sobrescreve registro ja ativo (condicao de corrida)', async () => {
    const active = baseRow({ status: 'active' });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // WHERE ... AND status IN ('pending','failed') nao casa

    const result = await hostingProvisioningService.markProvisioned({
      hostingAccountId: active.id,
      domain: DOMAIN,
      username: 'user2',
      package: 'pkg',
      serverIp: '1.2.3.4',
      cpanelUrl: 'https://host:2083',
    });

    expect(result).toBeNull();
  });

  it('falha parcial: WHM cria conta mas banco falha ao persistir -> erro propagado, registro nao marcado', async () => {
    mockQuery.mockRejectedValueOnce(new Error('falha de banco ao persistir'));

    await expect(
      hostingProvisioningService.markProvisioned({
        hostingAccountId: 'host_1',
        domain: DOMAIN,
        username: 'user1',
        package: 'top_essencial',
        serverIp: '1.2.3.4',
        cpanelUrl: 'https://host:2083',
      })
    ).rejects.toThrow(/falha de banco/);
  });

  it('registra falha de provisionamento como failed, recuperavel, sem desfazer financeiro', async () => {
    const pending = baseRow({ status: 'pending' });
    const failed = baseRow({ status: 'failed', last_error: 'external_unavailable' });
    mockQuery.mockResolvedValueOnce({ rows: [failed], rowCount: 1 });

    const result = await hostingProvisioningService.markFailed({
      hostingAccountId: pending.id,
      domain: DOMAIN,
      errorCategory: 'external_unavailable',
    });

    expect(result?.status).toBe('failed');
    expect(result?.last_error).toBe('external_unavailable');
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain("status = 'failed'");
    expect(sql).toContain("AND status = 'pending'");
  });

  it('markFailed so altera quando o registro esta pending', async () => {
    const active = baseRow({ status: 'active' });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const result = await hostingProvisioningService.markFailed({
      hostingAccountId: active.id,
      domain: DOMAIN,
      errorCategory: 'external',
    });

    expect(result).toBeNull();
  });
});

describe('HostingProvisioningService — recuperacao de registros pendentes', () => {
  it('lista registros pendentes ordenados para o trabalhador de outbox', async () => {
    const rows = [
      baseRow({ status: 'pending', domain: 'a.com.br' }),
      baseRow({ status: 'pending', domain: 'b.com.br' }),
    ];
    mockQuery.mockResolvedValueOnce({ rows, rowCount: 2 });

    const pending = await hostingProvisioningService.getPending(10);

    expect(pending.length).toBe(2);
    expect(pending.every((r) => r.status === 'pending')).toBe(true);
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain("status = 'pending'");
    expect(sql).toContain('ORDER BY created_at ASC');
  });

  it('lista registros falhados para recuperacao manual ou retry', async () => {
    const rows = [baseRow({ status: 'failed', domain: 'c.com.br' })];
    mockQuery.mockResolvedValueOnce({ rows, rowCount: 1 });

    const failed = await hostingProvisioningService.getFailed(5);

    expect(failed.length).toBe(1);
    expect(failed[0].status).toBe('failed');
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toContain("status = 'failed'");
  });
});

describe('HostingProvisioningService — utilitarios', () => {
  it('categorizeProvisioningError reduz erros a categorias genericas', () => {
    expect(categorizeProvisioningError(new Error('ECONNREFUSED'))).toBe('external_unavailable');
    expect(categorizeProvisioningError(new Error('timeout'))).toBe('external_unavailable');
    expect(categorizeProvisioningError(new Error('already exists'))).toBe('already_exists');
    expect(categorizeProvisioningError(new Error('outro erro'))).toBe('external');
    expect(categorizeProvisioningError({})).toBe('unknown');
  });
});
