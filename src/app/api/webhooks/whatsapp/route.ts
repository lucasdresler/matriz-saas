import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';
import { recordProcessingError } from '@/lib/whatsapp-webhook-recovery';
import {
  normalizeEvolutionWebhookBody,
  processWhatsAppInboundAutomation,
} from '@/lib/whatsapp-inbound-processor';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Deriva o hash (scrypt) de uma chave de webhook usando o salt armazenado.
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

function formatPhoneDisplay(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) {
    const ddd = digits.slice(2, 4);
    const num = digits.slice(4);
    if (num.length === 9) {
      return `(${ddd}) ${num.slice(0, 5)}-${num.slice(5)}`;
    }
    return `(${ddd}) ${num.slice(0, 4)}-${num.slice(4)}`;
  }
  if (digits.length === 11) {
    const ddd = digits.slice(0, 2);
    const num = digits.slice(2);
    return `(${ddd}) ${num.slice(0, 5)}-${num.slice(5)}`;
  }
  if (digits.length === 10) {
    const ddd = digits.slice(0, 2);
    const num = digits.slice(2);
    return `(${ddd}) ${num.slice(0, 4)}-${num.slice(4)}`;
  }
  return rawPhone;
}

/**
 * Resposta JSON que propaga o identificador de correlacao da requisicao.
 */
function jsonCorrelated(
  body: unknown,
  status: number,
  correlationId: string
): NextResponse {
  return NextResponse.json(body, { status, headers: { 'x-correlation-id': correlationId } });
}

/**
 * Reduz um erro a uma categoria generica para logs e rastreabilidade.
 * Nunca expõe a mensagem original (poderia conter SQL ou detalhes internos).
 */
function categorizeWebhookError(error: Error | unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as any).code);
    if (code.startsWith('28') || code.startsWith('42P')) return 'auth';
    if (code.startsWith('57')) return 'database_unavailable';
    return 'database';
  }
  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (
      message.includes('econnrefused') ||
      message.includes('eai_again') ||
      message.includes('timeout') ||
      message.includes('network')
    ) {
      return 'external_unavailable';
    }
    return 'external';
  }
  return 'unknown';
}

/**
 * Resultado da resolucao de instancia pela credencial de webhook.
 */
interface ResolvedInstance {
  instanceId: string;
  instanceName: string;
  organizationId: string;
}

/**
 * Resolve a instancia da Evolution API e a organização vinculada a partir
 * da credencial de webhook informada.
 *
 * - Percorre todas as instancias ativas e nao revogadas, verificando a chave
 *   informada contra o hash scrypt armazenado.
 * - Retorna null quando a credencial e invalida, revogada ou inexistente.
 * - Nao expõe qual instancia falhou na autenticacao (resposta generica 401).
 * - Falha fechada: erro de consulta ao banco resulta em null (chamador rejeita).
 */
