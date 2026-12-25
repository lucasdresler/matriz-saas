import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({
  query: vi.fn(),
}));

import { query } from '@/lib/db';
import {
  buildAffiliateExternalReference,
  buildHostingAffiliateExternalReference,
  parseHostingAffiliateExternalReference,
  getAffiliateCategoryForModule,
  getAffiliateCodeFromRequest,
  getAffiliateClickAtFromRequest,
  getAffiliateClickProofFromRequest,
  resolveAffiliateCodeFromRequest,
  resolveAffiliateAttributionFromRequest,
  normalizeAffiliateCode,
  registerAffiliatePaymentReference,
  buildAffiliatePricingSnapshot,
  hashAffiliatePricingSnapshot,
} from '@/lib/affiliate-referral';

const mockedQuery = vi.mocked(query);

describe('AllLogic Partners — referência de afiliado', () => {
  beforeEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); mockedQuery.mockReset(); });

  it('normaliza códigos atuais e legados e rejeita formatos inválidos', () => {
    expect(normalizeAffiliateCode('al-a1b2c3d4')).toBe('AL-A1B2C3D4');
    expect(normalizeAffiliateCode('al-12345')).toBe('AL-12345');
    expect(normalizeAffiliateCode('AL-1234')).toBeNull();
    expect(normalizeAffiliateCode('AL-123456')).toBeNull();
    expect(normalizeAffiliateCode('../AL-12345')).toBeNull();
  });

  it('lê o código do cookie HttpOnly enviado pelo navegador', () => {
    const request = new Request('https://hub.agillex.com.br/api/checkout', {
      headers: { cookie: 'session=abc; alllogic_partner_ref=AL-A1B2C3D4' },
    });
    expect(getAffiliateCodeFromRequest(request)).toBe('AL-A1B2C3D4');
  });

  it('lê o cookie auxiliar usado nos domínios do Hub', () => {
    const request = new Request('https://hub.agillex.com.br/api/checkout', {
      headers: { cookie: 'alllogic_partner_ref_client=AL-12345' },
    });
    expect(getAffiliateCodeFromRequest(request)).toBe('AL-12345');
  });

  it('lê timestamp e prova HMAC do clique encaminhados pelo site institucional', () => {
    const request = new Request('https://hub.agillex.com.br/api/checkout', {
      headers: {
        cookie: 'alllogic_partner_ref_client=AL-A1B2C3D4; alllogic_partner_ref_client_clicked_at=2026-12-17T10%3A00%3A00-03%3A00; alllogic_partner_ref_client_click_proof=' + 'a'.repeat(64),
      },
    });
    expect(getAffiliateClickAtFromRequest(request)).toBe('2026-12-17T10:00:00-03:00');
    expect(getAffiliateClickProofFromRequest(request)).toBe('a'.repeat(64));
  });

  it('preserva a referência existente quando a ponte de leads ainda não está configurada', async () => {
    vi.stubEnv('ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL', '');
    vi.stubEnv('ALLLOGIC_PARTNERS_WEBHOOK_SECRET', '');
    const request = new Request('https://hub.agillex.com.br/api/checkout', {
      headers: { cookie: 'alllogic_partner_ref_client=AL-A1B2C3D4' },
    });
    await expect(resolveAffiliateCodeFromRequest(request, { email: 'cliente@example.com', phone: '11999999999' }))
      .resolves.toBe('AL-A1B2C3D4');
  });

  it('preserva checkout quando o segredo financeiro existe e a ponte opcional não está configurada', async () => {
    vi.stubEnv('ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL', '');
    vi.stubEnv('ALLLOGIC_PARTNERS_WEBHOOK_SECRET', 'unit-test-shared-secret');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const request = new Request('https://hub.agillex.com.br/api/checkout', {
      headers: { cookie: 'alllogic_partner_ref_client=AL-A1B2C3D4' },
    });
    await expect(resolveAffiliateCodeFromRequest(request, { email: 'cliente@example.com', phone: '11999999999' }))
      .resolves.toBe('AL-A1B2C3D4');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falha fechado quando a URL da ponte está configurada sem o segredo HMAC', async () => {
    vi.stubEnv('ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL', 'https://partners-homologacao.alllogiconline.com.br/api/affiliate-lead-attribution.php');
    vi.stubEnv('ALLLOGIC_PARTNERS_WEBHOOK_SECRET', '');
    const request = new Request('https://hub.agillex.com.br/api/checkout');
    await expect(resolveAffiliateCodeFromRequest(request, { email: 'cliente@example.com', phone: '11999999999' }))
      .rejects.toThrow('Integração de atribuição manual do AllLogic Partners incompleta.');
  });

  it('consulta a ponte HMAC e aceita a atribuição manual resolvida pelo Partners', async () => {
    vi.stubEnv('ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL', 'https://alllogiconline.com.br/api/affiliate-lead-attribution.php');
    vi.stubEnv('ALLLOGIC_PARTNERS_WEBHOOK_SECRET', 'unit-test-shared-secret');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, affiliateCode: 'AL-B1C2D3E4' }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const request = new Request('https://hub.agillex.com.br/api/checkout', {
      headers: { cookie: 'alllogic_partner_ref_client=AL-A1B2C3D4; alllogic_partner_ref_client_clicked_at=2026-12-17T10%3A00%3A00-03%3A00; alllogic_partner_ref_client_click_proof=' + 'c'.repeat(64) },
    });
    const result = await resolveAffiliateCodeFromRequest(request, {
      email: 'cliente@example.com', phone: '(11) 99999-9999', cnpj: '11.222.333/0001-81',
    });
    expect(result).toBe('AL-B1C2D3E4');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://alllogiconline.com.br/api/affiliate-lead-attribution.php');
    expect(options.method).toBe('POST');
    const body = JSON.parse(options.body);
    expect(body).toMatchObject({
      schemaVersion: 1, email: 'cliente@example.com', phone: '11999999999',
      cnpj: '11222333000181', currentAffiliateCode: 'AL-A1B2C3D4',
      currentAffiliateClickedAt: '2026-12-17T10:00:00-03:00',
      currentAffiliateClickProof: 'c'.repeat(64),
    });
    expect(options.headers['X-AllLogic-Signature']).toMatch(/^[a-f0-9]{64}$/);
    const expectedSignature = createHmac('sha256', 'unit-test-shared-secret')
      .update(options.headers['X-AllLogic-Timestamp'] + '.' + options.body)
      .digest('hex');
    expect(options.headers['X-AllLogic-Signature']).toBe(expectedSignature);
  });

  it('retorna protocolo somente quando a atribuição resolvida é de lead manual', async () => {
    vi.stubEnv('ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL', 'https://alllogiconline.com.br/api/affiliate-lead-attribution.php');
    vi.stubEnv('ALLLOGIC_PARTNERS_WEBHOOK_SECRET', 'unit-test-shared-secret');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ok: true, affiliateCode: 'AL-B1C2D3E4', source: 'manual_lead', protocol: 'ALP-20261217-A1B2C3D4',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const result = await resolveAffiliateAttributionFromRequest(
      new Request('https://hub.agillex.com.br/api/checkout'),
      { email: 'cliente@example.com', phone: '11999999999' },
    );
    expect(result).toEqual({ affiliateCode: 'AL-B1C2D3E4', manualLeadProtocol: 'ALP-20261217-A1B2C3D4' });
  });

  it('rejeita endpoint de atribuição fora do domínio institucional ou sem HTTPS', async () => {
    vi.stubEnv('ALLLOGIC_PARTNERS_LEAD_LOOKUP_URL', 'http://evil.example/api/affiliate-lead-attribution.php');
    vi.stubEnv('ALLLOGIC_PARTNERS_WEBHOOK_SECRET', 'unit-test-shared-secret');
    const request = new Request('https://hub.agillex.com.br/api/checkout');
    await expect(resolveAffiliateCodeFromRequest(request, { email: 'cliente@example.com', phone: '11999999999' }))
      .rejects.toThrow('Endpoint de atribuição manual do AllLogic Partners inválido.');
  });

  it('mantém o cookie de 60 dias como fonte de verdade mesmo se o Referer vier de uma aba antiga', () => {
    const request = new Request('https://hub.agillex.com.br/api/checkout', {
      headers: {
        cookie: 'alllogic_partner_ref_client=AL-12345',
        referer: 'https://hub.agillex.com.br/checkout?ref=AL-A1B2C3D4',
      },
    });
    expect(getAffiliateCodeFromRequest(request)).toBe('AL-12345');
  });

  it('não atribui por Referer quando não há cookie válido', () => {
    const request = new Request('https://hub.agillex.com.br/api/checkout', {
      headers: { referer: 'https://hub.agillex.com.br/checkout?ref=AL-12345' },
    });
    expect(getAffiliateCodeFromRequest(request)).toBeNull();
  });

  it('classifica os produtos comerciais da Família Agillex como SaaS', () => {
    for (const module of ['agenda', 'atendimento', 'combo', 'destrava', 'cobranca', 'reputacao', 'ged']) {
      expect(getAffiliateCategoryForModule(module)).toBe('saas');
    }
    expect(getAffiliateCategoryForModule('crm')).toBeNull();
    expect(getAffiliateCategoryForModule('hospedagem')).toBe('hosting');
    expect(getAffiliateCategoryForModule('dominio')).toBeNull();
  });

  it('monta externalReference compacta para fallback do webhook', () => {
    expect(buildAffiliateExternalReference('AL-A1B2C3D4', 'agenda_pro', 'monthly'))
      .toBe('affiliate:AL-A1B2C3D4:agenda_pro:monthly');
    expect(buildAffiliateExternalReference(null, 'agenda_pro', 'monthly')).toBeUndefined();
  });

  it('preserva a referência de hospedagem e inclui fallback de atribuição', () => {
    const reference = buildHostingAffiliateExternalReference(
      'hospedagem_profissional', 'cliente.com.br', 'AL-A1B2C3D4', 'yearly'
    );
    expect(reference).toBe('hosting:hospedagem_profissional:cliente.com.br:affiliate:AL-A1B2C3D4:yearly');
    expect(parseHostingAffiliateExternalReference(reference)).toEqual({
      affiliateCode: 'AL-A1B2C3D4',
      planId: 'hospedagem_profissional',
      domain: 'cliente.com.br',
      category: 'hosting',
      billingCycle: 'yearly',
    });
    expect(parseHostingAffiliateExternalReference('hosting:hospedagem_profissional:cliente.com.br')).toBeNull();
    expect(buildHostingAffiliateExternalReference('hospedagem_profissional', 'cliente.com.br', null, 'monthly'))
      .toBe('hosting:hospedagem_profissional:cliente.com.br');
  });


  it('gera snapshot econômico versionado e hash determinístico', () => {
    const snapshot = buildAffiliatePricingSnapshot({
      affiliateCode: 'AL-A1B2C3D4',
      planId: 'agenda_inicial',
      category: 'saas',
      billingCycle: 'yearly',
      originalAmount: 478.80,
    });
    expect(snapshot.originalAmountCents).toBe(47880);
    expect(snapshot.eligibleAmountCents).toBe(47880);
    expect(snapshot.commissionRateBps).toBe(1500);
    expect(hashAffiliatePricingSnapshot(snapshot)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashAffiliatePricingSnapshot(snapshot)).toBe(hashAffiliatePricingSnapshot(snapshot));
  });

  it('aplica 20% pontual para Website e 15% pontual para Sistemas sob Medida e Automação', () => {
    const website = buildAffiliatePricingSnapshot({
      affiliateCode: 'AL-A1B2C3D4', planId: 'website_project', category: 'website',
      billingCycle: 'one_time', originalAmount: 1000,
    });
    const custom = buildAffiliatePricingSnapshot({
      affiliateCode: 'AL-A1B2C3D4', planId: 'custom_project', category: 'custom',
      billingCycle: 'one_time', originalAmount: 1000,
    });
    expect(website.commissionRateBps).toBe(1000);
    expect(custom.commissionRateBps).toBe(1000);
    expect(() => buildAffiliatePricingSnapshot({
      affiliateCode: 'AL-A1B2C3D4', planId: 'custom_project', category: 'custom',
      billingCycle: 'monthly', originalAmount: 1000,
    })).toThrow('Snapshot econômico de afiliado inválido.');
  });

  it('rejeita snapshot com valor elegível acima do contratado', () => {
    expect(() => buildAffiliatePricingSnapshot({
      affiliateCode: 'AL-A1B2C3D4',
      planId: 'agenda_inicial',
      category: 'saas',
      billingCycle: 'monthly',
      originalAmount: 100,
      eligibleAmount: 120,
    })).toThrow('Snapshot econômico de afiliado inválido.');
  });

  it('persiste referência somente quando há código e ID Asaas', async () => {
    mockedQuery.mockResolvedValue({ rows: [], rowCount: 1 } as never);
    await registerAffiliatePaymentReference({
      affiliateCode: 'AL-A1B2C3D4',
      planId: 'agenda_pro',
      category: 'saas',
      billingCycle: 'monthly',
      originalAmount: 49.90,
      subscriptionId: 'sub_123',
    });
    expect(mockedQuery).toHaveBeenCalledTimes(1);
    expect(mockedQuery.mock.calls[0][1]).toEqual([
      'AL-A1B2C3D4', 'agenda_pro', 'saas', 'monthly', null, 'sub_123',
      49.9, 49.9, 1500, 'BRL',
      JSON.stringify({ schemaVersion: 1, planId: 'agenda_pro', category: 'saas', billingCycle: 'monthly', originalAmountCents: 4990, eligibleAmountCents: 4990, commissionRateBps: 1500, currency: 'BRL', pricingSource: 'checkout_catalog_v1' }),
      expect.any(String), null,
    ]);

    mockedQuery.mockClear();
    await registerAffiliatePaymentReference({
      affiliateCode: 'invalid',
      planId: 'agenda_pro',
      category: 'saas',
      billingCycle: 'monthly',
      originalAmount: 49.90,
      subscriptionId: 'sub_456',
    });
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});
