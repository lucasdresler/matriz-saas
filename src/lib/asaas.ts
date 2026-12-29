/**
 * Módulo de Integração com Asaas (v3 API)
 * Suporte a Sandbox e Produção
 */

export interface AsaasCustomerInput {
  name: string;
  email: string;
  cpfCnpj: string;
  phone?: string;
  mobilePhone?: string;
  companyName?: string;
  postalCode?: string;
  address?: string;
  addressNumber?: string;
  complement?: string;
  province?: string;
  municipalInscription?: string;
}

export interface AsaasCreditCard {
  holderName: string;
  number: string;
  expiryMonth: string;
  expiryYear: string;
  ccv: string;
}

export interface AsaasCreditCardHolderInfo {
  name: string;
  email: string;
  cpfCnpj: string;
  postalCode?: string;
  addressNumber?: string;
  phone: string;
}

export interface AsaasSubscriptionInput {
  customer: string; // ID do cliente no Asaas
  billingType: 'CREDIT_CARD' | 'PIX' | 'BOLETO';
  value: number;
  nextDueDate: string; // YYYY-MM-DD
  cycle: 'MONTHLY' | 'YEARLY';
  description: string;
  externalReference?: string;
  creditCard?: AsaasCreditCard;
  creditCardHolderInfo?: AsaasCreditCardHolderInfo;
}

export interface AsaasSplitRule {
  walletId: string;
  fixedValue?: number;
  percentualValue?: number;
}

export interface AsaasPaymentInput {
  customer: string;
  billingType: 'PIX' | 'BOLETO' | 'UNDEFINED';
  value: number;
  dueDate: string;
  description: string;
  externalReference?: string;
  split?: AsaasSplitRule[];
}

export interface AsaasSubaccountInput {
  name: string;
  email: string;
  cpfCnpj: string;
  mobilePhone: string;
  incomeValue?: number;
  address?: string;
  addressNumber?: string;
  province?: string;
  postalCode?: string;
  companyType?: 'MEI' | 'LIMITED' | 'INDIVIDUAL' | 'ASSOCIATION';
  birthDate?: string;
}

export interface AsaasSubaccountResponse {
  id: string;
  walletId: string;
  apiKey: string;
  accountNumber?: { agency?: string; account?: string; accountDigit?: string };
}

interface AsaasCustomerRecord {
  id: string;
  name?: string;
  email?: string;
}

interface AsaasListResponse<T> {
  data?: T[];
}

export interface AsaasSubscriptionResponse {
  id: string;
  status?: string;
}

export interface AsaasPaymentResponse {
  id: string;
  status?: string;
  value?: number;
  description?: string;
  externalReference?: string;
  clientPaymentDate?: string;
  bankSlipUrl?: string;
  invoiceUrl?: string;
  [key: string]: unknown;
}

import { requireEnv } from '@/lib/env';

export class AsaasService {
  private apiKey: string;
  private baseUrl: string;
  private isConfigured: boolean;

  constructor(customCredentials?: { apiKey: string; environment?: 'sandbox' | 'production' }) {
    if (customCredentials?.apiKey) {
      this.apiKey = customCredentials.apiKey;
      const env = customCredentials.environment || process.env.ASAAS_ENVIRONMENT || 'sandbox';
      this.baseUrl =
        env === 'production'
          ? 'https://api.asaas.com/v3'
          : 'https://sandbox.asaas.com/api/v3';
      this.isConfigured = true;
    } else {
      this.apiKey = '';
      this.baseUrl = 'https://sandbox.asaas.com/api/v3';
      this.isConfigured = false;
    }
  }

  private ensureConfigured(): void {
    if (this.isConfigured) {
      return;
    }
    this.apiKey = requireEnv('ASAAS_API_KEY');
    const env = process.env.ASAAS_ENVIRONMENT || 'sandbox';
    this.baseUrl =
      env === 'production'
        ? 'https://api.asaas.com/v3'
        : 'https://sandbox.asaas.com/api/v3';
    this.isConfigured = true;
  }

