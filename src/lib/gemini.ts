import { optionalEnv } from '@/lib/env';

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_TIMEOUT_MS = 25_000;

export interface GeminiWhatsAppInput {
  organizationName: string;
  systemPrompt: string;
  ragContext?: string;
  history: Array<{ sender: 'lead' | 'ai' | 'human'; content: string }>;
  customerName?: string;
  userText?: string;
  audioBase64?: string;
  audioMimeType?: string;
}

export interface GeminiWhatsAppOutput {
  configured: boolean;
  reply: string | null;
  handoffRequested: boolean;
  transcribedText?: string;
}

export interface GeminiOcrResult {
  configured: boolean;
  extractedText: string;
  detectedExpiryDate: string | null;
}

function getApiKey(): string | undefined {
  const key = optionalEnv('GEMINI_API_KEY')?.trim();
  if (!key || key.startsWith('replace-with-') || key.startsWith('sua-chave-')) {
    return undefined;
  }
  return key;
}

function getModel(): string {
  return optionalEnv('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getApiKey());
}

async function callGenerateContent(
  parts: Array<Record<string, unknown>>,
  systemInstruction?: string
): Promise<string | null> {
  const apiKey = getApiKey();
  if (!apiKey) return null;

  const model = getModel();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const payload: Record<string, unknown> = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 1024,
    },
  };

  if (systemInstruction) {
    payload.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const json = await res.json();
  const textParts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(textParts)) return null;
  const full = textParts
    .map((p: { text?: string }) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
  return full || null;
}

/**
 * Gera resposta humanizada para o Agillex Atende via Gemini API,
 * suportando texto, áudios do WhatsApp (multimodal) e contexto RAG da empresa.
 */
export async function generateWhatsAppReplyWithGemini(
  input: GeminiWhatsAppInput
): Promise<GeminiWhatsAppOutput> {
  if (!isGeminiConfigured()) {
    return { configured: false, reply: null, handoffRequested: false };
  }

  const historyLines = input.history
    .slice(-10)
    .map((m) => `${m.sender === 'lead' ? 'Cliente' : m.sender === 'ai' ? 'Assistente IA' : 'Atendente Humano'}: ${m.content}`)
    .join('\n');

  const systemInstruction = `${input.systemPrompt}

Diretrizes operacionais obrigatórias:
- Empresa atendida: ${input.organizationName}
- Responda em português do Brasil de forma cordial, objetiva e adequada para WhatsApp (sem markdown complexo).
- Baseie-se estritamente nas diretrizes e na base de conhecimento abaixo. Nunca invente preços, prazos ou promessas não informadas.
- Se o cliente pedir para falar com um atendente humano ou envolver assunto crítico que você não pode resolver, inclua exatamente a tag [TRANSBORDO] ao final da resposta.
${input.ragContext ? `\nBase de Conhecimento da Empresa:\n${input.ragContext.slice(0, 12000)}` : ''}`;

  const parts: Array<Record<string, unknown>> = [];
  const promptIntro = `Cliente: ${input.customerName || 'Lead'}\n${historyLines ? `Histórico recente:\n${historyLines}\n\n` : ''}`;

  if (input.audioBase64) {
    parts.push({
      text: `${promptIntro}O cliente enviou uma mensagem de áudio no WhatsApp. Ouça/transcreva mentalmente o áudio e responda diretamente ao que foi solicitado.${input.userText ? ` Legenda/texto adicional: ${input.userText}` : ''}`,
    });
    parts.push({
      inlineData: {
        mimeType: input.audioMimeType || 'audio/ogg',
        data: input.audioBase64,
      },
    });
  } else {
    parts.push({
      text: `${promptIntro}Mensagem atual do cliente: ${input.userText || ''}`,
    });
  }

  const rawReply = await callGenerateContent(parts, systemInstruction);
  if (!rawReply) {
    return { configured: true, reply: null, handoffRequested: false };
  }

  const handoffRequested = rawReply.includes('[TRANSBORDO]');
  const cleanReply = rawReply.replace(/\[TRANSBORDO\]/g, '').trim();

  return {
    configured: true,
    reply: cleanReply || null,
    handoffRequested,
  };
}

/**
 * Executa OCR real e extração de validade em documentos (PDF/Imagem) via Gemini Vision.
 */
export async function extractDocumentTextWithGemini(params: {
  fileBuffer: Buffer;
  mimeType: string;
  fileName: string;
}): Promise<GeminiOcrResult> {
  if (!isGeminiConfigured()) {
    return { configured: false, extractedText: '', detectedExpiryDate: null };
  }

  const supportedInline =
    params.mimeType === 'application/pdf' ||
    params.mimeType.startsWith('image/');

  if (!supportedInline || params.fileBuffer.length > 15 * 1024 * 1024) {
    return { configured: true, extractedText: '', detectedExpiryDate: null };
  }

  const prompt = `Extraia todo o texto legível deste documento (${params.fileName}) para indexação em GED e busca corporativa.
Se houver data explícita de validade, vencimento ou expiração do documento, informe ao final em uma linha separada no formato exato:
VALIDADE_ISO: YYYY-MM-DD
Se não houver data de validade/vencimento explícita, escreva:
VALIDADE_ISO: NENHUMA`;

  const output = await callGenerateContent([
    { text: prompt },
    {
      inlineData: {
        mimeType: params.mimeType,
        data: params.fileBuffer.toString('base64'),
      },
    },
  ]);

  if (!output) {
    return { configured: true, extractedText: '', detectedExpiryDate: null };
  }

  let detectedExpiryDate: string | null = null;
  const match = output.match(/VALIDADE_ISO:\s*(\d{4}-\d{2}-\d{2})/i);
  if (match) {
    detectedExpiryDate = match[1];
  }

  const cleanedText = output.replace(/\n?VALIDADE_ISO:.*$/im, '').trim();
  return {
    configured: true,
    extractedText: cleanedText.slice(0, 50000),
    detectedExpiryDate,
  };
}

/**
 * Gera resposta humanizada e otimizada para SEO Local para avaliações no Google Meu Negócio.
 */
export async function generateReviewReplyWithGemini(params: {
  businessName: string;
  city: string;
  authorName: string;
  rating: number;
  comment?: string;
  serviceName?: string;
}): Promise<string | null> {
  if (!isGeminiConfigured()) return null;

  const prompt = `Escreva uma resposta curta, natural e profissional (máximo 4 linhas) em nome da empresa "${params.businessName}" (cidade: ${params.city}) para a avaliação de "${params.authorName}" (${params.rating}/5 estrelas)${params.serviceName ? ` sobre "${params.serviceName}"` : ''}.
${params.comment ? `Comentário do cliente: "${params.comment}"` : 'O cliente não deixou comentário escrito.'}
- Se nota >= 4: agradeça com calor humano, mencione naturalmente o serviço e cidade para SEO local.
- Se nota <= 3: demonstre empatia, peça desculpas sem tom defensivo e convide para resolver pelo WhatsApp oficial da gerência.`;

  return callGenerateContent([{ text: prompt }]);
}
