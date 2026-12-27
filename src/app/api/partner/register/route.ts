import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';
import { generateTemporaryPassword, hashPassword } from '@/lib/auth';
import { syncPartnerTraefikRoute } from '@/lib/traefik-routes';

function verifyWebhookSignature(rawBody: string, timestamp: string, signature: string): boolean {
  const secret = process.env.PARTNERS_WEBHOOK_SECRET?.trim() || '';
  if (!secret || !/^\d+$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature)) {
    return false;
  }
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
    return false;
  }
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'));
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const timestamp = req.headers.get('x-alllogic-timestamp') || '';
    const signature = (req.headers.get('x-alllogic-signature') || '').toLowerCase();

    if (!verifyWebhookSignature(rawBody, timestamp, signature)) {
      return NextResponse.json({ error: 'Assinatura inválida.' }, { status: 401 });
    }

    const body = JSON.parse(rawBody);
    const companyName = String(body.companyName || '').trim();
    const tradeName = String(body.tradeName || '').trim();
    const cnpj = String(body.cnpj || '').replace(/\D/g, '');
    const taxRegime = String(body.taxRegime || '').trim();
    const municipalRegistration = String(body.municipalRegistration || '').trim();
    const legalRepName = String(body.legalRepName || '').trim();
    const legalRepCpf = String(body.legalRepCpf || '').replace(/\D/g, '');
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const model = String(body.model || 'Parceiro White Label').trim();
    const estimatedClients = String(body.estimatedClients || '').trim();
    const websiteUrl = String(body.websiteUrl || '').trim();
    const desiredDomain = String(body.desiredDomain || '').trim().toLowerCase();
    const postalCode = String(body.postalCode || '').replace(/\D/g, '');
    const address = String(body.address || '').trim();
    const addressNumber = String(body.addressNumber || '').trim();
    const complement = String(body.complement || '').trim();
    const neighborhood = String(body.neighborhood || '').trim();
    const city = String(body.city || '').trim();
    const state = String(body.state || '').trim().toUpperCase();

    if (!companyName || cnpj.length !== 14 || !legalRepName || legalRepCpf.length !== 11 || !email || !phone) {
      return NextResponse.json({ error: 'Dados obrigatórios da empresa ou responsável inválidos.' }, { status: 400 });
    }

    const existingUser = await query(
      `SELECT id FROM auth.users WHERE LOWER(email) = $1 LIMIT 1;`,
      [email]
    );
    if (existingUser.rows.length > 0) {
      return NextResponse.json(
        { error: 'Este e-mail já possui uma conta cadastrada no Hub.' },
        { status: 409 }
      );
    }

    const displayName = tradeName || companyName;
    const baseSlug =
      displayName
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'parceiro';
    const slug = `${baseSlug}-${Math.floor(1000 + Math.random() * 9000)}`;

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = hashPassword(temporaryPassword);

    const created = await withTransaction(async (client) => {
      const orgRes = await client.query(
        `INSERT INTO public.organizations (
           name, slug, category, plan, whatsapp_phone, whatsapp_status, ai_active, enabled_modules
         ) VALUES ($1, $2, $3, 'Parceiro White Label', $4, 'disconnected', true, $5::jsonb)
         RETURNING id, slug;`,
        [displayName, slug, model, phone, JSON.stringify(['combo'])]
      );
      const orgId = orgRes.rows[0].id as string;

      await client.query(
        `INSERT INTO public.partner_profiles (
           organization_id, company_name, trade_name, cnpj, tax_regime, municipal_registration,
           legal_rep_name, legal_rep_cpf, email, phone, business_model, estimated_clients,
           website_url, postal_code, address, address_number, complement, neighborhood, city, state
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20);`,
        [
          orgId, companyName, tradeName, cnpj, taxRegime, municipalRegistration,
          legalRepName, legalRepCpf, email, phone, model, estimatedClients,
          websiteUrl, postalCode, address, addressNumber, complement, neighborhood, city, state,
        ]
      );

      await client.query(
        `INSERT INTO public.partner_branding (
           organization_id, brand_name, brand_subtitle, logo_url, primary_color, custom_domain
         ) VALUES ($1::uuid, $2, 'Plataforma Operacional', '', '#1F6FFF', $3);`,
        [orgId, displayName, desiredDomain]
      );

      const userRes = await client.query(
        `INSERT INTO auth.users (
           email, name, password_hash, role, must_change_password, cpf_cnpj
         ) VALUES ($1, $2, $3, 'agency_admin', true, $4)
         RETURNING id;`,
        [email, legalRepName, passwordHash, cnpj]
      );
      const userId = userRes.rows[0].id as string;

      await client.query(
        `INSERT INTO public.organization_members (organization_id, user_id, role)
         VALUES ($1::uuid, $2::uuid, 'owner');`,
        [orgId, userId]
      );

      return { orgId, slug: orgRes.rows[0].slug as string };
    });

    await syncPartnerTraefikRoute(created.orgId, desiredDomain);

    return NextResponse.json({
      success: true,
      organizationId: created.orgId,
      slug: created.slug,
      email,
      temporaryPassword,
      loginUrl: 'https://hub.agillex.com.br/login',
    });
  } catch (error) {
    console.error('[Partner Register API] Erro:', error);
    return NextResponse.json({ error: 'Erro interno ao habilitar conta do parceiro.' }, { status: 500 });
  }
}
