import { query } from '@/lib/db';
import { getOrganizationEntitlements } from '@/lib/plan-entitlements';
import {
  downloadEvolutionMediaBase64,
  sendTenantWhatsAppText,
} from '@/lib/evolution';
import {
  extractDocumentTextWithGemini,
  generateWhatsAppReplyWithGemini,
  isGeminiConfigured,
} from '@/lib/gemini';
import { saveGedFileToVolume } from '@/lib/ged-storage';
import { AgillexReputacaoService } from '@/lib/reputacao';

export interface InboundPostProcessInput {
  organizationId: string;
  instanceName: string;
  leadId: string;
  phoneDigits: string;
  customerName: string;
  sender: string;
  message: string;
  mediaType: string;
  mediaUrl: string | null;
  evolutionMessageId?: string | null;
  mediaBase64?: string | null;
  mediaMimeType?: string | null;
  mediaFileName?: string | null;
  skipAiReply?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Normaliza envelopes nativos da Evolution API v2 (`messages.upsert` / `MESSAGES_UPSERT` / `connection.update`)
 * preservando 100% de compatibilidade com chamadas planas legadas do Hub.
 */
type EvolutionWebhookPayload = {
  event?: string;
  instance?: string;
  state?: string;
  phone?: string;
  name?: string;
  message?: string;
  sender?: string;
  isGroup?: boolean;
  mediaType?: string;
  mediaUrl?: string;
  eventId?: string;
  fromMe?: boolean;
  onlyExistingLead?: boolean | string;
  skipAiReply?: boolean | string;
  data?: {
    state?: string;
    pushName?: string;
    base64?: string;
    key?: { remoteJid?: string; fromMe?: boolean; id?: string };
    message?: {
      conversation?: string;
      extendedTextMessage?: { text?: string };
      audioMessage?: { mimetype?: string };
      imageMessage?: { mimetype?: string; caption?: string };
      documentMessage?: { mimetype?: string; fileName?: string; caption?: string };
      videoMessage?: { caption?: string };
      base64?: string;
    };
  };
};

export function normalizeEvolutionWebhookBody(rawBody: unknown): {
  kind: 'message' | 'connection_update' | 'ignore';
  phone: string;
  name: string;
  message: string;
  sender: 'lead' | 'ai' | 'human';
  isGroup: boolean;
  mediaType: string;
  mediaUrl: string | null;
  eventId?: string;
  evolutionMessageId?: string | null;
  mediaBase64?: string | null;
  mediaMimeType?: string | null;
  mediaFileName?: string | null;
  fromMe?: boolean;
  onlyExistingLead?: boolean;
  skipAiReply?: boolean;
  connectionState?: string;
  instanceNameFromPayload?: string;
} {
  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as EvolutionWebhookPayload;
  const eventRaw = String(body?.event || '').toLowerCase();

  if (eventRaw === 'connection.update' || eventRaw === 'connection_update') {
    const state = String(body?.data?.state || body?.state || '').toLowerCase();
    return {
      kind: 'connection_update',
      phone: '',
      name: '',
      message: '',
      sender: 'lead',
      isGroup: false,
      mediaType: 'text',
      mediaUrl: null,
      connectionState: state,
      instanceNameFromPayload: typeof body?.instance === 'string' ? body.instance : undefined,
    };
  }

  // Formato nativo Evolution API v2: { event: "messages.upsert", instance: "...", data: { key, pushName, message } }
  if (body?.data?.key) {
    const data = body.data;
    const key = body.data.key;
    const remoteJid = String(key.remoteJid || '');
    const isGroup = remoteJid.includes('@g.us') || remoteJid.includes('-');
    const phone = remoteJid.split('@')[0] || '';
    const fromMe = Boolean(key.fromMe);
    const msg = data.message || {};

    let text = '';
    let mediaType = 'text';
    let mediaMimeType: string | null = null;
    let mediaFileName: string | null = null;

    if (typeof msg.conversation === 'string') {
      text = msg.conversation;
    } else if (typeof msg.extendedTextMessage?.text === 'string') {
      text = msg.extendedTextMessage.text;
    } else if (msg.audioMessage) {
      mediaType = 'audio';
      mediaMimeType = msg.audioMessage.mimetype || 'audio/ogg';
      text = '[Áudio recebido no WhatsApp]';
    } else if (msg.imageMessage) {
      mediaType = 'image';
      mediaMimeType = msg.imageMessage.mimetype || 'image/jpeg';
      text = msg.imageMessage.caption || '[Imagem recebida no WhatsApp]';
    } else if (msg.documentMessage) {
      mediaType = 'document';
      mediaMimeType = msg.documentMessage.mimetype || 'application/pdf';
      mediaFileName = msg.documentMessage.fileName || 'documento-whatsapp.pdf';
      text = msg.documentMessage.caption || `[Documento: ${mediaFileName}]`;
    } else if (msg.videoMessage) {
      mediaType = 'video';
      text = msg.videoMessage.caption || '[Vídeo recebido]';
    }

    const mediaBase64 =
      typeof msg.base64 === 'string'
        ? msg.base64
        : typeof data.base64 === 'string'
          ? data.base64
          : null;

    return {
      kind: 'message',
      phone,
      name: String(data.pushName || ''),
      message: text,
      sender: fromMe ? 'human' : 'lead',
      isGroup,
      mediaType,
      mediaUrl: null,
      eventId: key.id ? `evo:${key.id}` : undefined,
      evolutionMessageId: key.id ? String(key.id) : null,
      mediaBase64,
      mediaMimeType,
      mediaFileName,
      fromMe,
    };
  }

  // Formato legado/plano
  return {
    kind: 'message',
    phone: typeof body?.phone === 'string' ? body.phone.trim() : '',
    name: typeof body?.name === 'string' ? body.name.trim() : '',
    message: typeof body?.message === 'string' ? body.message : '',
    sender:
      body?.sender === 'ai' ? 'ai' : body?.sender === 'human' ? 'human' : 'lead',
    isGroup: Boolean(body?.isGroup),
    mediaType:
      typeof body?.mediaType === 'string' && body.mediaType.trim()
        ? body.mediaType.trim().slice(0, 50)
        : 'text',
    mediaUrl:
      typeof body?.mediaUrl === 'string' && /^https?:\/\//i.test(body.mediaUrl.trim())
        ? body.mediaUrl.trim()
        : null,
    eventId:
      typeof body?.eventId === 'string' && body.eventId.trim()
        ? body.eventId.trim().slice(0, 255)
        : undefined,
    fromMe: Boolean(body?.fromMe),
    onlyExistingLead: body?.onlyExistingLead === true || body?.onlyExistingLead === 'true',
    skipAiReply: body?.skipAiReply === true || body?.skipAiReply === 'true',
  };
}

/**
 * Orquestra efeitos pós-gravação no webhook WhatsApp sem bloquear a resposta HTTP:
 * 1) Resposta automática de pesquisa NPS (Agillex Reputação)
 * 2) Ingestão automática de anexos (PDF/imagem) no Agillex GED + OCR Gemini
 * 3) Atendimento autônomo IA 24/7 com Gemini + RAG (Agillex Atende)
 */
export async function processWhatsAppInboundAutomation(
  input: InboundPostProcessInput
): Promise<void> {
  if (input.sender !== 'lead') return;

  const orgRes = await query(
    `SELECT id, name, slug, ai_active FROM public.organizations WHERE id = $1::uuid LIMIT 1;`,
    [input.organizationId]
  ).catch(() => ({ rows: [] as Array<{ id: string; name: string; slug: string; ai_active: boolean }> }));

  const org = orgRes.rows[0];
  if (!org) return;

  const entitlements = await getOrganizationEntitlements(input.organizationId).catch(() => null);
  if (entitlements?.isTrialExpired) return;
  const modules = entitlements?.allowedModules || [];

  // 1. Verificar resposta de pesquisa NPS aberta no Agillex Reputação (nota 1 a 5)
  const trimmedMsg = input.message.trim();
  if (/^[1-5](\b|\s|\.|,|!|$)/.test(trimmedMsg) && (modules.includes('reputacao') || entitlements?.isMaster)) {
    const ratingMatch = trimmedMsg.match(/^([1-5])/);
    if (ratingMatch) {
      const openSurveyRes = await query(
        `SELECT rf.id, rf.customer_name, rf.service_name,
                rc.business_name, rc.google_review_url, rc.city, rc.min_rating_for_google
         FROM public.reputacao_feedbacks rf
         LEFT JOIN public.reputacao_configs rc ON rc.organization_id = rf.organization_id
         WHERE rf.organization_id = $1::uuid
           AND regexp_replace(rf.customer_phone, '\\D', '', 'g') LIKE $2
           AND rf.status IN ('enviado', 'aguardando_resposta')
           AND rf.created_at >= NOW() - INTERVAL '7 days'
         ORDER BY rf.created_at DESC
         LIMIT 1;`,
        [input.organizationId, `%${input.phoneDigits.slice(-8)}`]
      ).catch(() => ({ rows: [] as Array<Record<string, string | null>> }));

      if (openSurveyRes.rows[0]) {
        const srv = openSurveyRes.rows[0];
        const rating = Number(ratingMatch[1]);
        const repSvc = new AgillexReputacaoService({
          businessName: srv.business_name || org.name,
          googleReviewUrl: srv.google_review_url || '',
          city: srv.city || 'São Paulo e Região',
        });
        const outcome = repSvc.processRating({
          customerName: srv.customer_name || input.customerName,
          rating,
          customGoogleUrl: srv.google_review_url || undefined,
        });

        await query(
          `UPDATE public.reputacao_feedbacks
           SET rating = $1,
               status = $2,
               comment = COALESCE(NULLIF(comment, ''), $3),
               google_review_clicked = $4
           WHERE id = $5::uuid;`,
          [
            rating,
            outcome.isGooglePromoter ? 'publicado' : 'recebido',
            trimmedMsg,
            outcome.isGooglePromoter,
            srv.id,
          ]
        ).catch(() => {});

        await sendTenantWhatsAppText(input.organizationId, input.phoneDigits, outcome.replyMessage);
        return;
      }
    }
  }

  // 2. Arquivamento automático de documentos/imagens no Agillex GED + OCR Gemini
  if (
    (input.mediaType === 'document' || input.mediaType === 'image') &&
    (modules.includes('ged') || entitlements?.isMaster)
  ) {
    try {
      let base64Data = input.mediaBase64 || null;
      let mimeType = input.mediaMimeType || (input.mediaType === 'image' ? 'image/jpeg' : 'application/pdf');

      if (!base64Data && input.evolutionMessageId) {
        const downloaded = await downloadEvolutionMediaBase64({
          instanceName: input.instanceName,
          messageId: input.evolutionMessageId,
        });
        if (downloaded) {
          base64Data = downloaded.base64;
          if (downloaded.mimetype) mimeType = downloaded.mimetype;
        }
      }

      if (base64Data) {
        const buffer = Buffer.from(base64Data, 'base64');
        const usageRes = await query(
          `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS used FROM public.ged_documents WHERE organization_id = $1::uuid;`,
          [input.organizationId]
        );
        const used = Number(usageRes.rows[0]?.used ?? 0);
        const quotaLimit = entitlements?.quotas.gedStorageBytesLimit ?? 100 * 1024 * 1024 * 1024;

        if (buffer.length <= 25 * 1024 * 1024 && used + buffer.length <= quotaLimit) {
          const fileName = input.mediaFileName || `whatsapp-${Date.now()}.${mimeType.includes('pdf') ? 'pdf' : 'jpg'}`;
          const saved = await saveGedFileToVolume({
            organizationId: input.organizationId,
            fileName,
            buffer,
          });
          const ocr = await extractDocumentTextWithGemini({
            fileBuffer: buffer,
            mimeType,
            fileName,
          }).catch(() => ({ configured: false, extractedText: '', detectedExpiryDate: null }));

          const extractedText =
            ocr.extractedText ||
            `Recebido via WhatsApp de ${input.customerName} (${formatBytes(buffer.length)})`;

          await query(
            `INSERT INTO public.ged_documents (
               organization_id, title, file_name, category, file_size, mime_type,
               storage_path, size_bytes, sha256_hash, ocr_extracted_text, expires_at,
               status, whatsapp_synced, source_lead_id
             ) VALUES ($1::uuid, $2, $3, 'outro', $4, $5, $6, $7, $8, $9, $10::date, 'valido', true, $11::uuid);`,
            [
              input.organizationId,
              `WhatsApp - ${input.customerName}`,
              fileName.slice(0, 255),
              formatBytes(buffer.length),
              mimeType.slice(0, 100),
              saved.relativePath,
              saved.sizeBytes,
              saved.sha256,
              extractedText,
              ocr.detectedExpiryDate,
              input.leadId,
            ]
          );
        }
      }
    } catch (gedErr) {
      console.warn('[WhatsApp Inbound] Falha ao arquivar mídia no GED:', gedErr);
    }
  }

  // 3. Atendimento Inteligente com Gemini API + RAG (Agillex Atende)
  // Quando um orquestrador externo (ex.: n8n) já assumiu a resposta, evita envio duplicado.
  if (input.skipAiReply) return;
  if (!org.ai_active) return;
  if (!modules.includes('atendimento') && !entitlements?.isMaster) return;
  if (!isGeminiConfigured()) return;

  const leadStateRes = await query(
    `SELECT COALESCE(ai_paused, false) AS ai_paused FROM public.leads WHERE id = $1::uuid AND organization_id = $2::uuid LIMIT 1;`,
    [input.leadId, input.organizationId]
  ).catch(() => ({ rows: [] as Array<{ ai_paused?: boolean }> }));
  if (leadStateRes.rows[0]?.ai_paused) return;

  // Verificar cota mensal de conversas (leads distintos com interação no mês corrente)
  if (!entitlements?.isMaster) {
    const convCountRes = await query(
      `SELECT COUNT(DISTINCT lead_id)::int AS total
       FROM public.chat_messages
       WHERE organization_id = $1::uuid
         AND created_at >= date_trunc('month', NOW());`,
      [input.organizationId]
    ).catch(() => ({ rows: [{ total: 0 }] }));
    const usedConvs = Number(convCountRes.rows[0]?.total ?? 0);
    const convLimit = entitlements?.quotas.conversationsLimit ?? 500;
    if (usedConvs > convLimit) {
      console.warn(`[Agillex Atende] Cota mensal de ${convLimit} conversas atingida para org ${input.organizationId}.`);
      return;
    }
  }

  const [cfgRes, ragRes, histRes] = await Promise.all([
    query(
      `SELECT system_prompt FROM public.ai_configurations WHERE organization_id = $1::uuid LIMIT 1;`,
      [input.organizationId]
    ),
    query(
      `SELECT title, content_text FROM public.knowledge_docs WHERE organization_id = $1::uuid ORDER BY created_at DESC LIMIT 8;`,
      [input.organizationId]
    ),
    query(
      `SELECT sender, content FROM public.chat_messages
       WHERE lead_id = $1::uuid AND organization_id = $2::uuid
       ORDER BY created_at DESC LIMIT 10;`,
      [input.leadId, input.organizationId]
    ),
  ]);

  const systemPrompt =
    cfgRes.rows[0]?.system_prompt ||
    `Você é o assistente virtual oficial da empresa ${org.name}. Seja educado, ágil e objetivo.`;

  const ragContext = (ragRes.rows as Array<{ title?: string; content_text?: string }>)
    .filter((r) => r.content_text)
    .map((r) => `### ${r.title}\n${r.content_text}`)
    .join('\n\n');

  const history = (histRes.rows as Array<{ sender?: string; content?: string }>)
    .reverse()
    .map((m) => ({
      sender: (m.sender === 'ai' ? 'ai' : m.sender === 'human' ? 'human' : 'lead') as 'lead' | 'ai' | 'human',
      content: String(m.content || ''),
    }));

  let audioBase64: string | undefined;
  let audioMimeType: string | undefined;
  if (input.mediaType === 'audio') {
    if (input.mediaBase64) {
      audioBase64 = input.mediaBase64;
      audioMimeType = input.mediaMimeType || 'audio/ogg';
    } else if (input.evolutionMessageId) {
      const dl = await downloadEvolutionMediaBase64({
        instanceName: input.instanceName,
        messageId: input.evolutionMessageId,
      }).catch(() => null);
      if (dl?.base64) {
        audioBase64 = dl.base64;
        audioMimeType = dl.mimetype || 'audio/ogg';
      }
    }
  }

  const aiResult = await generateWhatsAppReplyWithGemini({
    organizationName: org.name,
    systemPrompt,
    ragContext,
    history,
    customerName: input.customerName,
    userText: input.message,
    audioBase64,
    audioMimeType,
  });

  if (!aiResult.reply) return;

  await query(
    `INSERT INTO public.chat_messages (organization_id, lead_id, sender, content, message_type, status, created_at)
     VALUES ($1::uuid, $2::uuid, 'ai', $3, 'text', 'delivered', NOW());`,
    [input.organizationId, input.leadId, aiResult.reply]
  );

  await query(
    `UPDATE public.leads
     SET last_message = $1,
         last_message_at = NOW(),
         ai_paused = CASE WHEN $2 THEN true ELSE ai_paused END,
         status = CASE WHEN $2 THEN 'aguardando_followup' ELSE status END,
         updated_at = NOW()
     WHERE id = $3::uuid AND organization_id = $4::uuid;`,
    [aiResult.reply, aiResult.handoffRequested, input.leadId, input.organizationId]
  );

  await sendTenantWhatsAppText(input.organizationId, input.phoneDigits, aiResult.reply);
}