async function resolveInstanceFromWebhookKey(
  webhookKey: string
): Promise<ResolvedInstance | null> {
  try {
    const res = await query(
      `SELECT id, instance_name, organization_id, webhook_key_hash, active, revoked_at
       FROM public.evolution_api_instances
       WHERE active = true AND revoked_at IS NULL;`
    );
    for (const row of res.rows) {
      if (verifyKey(webhookKey, row.webhook_key_hash)) {
        try {
          await query(
            `UPDATE public.evolution_api_instances
             SET last_used_at = timezone('utc'::text, now())
             WHERE id = $1;`,
            [row.id]
          );
        } catch {
          // Falha ao registrar uso nao bloqueia a autenticacao.
        }
        return {
          instanceId: row.id,
          instanceName: row.instance_name,
          organizationId: row.organization_id,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Corpo da requisição inválido.' }, { status: 400 });
  }

  const normalized = normalizeEvolutionWebhookBody(body);
  const {
    phone,
    name,
    message,
    sender,
    isGroup,
    mediaType,
    mediaUrl,
    eventId,
  } = normalized;

  const correlationId =
    req.headers.get('x-correlation-id') || crypto.randomBytes(8).toString('hex');

  const webhookKey =
    req.headers.get('x-api-key') ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();

  if (!webhookKey) {
    console.warn('[WhatsApp Webhook] Requisição sem credencial de webhook.');
    return jsonCorrelated(
      { error: 'Acesso não autorizado' },
      401,
      correlationId
    );
  }

  // Resolve a instancia e a organização vinculadas à credencial.
  // A organizacao e derivada unicamente da instancia autenticada, nunca do corpo.
  const resolved = await resolveInstanceFromWebhookKey(webhookKey);
  if (!resolved) {
    console.warn('[WhatsApp Webhook] Credencial de webhook invalida ou revogada.');
    return jsonCorrelated({ error: 'Acesso não autorizado' }, 401, correlationId);
  }

  const { instanceName, organizationId } = resolved;

  if (normalized.kind === 'connection_update') {
    const nextDbStatus =
      normalized.connectionState === 'open'
        ? 'connected'
        : normalized.connectionState === 'connecting'
          ? 'qr_ready'
          : 'disconnected';
    await query(
      `UPDATE public.organizations SET whatsapp_status = $1, updated_at = NOW() WHERE id = $2::uuid;`,
      [nextDbStatus, organizationId]
    ).catch(() => {});
    return jsonCorrelated({ success: true, connectionState: nextDbStatus }, 200, correlationId);
  }

  // --- Regra 1: Grupos NUNCA devem aparecer no Hub ---
  if (isGroup === true || (phone && (phone.includes('@g.us') || phone.includes('-')))) {
    return jsonCorrelated(
      {
        success: false,
        ignored: true,
        reason: 'group_ignored',
        message: 'Grupos do WhatsApp são ignorados conforme diretriz do Hub.',
      },
      200,
      correlationId
    );
  }

  if (!phone) {
    return jsonCorrelated({ error: 'Telefone é obrigatório' }, 400, correlationId);
  }

  const rawDigits = phone.replace(/\D/g, '');
  if (rawDigits.length < 8) {
    return jsonCorrelated({ error: 'Telefone inválido' }, 400, correlationId);
  }

  // --- Idempotencia: evento duplicado nao produz efeitos duplicados ---
  // Usa o eventId informado quando disponível; caso contrário deriva um id
  // deterministico a partir de instância + telefone + conteúdo + remetente,
  // de modo que reenvios idênticos sejam reconhecidos como duplicados.
  let effectiveEventId: string;
  effectiveEventId =
    eventId || `whatsapp:${instanceName}:${rawDigits}:${message || ''}:${sender}`;
  const eventType = message && message.trim() ? 'message' : 'unknown';

  try {
    const result = await withTransaction(async (client) => {
      // Registra o evento como 'received' (idempotente por event_id).
      await client.query(
        `INSERT INTO public.whatsapp_webhook_events (
           event_id, instance_name, event_type, status, payload
         ) VALUES ($1, $2, $3, 'received', $4)
         ON CONFLICT (event_id) DO NOTHING;`,
        [effectiveEventId, instanceName, eventType, JSON.stringify(body ?? {})]
      );

      // Reivindica o evento para processamento (maquina de estados).
      const claimed = await client.query(
        `UPDATE public.whatsapp_webhook_events
         SET status = 'processing', processing_attempt = processing_attempt + 1,
             processed_at = NULL, claimed_at = timezone('utc'::text, now())
         WHERE event_id = $1 AND status IN ('received', 'failed')
         RETURNING id;`,
        [effectiveEventId]
      );

      if (claimed.rowCount === 0) {
        const current = await client.query(
          `SELECT status FROM public.whatsapp_webhook_events WHERE event_id = $1;`,
          [effectiveEventId]
        );
        return {
          duplicate: true,
          status: current.rows[0]?.status ?? 'unknown',
        };
      }

      // --- Processamento dentro da organização autenticada (isolamento) ---

      // Busca lead existente pelo telefone, RESTROITO à organização da instância.
      // Nunca usa LIMIT 1 para escolher organização; o organization_id vem da
      // instância autenticada, não do corpo da requisição.
      const suffix = rawDigits.slice(-8);
      const existingLeadRes = await client.query(
        `SELECT id, organization_id, status, tags, unread_count
         FROM public.leads
         WHERE organization_id = $1
           AND (
             regexp_replace(phone, '\\D', '', 'g') LIKE $2
             OR regexp_replace(phone, '\\D', '', 'g') LIKE $3
           )
         LIMIT 1;`,
        [organizationId, `%${suffix}`, `%${rawDigits}%`]
      );

      let leadId: string;
      let action = 'created';

      if (existingLeadRes.rows.length > 0) {
        const existing = existingLeadRes.rows[0];
        leadId = existing.id;
        action = 'updated';

        const newStatus = existing.status === 'novo' ? 'em_atendimento' : existing.status;
        const unreadIncrement = sender === 'lead' ? (existing.unread_count || 0) + 1 : (existing.unread_count || 0);

        await client.query(
          `UPDATE public.leads
           SET last_message = $1,
               last_message_at = NOW(),
               status = $2,
               unread_count = $3,
               updated_at = NOW()
           WHERE id = $4 AND organization_id = $5;`,
          [message || '', newStatus, unreadIncrement, leadId, organizationId]
        );
      } else {
        if (sender === 'human' || normalized.fromMe === true || normalized.onlyExistingLead === true) {
          await client.query(
            `UPDATE public.whatsapp_webhook_events
             SET status = 'ignored', processed_at = timezone('utc'::text, now())
             WHERE event_id = $1;`,
            [effectiveEventId]
          );
          return {
            ignored: true,
            reason: 'outbound_non_lead_ignored',
          };
        }

        const displayName = name?.trim() || `WhatsApp (${rawDigits.slice(-4)})`;
        const formattedPhone = formatPhoneDisplay(rawDigits);
        const defaultTags = ['WhatsApp', 'Inbound', 'Atendimento IA'];

        const insertRes = await client.query(
          `INSERT INTO public.leads (
             organization_id, name, phone, status, tags, service_interest,
             last_message, last_message_at, unread_count, created_at, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8, NOW(), NOW())
           RETURNING id;`,
          [
            organizationId,
            displayName,
            formattedPhone,
            'em_atendimento',
            defaultTags,
            'Atendimento WhatsApp',
            message || '',
            sender === 'lead' ? 1 : 0,
          ]
        );

        leadId = insertRes.rows[0].id;
      }

      // Registra a mensagem na tabela chat_messages, restrita à organização.
      if (message && message.trim()) {
        const messageSender = sender === 'ai' ? 'ai' : sender === 'human' ? 'human' : 'lead';

        const duplicateRes = await client.query(
          `SELECT id FROM public.chat_messages
           WHERE lead_id = $1
             AND organization_id = $4
             AND sender = $2
             AND content = $3
             AND created_at >= NOW() - INTERVAL '15 seconds'
           LIMIT 1;`,
          [leadId, messageSender, message.trim(), organizationId]
        );

        if (duplicateRes.rows.length === 0) {
          await client.query(
            `INSERT INTO public.chat_messages (
               organization_id, lead_id, sender, content, message_type,
               media_url, status, created_at
             ) VALUES ($1, $2, $3, $4, $5, $6, 'delivered', NOW());`,
            [organizationId, leadId, messageSender, message.trim(), mediaType, mediaUrl]
          );
        }
      }

      // Marca o evento como processado.
      await client.query(
        `UPDATE public.whatsapp_webhook_events
         SET status = 'processed', processed_at = timezone('utc'::text, now())
         WHERE event_id = $1;`,
        [effectiveEventId]
      );

      return { duplicate: false, status: 'processed', leadId, action };
    });

    if (result.duplicate) {
      console.log(
        `[WhatsApp Webhook] Evento duplicado ignorado: instance=${instanceName} event=${effectiveEventId} status=${result.status} correlation=${correlationId}`
      );
      return jsonCorrelated(
        { received: true, duplicate: true, status: result.status },
        200,
        correlationId
      );
    }

    if ((result as any).ignored) {
      return jsonCorrelated(
        { success: true, ignored: true, reason: (result as any).reason || 'ignored' },
        200,
        correlationId
      );
    }

    if (result.leadId && sender === 'lead') {
      try {
        await processWhatsAppInboundAutomation({
          organizationId,
          instanceName,
          leadId: result.leadId,
          phoneDigits: rawDigits,
          customerName: name?.trim() || `WhatsApp (${rawDigits.slice(-4)})`,
          sender,
          message,
          mediaType,
          mediaUrl,
          evolutionMessageId: normalized.evolutionMessageId,
          mediaBase64: normalized.mediaBase64,
          mediaMimeType: normalized.mediaMimeType,
          mediaFileName: normalized.mediaFileName,
          skipAiReply: normalized.skipAiReply,
        });
      } catch (autoErr) {
        console.warn('[WhatsApp Webhook] Falha na automação pós-recebimento:', autoErr);
      }
    }

    return jsonCorrelated(
      {
        success: true,
        leadId: result.leadId,
        action: result.action,
        phone: formatPhoneDisplay(rawDigits),
      },
      200,
      correlationId
    );
  } catch (error: any) {
    console.error(
      JSON.stringify({
        service: 'whatsapp-webhook',
        eventId: effectiveEventId,
        instanceName,
        organizationId,
        stage: 'processing',
        errorType: categorizeWebhookError(error),
        correlationId,
      })
    );
    // Registra o erro fora da transacao (ja revertida) para rastreabilidade
    // do processamento, sem interromper a resposta ao cliente.
    try {
      await recordProcessingError(effectiveEventId, error);
    } catch {
      // Falha ao registrar rastreabilidade nao altera o retorno ao cliente.
    }
    return jsonCorrelated({ error: 'Erro interno' }, 500, correlationId);
  }
}
