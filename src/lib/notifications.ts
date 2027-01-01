import { optionalEnv } from '@/lib/env';
import { sendTransactionalEmail } from '@/lib/mailer';

export interface HostingOrderNotificationInput {
  customerName: string;
  companyName?: string;
  cpfCnpj: string;
  email: string;
  phone: string;
  domain: string;
  planName: string;
  cycle: string;
  amount: number;
  billingMethod: string;
  provisioning?: {
    username: string;
    cpanelUrl: string;
    nameservers: string[];
    password?: string;
  };
}

export class NotificationService {
  private evolutionUrl: string | undefined;
  private evolutionApiKey: string;
  private evolutionInstance: string | undefined;
  private adminPhone: string | undefined;

  constructor() {
    // EVOLUTION_API_KEY é obrigatória. Não admite valor default nem permite
    // integração com chave inválida ou ausente (fail-closed).
    const rawKey = process.env.EVOLUTION_API_KEY?.trim();
    if (!rawKey || rawKey === 'MatrizSuperSecretApiKey2026') {
      throw new Error('Variável de ambiente EVOLUTION_API_KEY é obrigatória e não pode usar o valor default.');
    }
    this.evolutionApiKey = rawKey;

    // URL da Evolution API: opcional. Quando ausente, a integração fica
    // indisponível (sendWhatsAppText retorna false) — nunca fallback para URL fixa.
    const rawUrl = optionalEnv('EVOLUTION_API_URL') || optionalEnv('NEXT_PUBLIC_EVOLUTION_API_URL');
    this.evolutionUrl = rawUrl ? rawUrl.replace(/\/+$/, '') : undefined;

    // Nome da instância: opcional. Sem fallback fixo que direcione para instância incorreta.
    this.evolutionInstance = optionalEnv('EVOLUTION_INSTANCE_NAME');

    // Telefone operacional: opcional. Sem número fixo de fallback.
    this.adminPhone = optionalEnv('OPERATIONAL_WHATSAPP');
  }

  /**
   * Envia o alerta operacional de novo pedido para a equipe AllLogic e as boas-vindas ao cliente
   */
  async notifyNewHostingOrder(data: HostingOrderNotificationInput): Promise<void> {
    const cycleLabel = data.cycle === 'yearly' ? 'Anual (-20% OFF)' : 'Mensal';
    const amountFormatted = `R$ ${data.amount.toFixed(2).replace('.', ',')}`;

    const adminMessage = `🔔 *NOVO PEDIDO DE HOSPEDAGEM & DOMÍNIO CONFIRMADO*

📦 *Plano:* ${data.planName} (${cycleLabel})
💰 *Valor Pago:* ${amountFormatted} (${data.billingMethod})
🌐 *Domínio Solicitado:* ${data.domain}

👤 *Dossiê do Titular (para Registro Oficial):*
• *Empresa / Razão Social:* ${data.companyName || data.customerName}
• *Responsável:* ${data.customerName}
• *CPF / CNPJ:* ${data.cpfCnpj}
• *WhatsApp:* ${data.phone}
• *E-mail:* ${data.email}

⚙️ *Ambiente cPanel:*
• *Usuário cPanel:* ${data.provisioning?.username || 'Pendente'}
• *Painel:* ${data.provisioning?.cpanelUrl || 'https://177.104.163.165:2083'}
• *Nameservers DNS:* ns1.alllogiconline.com.br / ns2.alllogiconline.com.br

👉 *Ação Recomendada:*
Verificar a titularidade ou delegar o domínio *${data.domain}* no Registro.br sob o CPF/CNPJ *${data.cpfCnpj}*.`;

    console.log('[NotificationService] Notificação operacional gerada:', {
      domain: data.domain,
      plan: data.planName,
      billingMethod: data.billingMethod,
    });

    // Tentar disparo via Evolution API para a equipe AllLogic
    if (this.adminPhone) {
      try {
        await this.sendWhatsAppText(this.adminPhone, adminMessage);
      } catch (e: any) {
        console.warn('[NotificationService] Alerta WhatsApp para equipe não pôde ser entregue no momento:', e.message);
      }
    }

    // Mensagem de boas-vindas e credenciais para o cliente
    if (data.phone && data.provisioning) {
      const clientMessage = `Olá, *${data.customerName}*! Seja muito bem-vindo à *AllLogic Online*. 🚀

Seu pedido de hospedagem para o domínio *${data.domain}* foi confirmado e seu ambiente já está ativado!

🔑 *Seus Dados de Acesso:*
• *Painel cPanel:* ${data.provisioning.cpanelUrl}
• *Usuário:* ${data.provisioning.username}
• ${data.provisioning.password ? `*Senha Temporária:* ${data.provisioning.password}` : '*Senha:* Conta já provisionada anteriormente (utilize a senha já cadastrada ou solicite redefinição).'}

🌐 *Servidores DNS para Apontamento:*
• ns1.alllogiconline.com.br
• ns2.alllogiconline.com.br

Se contratou o plano anual, nossa equipe técnica já iniciou o processo de registro assistido do seu domínio no Registro.br sob o seu CPF/CNPJ.

Qualquer dúvida, estamos 100% à sua disposição!`;

      try {
        const cleanClientPhone = data.phone.replace(/\D/g, '');
        if (cleanClientPhone.length >= 10) {
          await this.sendWhatsAppText(cleanClientPhone, clientMessage);
        }
      } catch (err: any) {
        console.warn('[NotificationService] Mensagem de boas-vindas ao cliente não pôde ser entregue via WhatsApp:', err.message);
      }
    }

    if (data.email && data.provisioning) {
      await sendTransactionalEmail({
        to: data.email,
        subject: `Sua hospedagem ${data.domain} já está ativa — AllLogic Online`,
        text: `Olá, ${data.customerName}!\n\nSua hospedagem para ${data.domain} (${data.planName}) já está ativada.\n\nPainel cPanel: ${data.provisioning.cpanelUrl}\nUsuário: ${data.provisioning.username}\n${data.provisioning.password ? `Senha Temporária: ${data.provisioning.password}\n` : ''}Nameservers: ns1.alllogiconline.com.br / ns2.alllogiconline.com.br\n\nAllLogic Online`,
      }).catch(() => {});
    }
  }

