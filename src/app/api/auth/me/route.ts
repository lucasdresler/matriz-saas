import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken, SESSION_COOKIE_NAME } from '@/lib/auth';
import { query } from '@/lib/db';

export async function GET(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  const payload = await verifySessionToken(token);
  if (!payload || typeof payload.userId !== 'string') {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  try {
    const res = await query(
      `SELECT id, email, name, role, must_change_password
       FROM auth.users
       WHERE id = $1
       LIMIT 1;`,
      [payload.userId]
    );
    const dbUser = res.rows[0];
    if (!dbUser) {
      return NextResponse.json({ authenticated: false }, { status: 401 });
    }

    return NextResponse.json({
      authenticated: true,
      user: {
        id: dbUser.id,
        email: dbUser.email,
        name: dbUser.name,
        role: dbUser.role,
        mustChangePassword: Boolean(dbUser.must_change_password),
      },
    });
  } catch (error) {
    console.error('[Auth Me] Erro ao validar usuário da sessão:', error);
    return NextResponse.json({ error: 'Erro interno ao verificar sessão.' }, { status: 500 });
  }
}