  hasCredentials(): boolean {
    return Boolean(process.env.ASAAS_API_KEY);
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    this.ensureConfigured();
    const response = await fetch(`${this.baseUrl}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        access_token: this.apiKey,
        ...(options.headers || {}),
      },
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const message = errorData?.errors?.[0]?.description || response.statusText;
      throw new Error(`Erro na API do Asaas: ${message} (Status ${response.status})`);
    }

    return response.json();
  }

  /**
   * Cria ou localiza um cliente existente pelo CPF/CNPJ ou e-mail
   */
  async createOrUpdateCustomer(input: AsaasCustomerInput): Promise<{ id: string }> {
    this.ensureConfigured();
    const cleanCpfCnpj = input.cpfCnpj.replace(/\D/g, '');

    if (this.isConfigured) {
      // 1. Tentar buscar por CPF/CNPJ
      const searchRes = await this.request<AsaasListResponse<AsaasCustomerRecord>>(`/customers?cpfCnpj=${cleanCpfCnpj}`);
      if (searchRes.data?.length) {
        return { id: searchRes.data[0].id };
      }

      // 2. Se não encontrar, tentar por e-mail
      const emailRes = await this.request<AsaasListResponse<AsaasCustomerRecord>>(`/customers?email=${encodeURIComponent(input.email)}`);
      if (emailRes.data?.length) {
        return { id: emailRes.data[0].id };
      }
    }

    // 3. Criar novo cliente
    const createRes = await this.request<AsaasCustomerRecord>('/customers', {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        email: input.email,
        cpfCnpj: cleanCpfCnpj,
        mobilePhone: input.phone || input.mobilePhone,
        company: input.companyName,
        postalCode: input.postalCode ? input.postalCode.replace(/\D/g, '') : undefined,
        address: input.address || undefined,
        addressNumber: input.addressNumber || undefined,
        complement: input.complement || undefined,
        province: input.province || undefined,
        municipalInscription: input.municipalInscription || undefined,
        notificationDisabled: false,
      }),
    });

    return { id: createRes.id };
  }

  /**
   * Cria uma assinatura recorrente (Cartão de Crédito ou PIX Recorrente)
   */
  async createSubscription(input: AsaasSubscriptionInput): Promise<AsaasSubscriptionResponse> {
    const payload: Record<string, unknown> = {
      customer: input.customer,
      billingType: input.billingType,
      value: input.value,
      nextDueDate: input.nextDueDate,
      cycle: input.cycle,
      description: input.description,
      externalReference: input.externalReference,
    };

    if (input.billingType === 'CREDIT_CARD' && input.creditCard) {
      payload.creditCard = {
        holderName: input.creditCard.holderName,
        number: input.creditCard.number.replace(/\D/g, ''),
        expiryMonth: input.creditCard.expiryMonth,
        expiryYear: input.creditCard.expiryYear,
        ccv: input.creditCard.ccv,
      };
      if (input.creditCardHolderInfo) {
        payload.creditCardHolderInfo = {
          name: input.creditCardHolderInfo.name,
          email: input.creditCardHolderInfo.email,
          cpfCnpj: input.creditCardHolderInfo.cpfCnpj.replace(/\D/g, ''),
          phone: input.creditCardHolderInfo.phone.replace(/\D/g, ''),
        };
      }
    }

    return this.request('/subscriptions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  /**
   * Cria uma cobrança avulsa (usado para PIX dinâmico ou Boleto inicial)
   */
  async createPayment(input: AsaasPaymentInput): Promise<AsaasPaymentResponse> {
    const bodyPayload: Record<string, unknown> = {
      customer: input.customer,
      billingType: input.billingType,
      value: input.value,
      dueDate: input.dueDate,
      description: input.description,
      externalReference: input.externalReference,
    };
    if (Array.isArray(input.split) && input.split.length > 0) {
      bodyPayload.split = input.split;
    }
    return this.request<AsaasPaymentResponse>('/payments', {
      method: 'POST',
      body: JSON.stringify(bodyPayload),
    });
  }

  /**
   * Obtém QR Code e código Copia e Cola do PIX para uma cobrança
   */
  async getPixQrCode(paymentId: string): Promise<{ encodedImage: string; payload: string; expirationDate: string }> {
    return this.request(`/payments/${paymentId}/pixQrCode`);
  }

  /**
   * Lista os pagamentos gerados por uma assinatura
   */
  async getSubscriptionPayments(subscriptionId: string): Promise<AsaasPaymentResponse[]> {
    const res = await this.request<AsaasListResponse<AsaasPaymentResponse>>(
      `/subscriptions/${encodeURIComponent(subscriptionId)}/payments`
    );
    return Array.isArray(res.data) ? res.data : [];
  }

  /**
   * Consulta o status de um pagamento
   */
  async getPayment(paymentId: string): Promise<AsaasPaymentResponse> {
    return this.request<AsaasPaymentResponse>(`/payments/${paymentId}`);
  }

  /**
   * Cria uma subconta White-Label no Asaas para que uma organização emita cobranças Pix/Boleto próprias
   */
  async createSubaccount(input: AsaasSubaccountInput): Promise<AsaasSubaccountResponse> {
    const cleanCpfCnpj = input.cpfCnpj.replace(/\D/g, '');
    const cleanPhone = input.mobilePhone.replace(/\D/g, '');
    const payload: Record<string, unknown> = {
      name: input.name,
      email: input.email,
      cpfCnpj: cleanCpfCnpj,
      mobilePhone: cleanPhone,
      incomeValue: input.incomeValue ?? 5000,
    };
    if (input.address) payload.address = input.address;
    if (input.addressNumber) payload.addressNumber = input.addressNumber;
    if (input.province) payload.province = input.province;
    if (input.postalCode) payload.postalCode = input.postalCode.replace(/\D/g, '');
    if (cleanCpfCnpj.length === 14 && input.companyType) {
      payload.companyType = input.companyType;
    } else if (cleanCpfCnpj.length === 11 && input.birthDate) {
      payload.birthDate = input.birthDate;
    }
    return this.request<AsaasSubaccountResponse>('/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  /**
   * Registra um webhook na subconta (ou conta) Asaas para atualização em tempo real das faturas
   */
  async registerWebhook(params: {
    name: string;
    url: string;
    email: string;
    authToken: string;
  }): Promise<{ id?: string }> {
    return this.request<{ id?: string }>('/webhooks', {
      method: 'POST',
      body: JSON.stringify({
        name: params.name,
        url: params.url,
        email: params.email,
        enabled: true,
        interrupted: false,
        apiVersion: 3,
        authToken: params.authToken,
        sendType: 'SEQUENTIALLY',
        events: [
          'PAYMENT_CREATED',
          'PAYMENT_CONFIRMED',
          'PAYMENT_RECEIVED',
          'PAYMENT_OVERDUE',
          'PAYMENT_REFUNDED',
        ],
      }),
    });
  }
}

export const asaasService = new AsaasService();