  /**
   * Envia as boas-vindas e os dados de acesso ao cliente que iniciou o teste de 14 dias
   */
  async notifyTrialWelcome(data: {
    customerName: string;
    phone: string;
    email: string;
    planName: string;
    trialEndDate: string;
    tempPassword: string;
  }): Promise<boolean> {
    const cleanPhone = data.phone.replace(/\D/g, '');
    const dateFormatted = new Date(data.trialEndDate).toLocaleDateString('pt-BR');

    const message = `Olá, *${data.customerName}*! Seja muito bem-vindo ao período de 14 dias de teste do *${data.planName}* pela AllLogic Online! 🚀

Sua conta está liberada com todos os recursos até *${dateFormatted}*.

🔑 *Seus Dados de Acesso ao Painel:*
• *Acesso:* https://hub.agillex.com.br
• *E-mail:* ${data.email}
• *Senha Provisória:* ${data.tempPassword}

Por segurança, altere sua senha após o primeiro acesso.

💡 Durante esses 14 dias, você pode explorar e utilizar o sistema livremente sem nenhum compromisso e sem precisar cadastrar cartão de crédito.

Caso precise de qualquer orientação ou queira tirar dúvidas com nossa equipe técnica, basta responder a esta mensagem. Tenha uma excelente experiência!`;

    let whatsappOk = false;
    try {
      if (cleanPhone.length >= 10) {
        whatsappOk = await this.sendWhatsAppText(cleanPhone, message);
      }
    } catch (err: any) {
      console.warn('[NotificationService] Falha ao enviar WhatsApp de trial para o cliente:', err.message);
    }

    let emailOk = false;
    if (data.email) {
      const emailRes = await sendTransactionalEmail({
        to: data.email,
        subject: `Seu acesso de teste (14 dias) ao ${data.planName} — Agillex Hub`,
        text: `Olá, ${data.customerName}!\n\nSeu período gratuito de 14 dias do plano ${data.planName} está ativo até ${dateFormatted}.\n\nPainel: https://hub.agillex.com.br\nLogin: ${data.email}\nSenha Provisória: ${data.tempPassword}\n\nPor segurança, altere sua senha após o primeiro acesso.\n\nEquipe AllLogic Online / Família Agillex`,
      }).catch(() => ({ sent: false }));
      emailOk = Boolean(emailRes?.sent);
    }

    return whatsappOk || emailOk;
  }

