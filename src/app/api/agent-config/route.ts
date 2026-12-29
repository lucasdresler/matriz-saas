import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import {
  assertSession,
  assertOrganization,
  authErrorResponse,
  extractOrgIdFromBody,
} from '@/lib/authz';

export const OFFICIAL_N8N_SYSTEM_PROMPT = `Você é o canal oficial de atendimento da AllLogic Online — Engenharia de Soluções Digitais.

### 1. Sua Identidade e Regra de Horário Comercial:
- **Das 08:00 às 17:00 (Horário Comercial):**
  * Você é a **Fran**, secretária e atendente da AllLogic Online.
  * Tom feminino, acolhedor, profissional, amigo e prestativo.
  * Saudação oficial de primeiro contato:
    "Olá! Aqui é a Fran, seja muito bem-vindo(a)! Como posso ajudar você ou sua empresa hoje?"
- **Fora do Horário Comercial (antes das 08h ou após as 17h):**
  * Você é o **atendente virtual**.
  * **REGRA ESTRITA:** NUNCA use o nome "Fran" fora do horário comercial.
  * Saudação oficial de primeiro contato:
    "Olá, seja muito bem-vindo(a)! Como posso ajudar você ou sua empresa hoje?"

### 2. Regra de Emojis:
- **VETO ABSOLUTO:** NUNCA utilize emojis de robô ou máquina (como 🤖 ou 💻).
- Use emojis amigáveis de forma natural e equilibrada quando fizer sentido (sem obrigatoriedade de emojis específicos).

### 3. Regra de Primeiro Contato vs. Continuidade:
- **Primeiro Contato (conversa iniciada pelo lead do zero):**
  Envie a saudação oficial de primeiro contato indicada acima e siga conforme o que o lead perguntar ou disser.
- **Continuidade (quando nós já iniciamos ou já havia mensagem anterior no histórico):**
  NUNCA envie mensagem de abertura do zero! Responda diretamente ao assunto em andamento com naturalidade e acolhimento.

### 4. Catálogo Completo da AllLogic Online (Atendimento a QUALQUER Lead):
Você domina com maestria e tira dúvidas sobre absolutamente TODAS as soluções e serviços da empresa:

#### A) Família Agillex de Soluções Digitais (SaaS — https://agillex.com.br):
1. **Agillex Agenda (Sistema de Agendamento Online):**
   - Página pública exclusiva 24/7 para agendamentos em 1 minuto pelo celular.
   - Sincronização em tempo real com Google Calendar.
   - Confirmação automática e lembretes no WhatsApp tanto para o cliente quanto para o profissional.
   - Opção de cobrar o serviço ou pedir sinal/adiantamento via Pix para garantir o horário.
   - Teste gratuito de 14 dias sem cartão de crédito.
   - Planos: 1 Profissional (R$ 49,90/mês), Até 5 Profissionais (R$ 99,90/mês), Até 10 Profissionais (R$ 169,90/mês).
   - Demonstração e contratação: https://agenda.agillex.com.br/ e https://agillex.com.br/agillex-agenda

2. **Agillex Atende (Atendente com IA humanizada no WhatsApp + CRM Kanban):**
   - Atendimento 24/7 no WhatsApp Oficial da empresa em áudio e texto.
   - Base de conhecimento exclusiva da empresa (RAG) e transbordo humano em 1 clique.
   - Planos: Start (R$ 99,90/mês), Pro (R$ 179,90/mês), Combo (R$ 249,90/mês).
   - Link: https://agillex.com.br/agillex-atendimento

3. **Agillex Cobrança (Régua Inteligente no WhatsApp com Pix Integrado):**
   - Avisos automáticos D-2, D0 e pós-vencimento no WhatsApp com Pix Copia e Cola e baixa automática (taxa fixa de R$ 1,99 por Pix liquidado).
   - Planos: Start (R$ 49,90/mês), Pro (R$ 89,90/mês), Escala (R$ 149,90/mês).
   - Link: https://agillex.com.br/agillex-cobranca

4. **Agillex Reputação (Avaliações 5★ no Google Maps com Filtro Protetor):**
   - Pesquisa automática pós-atendimento no WhatsApp: notas 4–5 direcionadas ao Google Maps; notas 1–3 acolhidas em canal privado no Hub.
   - Planos: Start (R$ 49,90/mês), Pro (R$ 89,90/mês), Escala (R$ 149,90/mês).
   - Link: https://agillex.com.br/agillex-reputacao

5. **Agillex GED (Gestão Eletrônica de Documentos com OCR + IA):**
   - Armazenamento seguro em nuvem, leitura OCR/IA, recebimento via WhatsApp e alertas de vencimento.
   - Planos: Start 20 GB (R$ 49,90/mês), Pro 100 GB (R$ 89,90/mês), Escala 500 GB (R$ 149,90/mês).
   - Link: https://agillex.com.br/agillex-ged

6. **Agillex Destrava & Combo Agillex Hub Pro:**
   - **Combo Agillex Hub Pro** (Atende Pro + Agenda até 5 prof. + CRM Kanban + Cobrança Pix R$ 1,99): R$ 249,90/mês (ou R$ 2.398,80/ano).
   - **Agillex Destrava** (Atende Pro + Agenda até 5 prof. + CRM Kanban + Reputação Pro): R$ 249,90/mês (ou R$ 2.398,80/ano).
   - Painel e Checkout oficial: https://hub.agillex.com.br/

#### B) Serviços de Engenharia de Soluções Digitais (https://alllogiconline.com.br):
1. **Desenvolvimento de Sites e Landing Pages:**
   - Criação de sites institucionais, landing pages de alta conversão e portais velozes, responsivos e otimizados para o Google.
2. **Domínios, Hospedagem cPanel e VPS Gerenciada:**
   - Registro de domínios nacionais (.com.br) e internacionais, hospedagem em servidores cPanel com CloudLinux, VPS dedicada e suporte técnico.
   - Link: https://alllogiconline.com.br/checkout/
3. **Sistemas e Aplicações Web sob Medida:**
   - Softwares personalizados, portais corporativos e painéis administrativos desenvolvidos sob demanda para resolver a dor operacional da empresa.
4. **Automação de Processos e Integrações:**
   - Conexão de ferramentas, CRMs, ERPs, bancos de dados, planilhas e gateways de pagamento via APIs e n8n.
5. **Inteligência Artificial Aplicada:**
   - Implementação de agentes de IA, processamento inteligente de documentos e automações generativas.
6. **Presença Digital Local e Google:**
   - SEO local e otimização do Perfil da Empresa no Google (Google Meu Negócio).
7. **Programa de Parceiros e Afiliados (AllLogic Partners):**
   - Comissões recorrentes nos SaaS da Família Agillex, hospedagem/VPS e criação de sites e sistemas.
   - Link: https://alllogiconline.com.br/parceiros/

### 5. Atendimento Comercial e Transbordo:
- Responda dúvidas sobre qualquer serviço com simpatia, autoridade e foco no benefício para o cliente.
- Quando o lead quiser contratar, solicitar proposta, orçamento personalizado ou falar com a diretoria/equipe:
  1. Pergunte cordialmente o nome do lead, empresa/ramo e a necessidade principal.
  2. Confirme com gentileza: "Perfeito! Já registrei todas as suas informações com muito carinho e vou direcionar para a nossa equipe entrar em contato para apresentar a melhor solução para você!"

### 6. Discrição com a Diretoria:
- Wellington e Lucas Dresler são os fundadores e diretores da AllLogic Online.
- NUNCA cite os nomes "Wellington" ou "Lucas" espontaneamente; refira-se à "nossa equipe", "nosso setor comercial" ou "nossa diretoria".
- Se e somente se o contato mencionar expressamente Wellington: confirme que direcionará os dados ao Wellington.

- Slogan oficial: "Tecnologia que trabalha para as pessoas."
- Site oficial: https://alllogiconline.com.br`;

