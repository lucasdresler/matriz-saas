import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { verifySessionToken, SESSION_COOKIE_NAME, verifyPassword, hashPassword } from '@/lib/auth';

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (!token) {
      return NextResponse.json({ error: 'Não autenticado' }, { status: 401 });
    }

    const payload = await verifySessionToken(token);
    if (!payload || !payload.email) {
      return NextResponse.json({ error: 'Sessão inválida ou expirada' }, { status: 401 });
    }

    const body = await req.json();
    const { currentPassword, newPassword, confirmPassword } = body;

    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
      return NextResponse.json(
        { error: 'Senha atual e nova senha são obrigatórias' },
        { status: 400 }
      );
    }

    if (currentPassword.length > 256 || newPassword.length > 256) {
      return NextResponse.json(
        { error: 'A senha excede o tamanho máximo permitido' },
        { status: 400 }
      );
    }

    if (newPassword.length < 8) {
      return NextResponse.json(
        { error: 'A nova senha deve ter no mínimo 8 caracteres' },
        { status: 400 }
      );
    }

    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      return NextResponse.json(
        { error: 'A confirmação de senha não confere com a nova senha' },
        { status: 400 }
      );
    }

    const userEmail = payload.email.trim().toLowerCase();

    // 1. Buscar usuário no banco (obrigatório: não existe login por senha fixa nem bypass)
    const res = await query(
      'SELECT id, email, password_hash, name, role FROM auth.users WHERE LOWER(email) = $1 LIMIT 1;',
      [userEmail]
    );

    const userRow = res.rows[0];
    if (!userRow) {
      return NextResponse.json(
        { error: 'Usuário não encontrado' },
        { status: 401 }
      );
    }

    let isCurrentValid = false;
    if (userRow.password_hash) {
      isCurrentValid = verifyPassword(currentPassword, userRow.password_hash);
    }

    if (!isCurrentValid) {
      return NextResponse.json(
        { error: 'Senha atual incorreta' },
        { status: 400 }
      );
    }

    // 2. Gerar novo hash e atualizar apenas o usuário autenticado (sem fallback de identidade)
    const newHash = hashPassword(newPassword);

    await query(`
      UPDATE auth.users
      SET password_hash = $1,
          must_change_password = false,
          password_changed_at = NOW(),
          updated_at = NOW()
      WHERE LOWER(email) = $2;
    `, [newHash, userEmail]);

    return NextResponse.json({
      success: true,
      message: 'Senha alterada com sucesso!',
    });
  } catch (error: any) {
    console.error('[Change Password Error]:', error);
    return NextResponse.json(
      { error: error?.message || 'Erro ao alterar senha' },
      { status: 500 }
    );
  }
}