  /**
   * Envia os dados iniciais de acesso após contratação direta (sem trial)
   */
  async notifyDirectPurchaseCredentials(data: {
    customerName: string;
    phone: string;
    email: string;
    planName: string;
    tempPassword: string;
  }): Promise<boolean> {
    const cleanPhone = data.phone.replace(/\D/g, '');
    const message = `Olá, *${data.customerName}*! Recebemos seu pedido do plano *${data.planName}* na AllLogic Online! 🚀

Assim que o pagamento for confirmado, seu acesso ao painel será liberado automaticamente.

🔑 *Seus Dados de Acesso ao Painel:*
• *Acesso:* https://hub.agillex.com.br
• *E-mail:* ${data.email}
• *Senha Provisória:* ${data.tempPassword}

Por segurança, altere sua senha no primeiro acesso.`;

    let whatsappOk = false;
    try {
      if (cleanPhone.length >= 10) {
        whatsappOk = await this.sendWhatsAppText(cleanPhone, message);
      }
    } catch (err: any) {
      console.warn('[NotificationService] Falha ao enviar credenciais de compra direta:', err.message);
    }

    let emailOk = false;
    if (data.email) {
      const emailRes = await sendTransactionalEmail({
        to: data.email,
        subject: `Seus dados de acesso ao ${data.planName} — Agillex Hub`,
        text: `Olá, ${data.customerName}!\n\nRecebemos seu pedido do plano ${data.planName}.\n\nPainel: https://hub.agillex.com.br\nE-mail: ${data.email}\nSenha Provisória: ${data.tempPassword}\n\nAssim que o pagamento for confirmado, os módulos serão liberados automaticamente.\n\nAllLogic Online`,
      }).catch(() => ({ sent: false }));
      emailOk = Boolean(emailRes?.sent);
    }

    return whatsappOk || emailOk;
  }

  /**
   * Notifica a equipe operacional e o cliente sobre pedido de VPS ou Domínio confirmado
   */
  async notifyNewInfraOrder(data: {
    kind: 'vps' | 'dominio';
    customerName: string;
    companyName?: string;
    cpfCnpj: string;
    email: string;
    phone: string;
    planName: string;
    cycle: string;
    amount: number;
    billingMethod: string;
    domain?: string;
  }): Promise<void> {
    const amountFormatted = `R$ ${data.amount.toFixed(2).replace('.', ',')}`;
    const kindLabel = data.kind === 'vps' ? 'SERVIDOR VPS / CLOUD' : 'REGISTRO DE DOMÍNIO';
    const adminMessage = `🔔 *NOVO PEDIDO DE ${kindLabel} CONFIRMADO*

📦 *Plano:* ${data.planName} (${data.cycle === 'yearly' ? 'Anual' : 'Mensal'})
💰 *Valor:* ${amountFormatted} (${data.billingMethod})${data.domain ? `\n🌐 *Domínio:* ${data.domain}` : ''}

👤 *Titular:*
• *Empresa:* ${data.companyName || data.customerName}
• *Responsável:* ${data.customerName}
• *CPF / CNPJ:* ${data.cpfCnpj || 'Consultar Asaas'}
• *WhatsApp:* ${data.phone || 'Não informado'}
• *E-mail:* ${data.email}

👉 *Ação Operacional:* Executar implantação assistida e enviar dados técnicos ao cliente.`;

    if (this.adminPhone) {
      try {
        await this.sendWhatsAppText(this.adminPhone, adminMessage);
      } catch (e: any) {
        console.warn('[NotificationService] Falha ao enviar alerta operacional de infra:', e?.message);
      }
    }

    const cleanClientPhone = data.phone.replace(/\D/g, '');
    if (cleanClientPhone.length >= 10) {
      const clientMessage = data.kind === 'dominio'
        ? `Olá, *${data.customerName}*! Seu pedido de registro do domínio *${data.domain || ''}* (${data.planName}) foi confirmado na *AllLogic Online*. 🚀\n\nNossa equipe técnica já iniciou o registro oficial sob seu CPF/CNPJ e configuração de DNS. Assim que propagado, enviaremos a confirmação por aqui!`
        : `Olá, *${data.customerName}*! Sua contratação do servidor *${data.planName}* foi confirmada na *AllLogic Online*. 🚀\n\nNossa equipe de engenharia já iniciou o provisionamento da infraestrutura e enviará as credenciais de acesso em instantes.`;
      try {
        await this.sendWhatsAppText(cleanClientPhone, clientMessage);
      } catch (e: any) {
        console.warn('[NotificationService] Falha ao notificar cliente sobre pedido de infra:', e?.message);
      }
    }
  }

  /**
   * Notifica o cliente via WhatsApp sobre novo módulo ativado durante o período de teste
   */
  async notifyTrialModuleAdded(data: {
    customerName: string;
    phone: string;
    email: string;
    planName: string;
    trialEndDate: string;
    companyName: string;
  }): Promise<boolean> {
    const cleanPhone = data.phone.replace(/\D/g, '');
    const dateFormatted = new Date(data.trialEndDate).toLocaleDateString('pt-BR');

    const message = `Olá, *${data.customerName}*! 🚀\n\nO módulo *${data.planName}* foi ativado com sucesso para a empresa *${data.companyName}* no seu período de testes!\n\nSeu teste gratuito continua ativo até *${dateFormatted}* com todos os recursos liberados.\n\n👉 Acesse seu painel com seu login habitual: https://hub.agillex.com.br\n\nAproveite para explorar as novidades!`;

    try {
      if (cleanPhone.length >= 10) {
        return await this.sendWhatsAppText(cleanPhone, message);
      }
    } catch (err: any) {
      console.warn('[NotificationService] Falha ao enviar WhatsApp de módulo adicionado:', err.message);
    }

    return false;
  }