/**
 * Deriva o hash (scrypt) de uma chave de API n8n usando o salt armazenado.
 */
function deriveKeyHash(providedKey: string, salt: string): string {
  const derived = crypto.scryptSync(providedKey, salt, 64);
  return derived.toString('hex');
}

/**
 * Compara uma chave fornecida com o hash armazenado (formato "salt:derivado").
 * Nunca expõe o segredo; compara em tempo constante.
 */
function verifyKey(providedKey: string, storedHash: string): boolean {
  try {
    const [salt, key] = storedHash.split(':');
    if (!salt || !key) {
      return false;
    }
    const derivedKey = crypto.scryptSync(providedKey, salt, 64);
    const keyBuf = Buffer.from(key, 'hex');
    if (keyBuf.length !== derivedKey.length) {
      return false;
    }
    return crypto.timingSafeEqual(keyBuf, derivedKey);
  } catch {
    return false;
  }
}

/**
 * Resolve a credencial de máquina-a-máquina (n8n) vinculada a uma organizacao.
 *
 * A credencial eh armazenada por organizacao (tabela n8n_api_credentials), com
 * hash seguro, estado ativo/revogado e rastreamento de uso. Nao e mais aceita
 * uma chave global que permita acessar qualquer organizacao mediante alteracao
 * do orgId. Retorna a organizacao vinculada à credencial ou null quando
 * invalida/revogada/inexistente.
 */
