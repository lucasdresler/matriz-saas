import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { verifyPassword, signSessionToken, SESSION_COOKIE_NAME, hashPassword } from '@/lib/auth';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import crypto from 'crypto';

function secureEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { email, password, rememberMe = true } = body;

    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return NextResponse.json(
        { error: 'E-mail e senha são obrigatórios' },
        { status: 400 }
      );
    }

    if (email.length > 255 || password.length > 256) {
      return NextResponse.json(
        { error: 'Credenciais inválidas' },
        { status: 400 }
      );
    }

    const cleanInput = email.trim().toLowerCase();
    const docDigits = cleanInput.includes('@') ? '' : cleanInput.replace(/\D/g, '');
    const isDocumentLogin = !cleanInput.includes('@') && (docDigits.length === 11 || docDigits.length === 14);
    const rateKey = isDocumentLogin ? docDigits : cleanInput;
    const clientIp = req.headers ? getClientIp(req.headers) : 'local';
    if (clientIp !== 'local') {
      const rate = checkRateLimit(`login:${clientIp}:${rateKey}`, 20, 15 * 60 * 1000);
      if (!rate.allowed) {
        return NextResponse.json(
          { error: 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.' },
          { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
        );
      }
    }

    // 1. Buscar usuário no banco de dados (por e-mail ou CPF/CNPJ)
    let userRow: any = null;
    try {
      const res = isDocumentLogin
        ? await query(
            'SELECT id, email, password_hash, name, role, must_change_password FROM auth.users WHERE cpf_cnpj = $1 LIMIT 1;',
            [docDigits]
          )
        : await query(
            'SELECT id, email, password_hash, name, role, must_change_password FROM auth.users WHERE LOWER(email) = $1 LIMIT 1;',
            [cleanInput]
          );
      if (res.rows.length > 0) {
        userRow = res.rows[0];
      }
    } catch (dbErr) {
      console.warn('[Auth Login] Erro ao consultar tabela auth.users:', dbErr);
    }

    const cleanEmail = userRow?.email ? String(userRow.email).trim().toLowerCase() : cleanInput;

    let isValid = false;
    let userData = {
      id: userRow?.id || null,
      email: cleanEmail,
      name: userRow?.name || 'Usuário',
      role: userRow?.role || 'member',
      mustChangePassword: Boolean(userRow?.must_change_password),
    };

    if (userRow && userRow.password_hash) {
      isValid = verifyPassword(password, userRow.password_hash);
    }

    // 2. Administrador master configurado exclusivamente via variáveis de ambiente.
    // Não existem credenciais master hardcoded nem fallbacks previsíveis.
    const masterEmail = process.env.ADMIN_EMAIL;
    const masterPass = process.env.ADMIN_PASSWORD;

    if (
      !isValid &&
      masterEmail &&
      masterPass &&
      cleanEmail === masterEmail.toLowerCase() &&
      secureEquals(password, masterPass)
    ) {
      isValid = true;
      const masterId = userRow?.id || crypto.randomUUID();
      userData = {
        id: masterId,
        email: masterEmail.toLowerCase(),
        name: userRow?.name || 'Administrador Master',
        role: 'super_admin',
        mustChangePassword: false,
      };

      // Garante persistência do master admin no banco para logins posteriores
      try {
        const hashed = hashPassword(masterPass);
        const upsertRes = await query(`
          INSERT INTO auth.users (id, email, password_hash, name, role, updated_at)
          VALUES ($1, $2, $3, $4, $5, NOW())
          ON CONFLICT (email) DO UPDATE SET password_hash = $3, name = $4, role = $5, updated_at = NOW()
          RETURNING id;
        `, [masterId, masterEmail.toLowerCase(), hashed, userData.name, userData.role]);
        if (upsertRes.rows[0]?.id) {
          userData.id = upsertRes.rows[0].id;
        }
      } catch (upsertErr) {
        console.warn('[Auth Login] Não foi possível persistir master admin no banco:', upsertErr);
      }
    }

    if (!isValid) {
      return NextResponse.json(
        { error: 'E-mail ou senha incorretos. Verifique suas credenciais.' },
        { status: 401 }
      );
    }

    // Restringir cada perfil ao seu ambiente institucional.
    const hostname = req.nextUrl.hostname.toLowerCase();

    if (
      hostname === 'hub.agillex.com.br' &&
      userData.role === 'super_admin'
    ) {
      return NextResponse.json(
        { error: 'A administração corporativa deve ser acessada pelo AllLogic Hub.' },
        { status: 403 }
      );
    }

    if (
      hostname === 'hub.alllogiconline.com.br' &&
      userData.role !== 'super_admin'
    ) {
      return NextResponse.json(
        { error: 'Clientes devem acessar o Agillex Hub.' },
        { status: 403 }
      );
    }

    // 4. Gerar Token de Sessão Assinado
    const token = await signSessionToken({
      userId: userData.id,
      email: userData.email,
      name: userData.name,
      role: userData.role,
    });

    const response = NextResponse.json({
      success: true,
      user: userData,
    });

    // 5. Configurar Cookie HTTP-only
    const maxAge = rememberMe ? 60 * 60 * 24 * 30 : 60 * 60 * 24; // 30 dias ou 24h
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge,
    });

    return response;
  } catch (error: any) {
    console.error('[Auth Login] Erro interno:', error);
    return NextResponse.json(
      { error: error.message || 'Erro interno no servidor de autenticação' },
      { status: 500 }
    );
  }
}