  /**
   * Notifica a equipe AllLogic sobre novo lead de teste gratuito iniciado
   */
  async notifyNewTrialLead(data: {
    customerName: string;
    companyName?: string;
    phone: string;
    email: string;
    planName: string;
    trialEndDate: string;
  }): Promise<void> {
    const dateFormatted = new Date(data.trialEndDate).toLocaleDateString('pt-BR');

    const adminMessage = `🔔 *NOVO LEAD DE TESTE GRATUITO (14 DIAS)!*

📦 *Produto / Plano:* ${data.planName}
🏢 *Empresa:* ${data.companyName || data.customerName}
👤 *Responsável:* ${data.customerName}
📱 *WhatsApp:* ${data.phone}
✉️ *E-mail:* ${data.email}
⏰ *Válido até:* ${dateFormatted}

👉 Dados registrados no CRM. A senha provisória foi enviada ao cliente pelo WhatsApp.`;

    if (this.adminPhone) {
      try {
        await this.sendWhatsAppText(this.adminPhone, adminMessage);
      } catch (e: any) {
        console.warn('[NotificationService] Falha ao enviar alerta de trial para a equipe:', e.message);
      }
    }
  }

  /**
   * Envia mensagem de texto via Evolution API
   */
  public async sendWhatsAppText(
    phone: string,
    text: string,
    instanceNameOverride?: string
  ): Promise<boolean> {
    if (!phone) {
      console.warn('[NotificationService] Telefone não informado; mensagem não enviada.');
      return false;
    }

    if (!this.evolutionUrl) {
      console.error('[NotificationService] Evolution API não configurada (EVOLUTION_API_URL/NEXT_PUBLIC_EVOLUTION_API_URL ausente). Integração indisponível.');
      return false;
    }

    if (this.evolutionApiKey.startsWith('sua-chave-')) {
      console.error('[NotificationService] EVOLUTION_API_KEY está com valor placeholder; envio WhatsApp bloqueado.');
      return false;
    }

    try {
      let cleanPhone = phone.replace(/\D/g, '');
      if (cleanPhone.startsWith('0')) {
        cleanPhone = cleanPhone.replace(/^0+/, '');
      }
      const number = (cleanPhone.length === 10 || cleanPhone.length === 11)
        ? `55${cleanPhone}`
        : cleanPhone.startsWith('55')
        ? cleanPhone
        : `55${cleanPhone}`;

      let instanceName = instanceNameOverride?.trim() || this.evolutionInstance;

      // 1. Se a instância padrão não estiver definida, localiza a primeira instância conectada
      if (!instanceName) {
        try {
          const instancesRes = await fetch(`${this.evolutionUrl}/instance/fetchInstances`, {
            headers: { apikey: this.evolutionApiKey },
            signal: AbortSignal.timeout(10000),
          });

          if (instancesRes.ok) {
            const instances = await instancesRes.json();
            if (Array.isArray(instances) && instances.length > 0) {
              instanceName = instances[0].name || instances[0].instanceName;
            }
          }
        } catch (e: any) {
          console.warn('[NotificationService] Falha ao consultar instâncias Evolution:', e?.message);
        }
      }

      if (!instanceName) {
        console.error('[NotificationService] Nenhuma instância da Evolution API disponível.');
        return false;
      }

      // 2. Disparar mensagem
      const sendRes = await fetch(`${this.evolutionUrl}/message/sendText/${instanceName}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: this.evolutionApiKey,
        },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          number,
          text,
          options: {
            delay: 1200,
            presence: 'composing',
            linkPreview: false,
          },
        }),
      });

      if (!sendRes.ok) {
        const errText = await sendRes.text().catch(() => '');
        console.error(`[NotificationService] Falha ao enviar WhatsApp para ${number} (${sendRes.status}):`, errText);
        return false;
      }

      console.log(`[NotificationService] WhatsApp entregue com sucesso para ${number} via instância ${instanceName}`);
      return true;
    } catch (err: any) {
      console.error('[NotificationService] Exceção ao enviar WhatsApp:', err?.message || err);
      return false;
    }
  }
}

export const notificationService = new NotificationService();