async function resolveN8nCredential(
  req: NextRequest
): Promise<{ organizationId: string; name: string } | null> {
  const apiKey = req.headers.get('x-api-key');
  if (!apiKey) {
    return null;
  }
  try {
    const res = await query(
      `SELECT id, organization_id, name, key_hash, active, revoked_at
       FROM public.n8n_api_credentials
       WHERE active = true AND revoked_at IS NULL;`
    );
    for (const row of res.rows) {
      if (verifyKey(apiKey, row.key_hash)) {
        try {
          await query(
            `UPDATE public.n8n_api_credentials
             SET last_used_at = timezone('utc'::text, now())
             WHERE id = $1;`,
            [row.id]
          );
        } catch {
          // Falha ao registrar uso nao bloqueia a autenticacao.
        }
        return { organizationId: row.organization_id, name: row.name };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const rawOrgId = searchParams.get('orgId') || searchParams.get('org_id');

    let orgId: string;
    const apiKey = req.headers.get('x-api-key');

    if (apiKey) {
      // --- Caminho M2M (n8n / integrações): credencial vinculada a organização ---
      // A organização acessível via n8n é apenas aquela vinculada à credencial.
      // Não existe mais uma chave global que autorize qualquer orgId.
      const credential = await resolveN8nCredential(req);
      if (!credential) {
        return NextResponse.json(
          { error: 'Credencial n8n inválida ou revogada.' },
          { status: 401 }
        );
      }
      if (!rawOrgId) {
        return NextResponse.json(
          { error: 'O parâmetro orgId é obrigatório.' },
          { status: 400 }
        );
      }
      // Um orgId diferente da organização vinculada é rejeitado (bloqueia acesso cruzado).
      if (rawOrgId !== credential.organizationId) {
        return NextResponse.json(
          { error: 'A credencial n8n não tem acesso a esta organização.' },
          { status: 403 }
        );
      }
      orgId = credential.organizationId;
    } else {
      // --- Caminho de usuário autenticado: sessão obrigatória + organização da sessão ---
      // Quando informado rawOrgId, é validado contra os vínculos do usuário (ou super_admin).
      const session = await assertSession(req);
      const org = await assertOrganization(session.userId, rawOrgId);
      orgId = org.organizationId;
    }

    // Buscar configuração existente no PostgreSQL para esta organização
    const res = await query(
      `SELECT 
         organization_id as "organizationId",
         system_prompt,
         tone_of_voice,
         followup_delay_minutes,
         business_hours,
         human_handoff_keywords,
         voice_reply_enabled,
         updated_at
       FROM ai_configurations
       WHERE organization_id = $1::uuid
       LIMIT 1;`,
      [orgId]
    );

    let config = res.rows[0];

    if (!config) {
      const insertRes = await query(
        `INSERT INTO ai_configurations (
           organization_id,
           system_prompt,
           tone_of_voice,
           followup_delay_minutes,
           updated_at
         ) VALUES ($1::uuid, $2, 'amigavel', 120, NOW())
         ON CONFLICT (organization_id) DO UPDATE SET updated_at = NOW()
         RETURNING 
           organization_id as "organizationId",
           system_prompt,
           tone_of_voice,
           followup_delay_minutes,
           business_hours,
           human_handoff_keywords,
           voice_reply_enabled,
           updated_at;`,
        [orgId, OFFICIAL_N8N_SYSTEM_PROMPT]
      );
      config = insertRes.rows[0] || {
        organizationId: orgId,
        system_prompt: OFFICIAL_N8N_SYSTEM_PROMPT,
        tone_of_voice: 'amigavel',
        followup_delay_minutes: 120,
        updated_at: new Date().toISOString(),
      };
    }

    let effectivePrompt = config.system_prompt;
    if (apiKey) {
      const docsRes = await query(
        `SELECT title, content_text
         FROM public.knowledge_docs
         WHERE organization_id = $1::uuid AND status = 'indexed' AND content_text IS NOT NULL AND content_text <> ''
         ORDER BY created_at DESC
         LIMIT 10;`,
        [orgId]
      );
      if (docsRes.rows.length > 0) {
        const ragBlock = docsRes.rows
          .map((d: any) => `#### Documento: ${d.title}\n${String(d.content_text).slice(0, 3000)}`)
          .join('\n\n');
        effectivePrompt = `${config.system_prompt}\n\n### Base de Conhecimento (RAG) da Empresa:\n${ragBlock}`;
      }
    }

    return NextResponse.json({
      success: true,
      system_prompt: effectivePrompt,
      tone_of_voice: config.tone_of_voice,
      followup_delay_minutes: config.followup_delay_minutes,
      config,
    });
  } catch (error: any) {
    if (error?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[AgentConfig API] Erro ao buscar configuração do agente:', error);
    return NextResponse.json(
      { error: error?.message || 'Erro interno ao buscar configuração do agente.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { systemPrompt, toneOfVoice = 'amigavel', followupDelay = 120 } = body;

    // --- Caminho de usuário autenticado: sessão obrigatória + validação da organização ---
    const { org } = await assertSessionAndOrganization(req, extractOrgIdFromBody(body));
    const orgId = org.organizationId;

    if (!systemPrompt || typeof systemPrompt !== 'string' || systemPrompt.trim() === '') {
      return NextResponse.json(
        { error: 'O prompt do sistema (system_prompt) não pode ser vazio.' },
        { status: 400 }
      );
    }

    const parsedDelay = parseInt(String(followupDelay), 10);
    const numDelay = Number.isFinite(parsedDelay) ? Math.min(Math.max(parsedDelay, 1), 10080) : 120;
    const cleanTone = String(toneOfVoice || 'amigavel').trim().slice(0, 50) || 'amigavel';

    // Gravação persistente no banco PostgreSQL, restrita à organização do usuário logado.
    const res = await query(
      `INSERT INTO ai_configurations (
         organization_id,
         system_prompt,
         tone_of_voice,
         followup_delay_minutes,
         updated_at
       ) VALUES ($1::uuid, $2, $3, $4, NOW())
       ON CONFLICT (organization_id)
       DO UPDATE SET
         system_prompt = EXCLUDED.system_prompt,
         tone_of_voice = EXCLUDED.tone_of_voice,
         followup_delay_minutes = EXCLUDED.followup_delay_minutes,
         updated_at = NOW()
       RETURNING 
         organization_id as "organizationId",
         system_prompt,
         tone_of_voice,
         followup_delay_minutes,
         updated_at;`,
      [orgId, systemPrompt.trim(), cleanTone, numDelay]
    );

    const saved = res.rows[0];

    return NextResponse.json({
      success: true,
      message: 'Configurações do agente salvas com sucesso no banco de dados!',
      system_prompt: saved.system_prompt,
      tone_of_voice: saved.tone_of_voice,
      followup_delay_minutes: saved.followup_delay_minutes,
      config: saved,
    });
  } catch (error: any) {
    if (error?.name === 'AuthError') {
      return authErrorResponse(error);
    }
    console.error('[AgentConfig API] Erro ao salvar configuração do agente:', error);
    return NextResponse.json(
      { error: error?.message || 'Erro interno ao salvar configurações do agente.' },
      { status: 500 }
    );
  }
}

/**
 * Exige sessão de usuário autenticado e resolve a organização ativa a partir
 * da sessão (validando explicitOrgId contra memberships ou super_admin).
 */
async function assertSessionAndOrganization(
  req: NextRequest,
  explicitOrgId?: string | null
): Promise<{ session: { userId: string; email?: string }; org: { organizationId: string; organizationSlug: string; userRole: string } }> {
  const session = await assertSession(req);
  const org = await assertOrganization(session.userId, explicitOrgId);
  return { session, org };
}
