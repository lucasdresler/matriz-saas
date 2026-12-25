'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import {
  ShieldCheck,
  CreditCard,
  QrCode,
  FileText,
  CheckCircle,
  Copy,
  ArrowRight,
  Sparkles,
  Lock,
  Building2,
  Calendar,
  MessageSquare,
  Zap,
  Server,
} from 'lucide-react';
import { getPlanPrice, SAAS_PLANS, PlanConfig, ModuleType, BillingCycle, BillingMethod } from '@/types/pricing';
import './checkout.css';
import AgillexNavbar from './components/AgillexNavbar';
import AgillexFooter from './components/AgillexFooter';
import BackToTop from './components/BackToTop';

interface CheckoutSuccessData {
  status: 'active' | 'trial' | 'pending' | 'failed';
  message: string;
  plan: string;
  intentId?: string;
  invoiceUrl?: string;
  bankSlipUrl?: string;
  trialEndDate?: string;
  domain?: string;
  provisioning?: {
    domain: string;
    cpanelUrl: string;
    username: string;
    password: string;
  } | null;
}

const MODULE_HEADER_CONTENT: Record<
  ModuleType,
  { title: string; trialTitle: string; subtitle: string }
> = {
  combo: {
    title: 'Contratação Segura do Combo Agillex Hub Pro',
    trialTitle: 'Ativação Segura do Combo Agillex Hub Pro',
    subtitle:
      'Atendimento IA 24/7 no WhatsApp, Agendamento Online, CRM Kanban e Agillex Pay unificados em uma única plataforma.',
  },
  destrava: {
    title: 'Contratação Segura do Combo Agillex Destrava',
    trialTitle: 'Ativação Segura do Combo Agillex Destrava',
    subtitle:
      'Atendimento IA 24/7 no WhatsApp, Agenda Online, CRM Kanban e Reputação 5 Estrelas no Google integrados para captação e conversão local.',
  },
  atendimento: {
    title: 'Contratação Segura do Agillex Atende (IA)',
    trialTitle: 'Ativação Segura do Agillex Atende (IA)',
    subtitle:
      'Atendente inteligente com IA humanizada no WhatsApp oficial 24/7, áudios e transbordo humano em 1 clique.',
  },
  agenda: {
    title: 'Contratação Segura do Agillex Agenda',
    trialTitle: 'Ativação Segura do Agillex Agenda',
    subtitle:
      'Sistema de agendamento online 24/7 sincronizado com Google Calendar, página pública exclusiva e lembretes no WhatsApp.',
  },
  hospedagem: {
    title: 'Contratação Segura de Hospedagem',
    trialTitle: 'Contratação Segura de Hospedagem',
    subtitle:
      'Ativação automatizada de cPanel, certificado SSL incluso e suporte técnico de alta disponibilidade.',
  },
  vps: {
    title: 'Contratação Segura de Servidor VPS & Cloud',
    trialTitle: 'Contratação Segura de Servidor VPS & Cloud',
    subtitle:
      'Infraestrutura Linux/Docker gerenciada em nuvem com backups automáticos, firewall e monitoramento 24/7.',
  },
  dominio: {
    title: 'Contratação Segura de Domínio Oficial',
    trialTitle: 'Contratação Segura de Domínio Oficial',
    subtitle:
      'Registro e apontamento da identidade oficial da sua empresa com gestão DNS inclusa.',
  },
  cobranca: {
    title: 'Contratação Segura do Agillex Cobrança',
    trialTitle: 'Ativação Segura do Agillex Cobrança',
    subtitle:
      'Régua inteligente de cobrança ativa no WhatsApp com Pix integrado e taxa fixa imbatível de R$ 1,99.',
  },
  reputacao: {
    title: 'Contratação Segura do Agillex Reputação',
    trialTitle: 'Ativação Segura do Agillex Reputação',
    subtitle:
      'Acelerador de avaliações 5 estrelas no Google Maps pós-atendimento com filtro protetor de satisfação e IA.',
  },
  ged: {
    title: 'Contratação Segura do Agillex GED',
    trialTitle: 'Ativação Segura do Agillex GED',
    subtitle:
      'Gestão eletrônica de documentos em nuvem com OCR inteligente, leitura por IA e alertas ativos no WhatsApp.',
  },
};

const UPGRADE_MODULES: ModuleType[] = ['combo', 'destrava', 'agenda', 'atendimento', 'cobranca', 'reputacao', 'ged'];

function CheckoutContent() {
  const searchParams = useSearchParams();
  const isUpgrade = searchParams.get('upgrade') === 'true';

  // Parâmetros iniciais da URL
  const requestedModule = searchParams.get('modulo') as ModuleType | null;
  const initialModule = isUpgrade && requestedModule && !UPGRADE_MODULES.includes(requestedModule)
    ? 'combo'
    : requestedModule || 'combo';
  const initialDomain = searchParams.get('dominio') || '';
  const initialPlanParam = searchParams.get('plano') || '';
  const initialPlanId =
    initialPlanParam ||
    (initialModule === 'destrava'
      ? 'destrava'
      : initialModule === 'atendimento'
      ? 'pro'
      : initialModule === 'agenda'
      ? 'agenda_intermediario'
      : initialModule === 'hospedagem'
      ? 'hospedagem_profissional'
      : initialModule === 'vps'
      ? 'vps-pro'
      : 'combo');
  const initialCycle = (searchParams.get('ciclo') as BillingCycle) || 'monthly';
  const initialTrial = !isUpgrade && searchParams.get('trial') === 'true' && initialModule !== 'hospedagem' && initialModule !== 'vps';
  const initialEmail = searchParams.get('email') || '';
  const initialName = searchParams.get('nome') || searchParams.get('name') || '';
  const initialCompanyName = searchParams.get('empresa') || searchParams.get('companyName') || '';
  const initialPhone = searchParams.get('tel') || searchParams.get('phone') || '';
  const referralCode = (searchParams.get('ref') || '').trim().toUpperCase();
  const referralClickedAt = (searchParams.get('ref_at') || '').trim();
  const referralClickProof = (searchParams.get('ref_proof') || '').trim().toLowerCase();

  useEffect(() => {
    if (!/^AL-(?:[A-F0-9]{8}|[0-9]{5})$/.test(referralCode)) return;
    const hostname = window.location.hostname;
    const domain = hostname.endsWith('.agillex.com.br')
      ? '.agillex.com.br'
      : hostname.endsWith('.alllogiconline.com.br')
        ? '.alllogiconline.com.br'
        : '';
    if (!domain) return;
    const cookieBase = '; Max-Age=5184000; Path=/; Domain=' + domain + '; Secure; SameSite=Lax';
    document.cookie = 'alllogic_partner_ref_client=' + encodeURIComponent(referralCode) + cookieBase;
    const validClickAt = /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(referralClickedAt)
      && Number.isFinite(Date.parse(referralClickedAt));
    const validProof = /^[a-f0-9]{64}$/.test(referralClickProof);
    if (validClickAt && validProof) {
      document.cookie = 'alllogic_partner_ref_client_clicked_at=' + encodeURIComponent(referralClickedAt) + cookieBase;
      document.cookie = 'alllogic_partner_ref_client_click_proof=' + referralClickProof + cookieBase;
    } else {
      document.cookie = 'alllogic_partner_ref_client_clicked_at=; Max-Age=0; Path=/; Domain=' + domain + '; Secure; SameSite=Lax';
      document.cookie = 'alllogic_partner_ref_client_click_proof=; Max-Age=0; Path=/; Domain=' + domain + '; Secure; SameSite=Lax';
    }
  }, [referralCode, referralClickedAt, referralClickProof]);

  const [selectedModule, setSelectedModule] = useState<ModuleType>(initialModule);
  const [selectedPlanId, setSelectedPlanId] = useState<string>(initialPlanId);
  const [domain, setDomain] = useState<string>(initialDomain);
  const [cycle, setCycle] = useState<BillingCycle>(initialCycle);
  const [isTrial, setIsTrial] = useState<boolean>(initialTrial);
  const [billingMethod, setBillingMethod] = useState<BillingMethod>('CREDIT_CARD');
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [trialModalOpen, setTrialModalOpen] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setShowScrollTop(window.scrollY > 400);
    };
    const handleDocumentClick = () => {
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    document.addEventListener('click', handleDocumentClick);
    return () => {
      window.removeEventListener('scroll', handleScroll);
      document.removeEventListener('click', handleDocumentClick);
    };
  }, []);

  // Formulário
  const [personType, setPersonType] = useState<'pf' | 'pj'>('pj');
  const [formData, setFormData] = useState({
    name: initialName,
    email: initialEmail,
    phone: initialPhone,
    cpfCnpj: '',
    companyName: initialCompanyName,
    tradeName: '',
    municipalRegistration: '',
    postalCode: '',
    address: '',
    addressNumber: '',
    complement: '',
    neighborhood: '',
    city: '',
    state: '',
  });

  // Cartão de crédito
  const [cardData, setCardData] = useState({
    number: '',
    holderName: '',
    expiry: '',
    ccv: '',
  });

  // Estados de processamento
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [loginRequired, setLoginRequired] = useState(false);
  const [successData, setSuccessData] = useState<CheckoutSuccessData | null>(null);
  const [pixData, setPixData] = useState<{ qrCode: string; copyPaste: string; paymentId: string; statusToken?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [upgradeIntentId, setUpgradeIntentId] = useState<string | null>(null);

  useEffect(() => {
    if (!isUpgrade) return;

    let active = true;
    fetch('/api/checkout/upgrade/context')
      .then(async (response) => {
        const data = await response.json();
        if (response.status === 401) {
          setLoginRequired(true);
        }
        if (!response.ok) throw new Error(data.error || 'Não foi possível carregar os dados da conta.');
        return data;
      })
      .then((data) => {
        if (!active) return;
        setFormData((current) => ({ ...current, ...data.account }));
      })
      .catch((error: unknown) => {
        if (active) {
          setErrorMsg(error instanceof Error ? error.message : 'Não foi possível carregar os dados da conta.');
        }
      });

    return () => {
      active = false;
    };
  }, [isUpgrade]);

  // Filtrar planos do módulo ativo (sem duplicatas)
  const availablePlans = Array.from(
    new Map(
      Object.values(SAAS_PLANS)
        .filter((p) => p.module === selectedModule)
        .map((p) => [p.name, p])
    ).values()
  );

  const currentPlan: PlanConfig =
    availablePlans.find((plan) => plan.id === selectedPlanId) ||
    availablePlans[0] ||
    SAAS_PLANS['combo'];
  const isYearly = cycle === 'yearly';
  const totalPrice = getPlanPrice(currentPlan, cycle);

  // Polling para checagem do PIX com suporte a provisionamento de hospedagem
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    if (pixData?.paymentId) {
      interval = setInterval(async () => {
        try {
          const tokenParam = pixData.statusToken ? `&statusToken=${encodeURIComponent(pixData.statusToken)}` : '';
          const pollUrl = `/api/checkout/status?paymentId=${encodeURIComponent(pixData.paymentId)}&domain=${encodeURIComponent(domain)}&planId=${encodeURIComponent(currentPlan.id)}&email=${encodeURIComponent(formData.email)}&name=${encodeURIComponent(formData.name)}${tokenParam}`;
          const res = await fetch(pollUrl);
          const data = await res.json();
          if (data.isPaid) {
            setSuccessData({
              status: 'active',
              plan: currentPlan.name,
              domain: domain || undefined,
              provisioning: data.provisioning,
              message: data.provisioning
                ? 'Pagamento PIX confirmado com sucesso! Sua hospedagem foi ativada.'
                : 'Pagamento PIX confirmado com sucesso! Sua conta foi ativada.',
            });
            setPixData(null);
            if (interval) clearInterval(interval);
          }
        } catch (e) {
          console.error('Erro ao verificar status PIX:', e);
        }
      }, 3000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [pixData, currentPlan.name, currentPlan.id, domain, formData.email, formData.name]);

  useEffect(() => {
    if (!upgradeIntentId) return;

    let active = true;
    const checkStatus = async () => {
      try {
        const response = await fetch(`/api/checkout/upgrade/status?intentId=${encodeURIComponent(upgradeIntentId)}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Não foi possível verificar o pagamento.');
        if (!active || !successData) return;

        if (data.status === 'active') {
          setSuccessData({
            ...successData,
            status: 'active',
            message: 'Pagamento confirmado. Seu workspace está liberado para acesso.',
          });
          setUpgradeIntentId(null);
        } else if (data.status === 'failed') {
          setSuccessData({
            ...successData,
            status: 'failed',
            message: 'Não foi possível confirmar a assinatura. Tente novamente ou fale com o suporte.',
          });
          setUpgradeIntentId(null);
        }
      } catch (error) {
        console.error('[Checkout Upgrade] Falha ao verificar status:', error);
      }
    };

    void checkStatus();
    const interval = setInterval(checkStatus, 4000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [upgradeIntentId, successData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');
    setLoginRequired(false);

    try {
      // Decompor validade do cartão
      let expiryMonth = '';
      let expiryYear = '';
      if (billingMethod === 'CREDIT_CARD' && !isTrial) {
        const parts = cardData.expiry.split('/');
        if (parts.length === 2) {
          expiryMonth = parts[0].trim();
          expiryYear = parts[1].trim().length === 2 ? `20${parts[1].trim()}` : parts[1].trim();
        }
      }

      if (selectedModule === 'hospedagem' && !domain.trim()) {
        setErrorMsg('Por favor, informe o domínio do site para configurar a sua hospedagem.');
        setLoading(false);
        return;
      }

      const payload = {
        ...formData,
        personType,
        planId: currentPlan.id,
        cycle,
        billingMethod,
        upgrade: isUpgrade,
        isTrial: selectedModule === 'hospedagem' || selectedModule === 'vps' ? false : isTrial,
        domain: domain.trim(),
        creditCard:
          billingMethod === 'CREDIT_CARD' && !isTrial
            ? {
                holderName: cardData.holderName,
                number: cardData.number,
                expiryMonth,
                expiryYear,
                ccv: cardData.ccv,
              }
            : undefined,
      };

      const res = await fetch(isUpgrade ? '/api/checkout/upgrade' : '/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Ocorreu um erro ao processar o checkout.');
      }

      if (data.billingMethod === 'PIX' && data.copyPaste) {
        setPixData({
          qrCode: data.qrCodeBase64,
          copyPaste: data.copyPaste,
          paymentId: data.paymentId,
          statusToken: data.statusToken,
        });
        if (data.upgrade && data.intentId) {
          setUpgradeIntentId(data.intentId);
        }
      } else if (data.upgrade && data.intentId) {
        setSuccessData({
          status: 'pending',
          intentId: data.intentId,
          plan: data.plan,
          message: data.message,
          invoiceUrl: data.invoiceUrl,
          bankSlipUrl: data.bankSlipUrl,
        });
        setUpgradeIntentId(data.intentId);
      } else {
        setSuccessData(data);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha na conexão com o servidor.');
    } finally {
      setLoading(false);
    }
  };

  const copyPixToClipboard = () => {
    if (pixData?.copyPaste) {
      navigator.clipboard.writeText(pixData.copyPaste);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <div className="checkout-page">
      {/* 2. HEADER AGILLEX (mesma identidade do site agillex.com.br) */}
      <AgillexNavbar onOpenTrial={() => setTrialModalOpen(true)} />

      {/* 3. CONTEÚDO PRINCIPAL (Dark Cyberpunk Agillex) */}
      <main className="checkout-body">
        <div className="checkout-container">

          {/* Caso de Sucesso */}
          {successData && (
            <div className="checkout-card card-interactive" style={{ maxWidth: '640px', margin: '40px auto', textAlign: 'center' }}>
              <div
                style={{
                  width: '64px',
                  height: '64px',
                  borderRadius: '50%',
                  background: 'rgba(30, 142, 62, 0.12)',
                  color: 'var(--color-success)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 20px',
                }}
              >
                <CheckCircle size={36} />
              </div>

              <h1 style={{ fontSize: '24px', fontWeight: 800, color: 'var(--color-primary)', marginBottom: '8px' }}>
                {successData.status === 'pending'
                  ? 'Aguardando confirmação do pagamento'
                  : successData.status === 'failed'
                  ? 'Não foi possível concluir a contratação'
                  : isTrial
                  ? 'Período de Teste Ativado com Sucesso!'
                  : 'Assinatura Confirmada!'}
              </h1>
              <p style={{ color: 'var(--color-text-muted)', fontSize: '15px', maxWidth: '480px', margin: '0 auto 24px', lineHeight: 1.6 }}>
                {successData.message}
              </p>

              {/* Box de Credenciais cPanel da Hospedagem */}
              {successData.provisioning && (
                <div
                  style={{
                    background: 'rgba(201, 162, 39, 0.08)',
                    border: '1px solid rgba(201, 162, 39, 0.35)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '20px',
                    maxWidth: '480px',
                    margin: '0 auto 24px',
                    textAlign: 'left',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px', color: 'var(--color-primary)' }}>
                    <Server size={20} color="var(--color-secondary)" />
                    <strong style={{ fontSize: '16px' }}>Dados de Acesso da Sua Hospedagem</strong>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px', color: 'var(--color-text)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--color-border)', paddingBottom: '6px' }}>
                      <span style={{ color: 'var(--color-text-muted)' }}>Domínio:</span>
                      <strong style={{ color: 'var(--color-primary)' }}>{successData.provisioning.domain}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--color-border)', paddingBottom: '6px' }}>
                      <span style={{ color: 'var(--color-text-muted)' }}>Painel cPanel:</span>
                      <a
                        href={successData.provisioning.cpanelUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: 'var(--color-secondary)', fontWeight: 600, textDecoration: 'underline' }}
                      >
                        {successData.provisioning.cpanelUrl}
                      </a>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--color-border)', paddingBottom: '6px' }}>
                      <span style={{ color: 'var(--color-text-muted)' }}>Usuário:</span>
                      <code style={{ background: '#f3f4f6', padding: '2px 8px', borderRadius: '4px', fontWeight: 700, color: '#111827' }}>
                        {successData.provisioning.username}
                      </code>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--color-border)', paddingBottom: '6px' }}>
                      <span style={{ color: 'var(--color-text-muted)' }}>Senha Temporária:</span>
                      <code style={{ background: '#f3f4f6', padding: '2px 8px', borderRadius: '4px', fontWeight: 700, color: '#111827' }}>
                        {successData.provisioning.password}
                      </code>
                    </div>
                    <div style={{ marginTop: '4px', paddingTop: '6px' }}>
                      <span style={{ color: 'var(--color-text-muted)', fontSize: '12px', display: 'block', marginBottom: '4px' }}>
                        Servidores DNS (Nameservers) para apontamento:
                      </span>
                      <div style={{ background: '#ffffff', padding: '8px 12px', borderRadius: '4px', border: '1px solid var(--color-border)', fontFamily: 'monospace', fontSize: '12px', color: 'var(--color-primary)' }}>
                        ns1.alllogiconline.com.br<br />
                        ns2.alllogiconline.com.br
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Confirmação de envio de credenciais via WhatsApp (não expõe senha no HTTP) */}
              {isTrial && (
                <div
                  style={{
                    background: 'rgba(0, 245, 212, 0.08)',
                    border: '1px solid rgba(0, 245, 212, 0.35)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '16px 20px',
                    maxWidth: '420px',
                    margin: '0 auto 20px',
                    textAlign: 'left',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', color: '#00F5D4', fontWeight: 700, fontSize: '15px' }}>
                    <Lock size={18} />
                    <span>Credenciais enviadas pelo WhatsApp</span>
                  </div>
                  <div style={{ fontSize: '13px', lineHeight: 1.5, color: '#fff' }}>
                    Sua senha provisória foi enviada para o WhatsApp cadastrado ({formData.phone}).
                    <br />
                    Por segurança, a senha não é exibida nesta página. Altere-a após o primeiro acesso.
                  </div>
                </div>
              )}

              <div
                style={{
                  background: 'var(--color-surface)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '16px',
                  maxWidth: '420px',
                  margin: '0 auto 24px',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '14px' }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>Plano:</span>
                  <span style={{ fontWeight: 600, color: 'var(--color-primary)' }}>{successData.plan}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '14px' }}>
                  <span style={{ color: 'var(--color-text-muted)' }}>Status da Conta:</span>
                  <span style={{ color: successData.status === 'active' || isTrial ? 'var(--color-success)' : 'var(--color-text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                    {successData.status === 'pending'
                      ? 'Pagamento em processamento'
                      : successData.status === 'failed'
                      ? 'Não contratado'
                      : isTrial
                      ? 'Teste Grátis (14 Dias)'
                      : 'Ativo e Liberado'}
                  </span>
                </div>
                {successData.trialEndDate && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px' }}>
                    <span style={{ color: 'var(--color-text-muted)' }}>Válido até:</span>
                    <span style={{ color: 'var(--color-primary)', fontWeight: 600 }}>
                      {new Date(successData.trialEndDate).toLocaleDateString('pt-BR')}
                    </span>
                  </div>
                )}
              </div>

              {successData.status === 'pending' && (successData.bankSlipUrl || successData.invoiceUrl) && (
                <div style={{ marginBottom: '20px' }}>
                  <a
                    href={successData.bankSlipUrl || successData.invoiceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="checkout-submit-btn"
                    style={{ textDecoration: 'none', display: 'inline-flex', width: 'auto', padding: '12px 24px', gap: '8px' }}
                  >
                    <FileText size={16} />
                    <span>{successData.bankSlipUrl ? 'Abrir Boleto Bancário' : 'Abrir Checkout Seguro Asaas (Débito)'}</span>
                  </a>
                </div>
              )}

              {successData.provisioning ? (
                <a
                  href={successData.provisioning.cpanelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="checkout-submit-btn btn-interactive"
                  style={{ maxWidth: '320px', margin: '0 auto', textDecoration: 'none' }}
                >
                  <span>Acessar Painel cPanel</span>
                  <ArrowRight size={18} />
                </a>
              ) : successData.status === 'pending' ? (
                <p style={{ color: 'var(--color-text-muted)', fontSize: '14px' }}>
                  Assim que o Asaas confirmar o pagamento, esta tela atualizará e liberará seu workspace.
                </p>
              ) : (
                <a
                  href={successData.status === 'failed'
                    ? '/plans?upgrade=true'
                    : isTrial
                    ? `/login?switch=true&email=${encodeURIComponent(formData.email)}`
                    : '/'}
                  className="checkout-submit-btn btn-interactive"
                  style={{ maxWidth: '300px', margin: '0 auto', textDecoration: 'none' }}
                >
                  <span>{successData.status === 'failed'
                    ? 'Escolher outro plano'
                    : isTrial
                    ? 'Fazer login no Agillex Hub'
                    : 'Acessar Painel do Agillex Hub'}</span>
                  <ArrowRight size={18} />
                </a>
              )}
            </div>
          )}

          {/* Modal PIX em exibição */}
          {!successData && pixData && (
            <div className="checkout-card card-interactive" style={{ maxWidth: '640px', margin: '40px auto', textAlign: 'center' }}>
              <span className="checkout-eyebrow">PAGAMENTO INSTANTÂNEO</span>
              <h2 style={{ fontSize: '22px', fontWeight: 800, color: 'var(--color-primary)', marginBottom: '8px' }}>
                Pague via PIX para ativação imediata
              </h2>
              <p style={{ color: 'var(--color-text-muted)', fontSize: '14px', maxWidth: '480px', margin: '0 auto 20px' }}>
                Abra o app do seu banco, escolha <strong>PIX</strong> e aponte a câmera para o QR Code ou copie o código Copia e Cola.
              </p>

              {pixData.qrCode && (
                <div
                  style={{
                    background: '#ffffff',
                    padding: '12px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border)',
                    display: 'inline-block',
                    marginBottom: '20px',
                    boxShadow: 'var(--shadow-sm)',
                  }}
                >
                  <Image
                    src={`data:image/png;base64,${pixData.qrCode}`}
                    alt="QR Code PIX"
                    width={200}
                    height={200}
                    unoptimized
                    style={{ width: '200px', height: '200px', display: 'block' }}
                  />
                </div>
              )}

              <div style={{ maxWidth: '460px', margin: '0 auto 20px' }}>
                <div
                  style={{
                    background: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-sm)',
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                  }}
                >
                  <input
                    type="text"
                    readOnly
                    value={pixData.copyPaste}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--color-text-muted)',
                      fontSize: '12px',
                      fontFamily: 'monospace',
                      width: '100%',
                      outline: 'none',
                    }}
                  />
                  <button
                    type="button"
                    onClick={copyPixToClipboard}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      background: copied ? 'var(--color-success)' : 'var(--color-secondary)',
                      color: '#fff',
                      border: 'none',
                      borderRadius: 'var(--radius-sm)',
                      padding: '8px 12px',
                      fontSize: '12px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Copy size={13} />
                    <span>{copied ? 'Copiado!' : 'Copiar'}</span>
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', color: 'var(--color-success)', fontSize: '14px', fontWeight: 600 }}>
                <ShieldCheck size={16} />
                <span>Aguardando confirmação bancária... (A ativação é automática)</span>
              </div>
            </div>
          )}

          {/* Formulário Normal de Checkout */}
          {!successData && !pixData && (
            <div>
              {/* Título e Módulos */}
              <div className="checkout-header-area">
                <span className="checkout-eyebrow">CHECKOUT OFICIAL ALLLOGIC ONLINE</span>
                <h1 className="checkout-title">
                  {isTrial
                    ? MODULE_HEADER_CONTENT[selectedModule]?.trialTitle
                    : MODULE_HEADER_CONTENT[selectedModule]?.title}
                </h1>
                <p className="checkout-subtitle">
                  {MODULE_HEADER_CONTENT[selectedModule]?.subtitle}
                </p>

                {/* Seletor de Módulos (Tabs) */}
                <div className="checkout-modules-pills">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedModule('combo');
                    }}
                    className={`checkout-module-btn ${selectedModule === 'combo' ? 'checkout-module-btn--active' : ''}`}
                  >
                    <Sparkles size={16} />
                    <span>Combo Agillex Hub Pro</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedModule('destrava');
                    }}
                    className={`checkout-module-btn ${selectedModule === 'destrava' ? 'checkout-module-btn--active' : ''}`}
                  >
                    <Zap size={16} />
                    <span>Agillex Destrava (Combo)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedModule('cobranca')}
                    className={`checkout-module-btn ${selectedModule === 'cobranca' ? 'checkout-module-btn--active' : ''}`}
                  >
                    <CreditCard size={16} />
                    <span>Agillex Cobrança</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedModule('reputacao')}
                    className={`checkout-module-btn ${selectedModule === 'reputacao' ? 'checkout-module-btn--active' : ''}`}
                  >
                    <ShieldCheck size={16} />
                    <span>Agillex Reputação</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedModule('ged')}
                    className={`checkout-module-btn ${selectedModule === 'ged' ? 'checkout-module-btn--active' : ''}`}
                  >
                    <FileText size={16} />
                    <span>Agillex GED</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedModule('atendimento');
                    }}
                    className={`checkout-module-btn ${selectedModule === 'atendimento' ? 'checkout-module-btn--active' : ''}`}
                  >
                    <MessageSquare size={16} />
                    <span>Agillex Atende (IA)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedModule('agenda');
                    }}
                    className={`checkout-module-btn ${selectedModule === 'agenda' ? 'checkout-module-btn--active' : ''}`}
                  >
                    <Calendar size={16} />
                    <span>Agillex Agenda</span>
                  </button>

                </div>
              </div>

              {/* Controles de Ciclo e Toggle de 14 Dias Grátis */}
              <div className="checkout-options-bar">
                <div className="checkout-cycle-group">
                  <button
                    type="button"
                    onClick={() => setCycle('monthly')}
                    className={`checkout-cycle-item ${cycle === 'monthly' ? 'checkout-cycle-item--active' : ''}`}
                  >
                    Mensal
                  </button>
                  <button
                    type="button"
                    onClick={() => setCycle('yearly')}
                    className={`checkout-cycle-item ${cycle === 'yearly' ? 'checkout-cycle-item--active' : ''}`}
                  >
                    <span>Anual</span>
                    <span className="checkout-cycle-badge">-20% OFF</span>
                  </button>
                </div>

                {isUpgrade ? (
                  <span className="checkout-trial-pill">
                    <Lock size={16} />
                    <span>Contratação do plano para este workspace</span>
                  </span>
                ) : selectedModule !== 'hospedagem' && selectedModule !== 'vps' ? (
                  <button
                    type="button"
                    onClick={() => setIsTrial(!isTrial)}
                    className={`checkout-trial-pill ${isTrial ? 'checkout-trial-pill--active' : ''}`}
                  >
                    <Zap size={16} color={isTrial ? 'var(--color-accent)' : 'var(--color-secondary)'} />
                    <span>{isTrial ? 'Modo: Teste 14 Dias Grátis Ativo (Risco Zero)' : 'Quero testar 14 dias grátis primeiro'}</span>
                  </button>
                ) : isYearly && currentPlan.freeDomain ? (
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      background: 'rgba(201, 162, 39, 0.12)',
                      border: '1px solid rgba(201, 162, 39, 0.35)',
                      padding: '8px 16px',
                      borderRadius: 'var(--radius-full)',
                      fontSize: '13px',
                      fontWeight: 600,
                      color: 'var(--color-primary)',
                    }}
                  >
                    <span>🎁 1º ano de Domínio .com.br Grátis incluso</span>
                  </div>
                ) : null}
              </div>

              {/* Grid Principal de 2 Colunas */}
              {/* Versão campos aumentados - v3 */}
              <div className="checkout-layout-grid">
                {/* Coluna 1: Dados do Negócio e Pagamento */}
                <div className="checkout-card card-interactive">
                  <h2 className="checkout-card-header">
                    <Building2 size={20} className="checkout-card-header-icon" />
                    <span>Dados da Sua Empresa</span>
                  </h2>

                  <form onSubmit={handleSubmit} className="checkout-form-group">
                    {!isTrial && !isUpgrade && (
                      <div>
                        <label className="checkout-field-label">Tipo de Cadastro *</label>
                        <select
                          value={personType}
                          onChange={(e) => {
                            const nextType = e.target.value === 'pf' ? 'pf' : 'pj';
                            setPersonType(nextType);
                            setFormData((prev) => ({ ...prev, cpfCnpj: '' }));
                          }}
                          className="checkout-text-input"
                        >
                          <option value="pj">Pessoa Jurídica (CNPJ)</option>
                          <option value="pf">Pessoa Física (CPF)</option>
                        </select>
                      </div>
                    )}

                    {(isTrial || personType === 'pj') && (
                      <div>
                        <label className="checkout-field-label">
                          {isTrial ? 'Nome do Negócio / Razão Social' : 'Razão Social *'}
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Ex: Clínica Vitta Ltda ou Consultoria Ribeiro"
                          value={formData.companyName}
                          onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
                          disabled={isUpgrade}
                          className="checkout-text-input"
                        />
                      </div>
                    )}

                    {!isTrial && personType === 'pj' && (
                      <div className="checkout-row">
                        <div>
                          <label className="checkout-field-label">Nome Fantasia</label>
                          <input
                            type="text"
                            placeholder="Ex: Clínica Vitta"
                            value={formData.tradeName}
                            onChange={(e) => setFormData({ ...formData, tradeName: e.target.value })}
                            className="checkout-text-input"
                          />
                        </div>
                        <div>
                          <label className="checkout-field-label">Inscrição Municipal (CCM)</label>
                          <input
                            type="text"
                            placeholder="Opcional ou Isento"
                            value={formData.municipalRegistration}
                            onChange={(e) => setFormData({ ...formData, municipalRegistration: e.target.value })}
                            className="checkout-text-input"
                          />
                        </div>
                      </div>
                    )}

                    {selectedModule === 'hospedagem' && (
                      <div>
                        <label className="checkout-field-label">
                          Domínio Principal do Site
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Ex: suaempresa.com.br"
                          value={domain}
                          onChange={(e) => setDomain(e.target.value.toLowerCase().trim())}
                          className="checkout-text-input"
                        />
                        <p style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginTop: '4px' }}>
                          {isYearly && currentPlan.freeDomain ? (
                            <strong style={{ color: 'var(--color-success)' }}>
                              🎁 1º ano do registro deste domínio .com.br 100% grátis incluso no plano anual!
                            </strong>
                          ) : (
                            'Informe o domínio que será configurado e gerenciado neste plano cPanel.'
                          )}
                        </p>
                      </div>
                    )}

                    <div className="checkout-row">
                      <div>
                        <label className="checkout-field-label">
                          {!isTrial && personType === 'pj' ? 'Nome do Responsável *' : 'Seu Nome Completo *'}
                        </label>
                        <input
                          type="text"
                          required
                          placeholder={!isTrial && personType === 'pj' ? 'Nome completo do responsável' : 'Seu nome completo'}
                          value={formData.name}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFormData((prev) => ({
                              ...prev,
                              name: val,
                              companyName: !isTrial && personType === 'pf' ? val : prev.companyName,
                            }));
                          }}
                          disabled={isUpgrade}
                          className="checkout-text-input"
                        />
                      </div>
                      <div>
                        <label className="checkout-field-label">
                          {isTrial ? 'CPF ou CNPJ' : personType === 'pj' ? 'CNPJ *' : 'CPF *'}
                        </label>
                        <input
                          type="text"
                          required
                          placeholder={isTrial ? '000.000.000-00 ou 00.000.000/0000-00' : personType === 'pj' ? '00.000.000/0000-00' : '000.000.000-00'}
                          value={formData.cpfCnpj}
                          onChange={(e) => setFormData({ ...formData, cpfCnpj: e.target.value })}
                          className="checkout-text-input"
                        />
                      </div>
                    </div>

                    {!isTrial && (
                      <>
                        <div className="checkout-row">
                          <div>
                            <label className="checkout-field-label">CEP *</label>
                            <input
                              type="text"
                              inputMode="numeric"
                              required
                              maxLength={9}
                              placeholder="00000-000"
                              value={formData.postalCode}
                              onChange={async (e) => {
                                const digits = e.target.value.replace(/\D/g, '').slice(0, 8);
                                const masked = digits.replace(/^(\d{5})(\d)/, '$1-$2');
                                setFormData((prev) => ({ ...prev, postalCode: masked }));
                                if (digits.length === 8) {
                                  try {
                                    const r = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
                                    const d = await r.json();
                                    if (!d.erro) {
                                      setFormData((prev) => ({
                                        ...prev,
                                        address: prev.address || d.logradouro || '',
                                        neighborhood: prev.neighborhood || d.bairro || '',
                                        city: prev.city || d.localidade || '',
                                        state: prev.state || d.uf || '',
                                      }));
                                    }
                                  } catch {
                                    // Preenchimento manual segue disponível
                                  }
                                }
                              }}
                              className="checkout-text-input"
                            />
                          </div>
                          <div>
                            <label className="checkout-field-label">Logradouro *</label>
                            <input
                              type="text"
                              required
                              placeholder="Rua, Avenida, Alameda..."
                              value={formData.address}
                              onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                              className="checkout-text-input"
                            />
                          </div>
                        </div>

                        <div className="checkout-row">
                          <div>
                            <label className="checkout-field-label">Número *</label>
                            <input
                              type="text"
                              required
                              placeholder="Ex: 123 ou S/N"
                              value={formData.addressNumber}
                              onChange={(e) => setFormData({ ...formData, addressNumber: e.target.value })}
                              className="checkout-text-input"
                            />
                          </div>
                          <div>
                            <label className="checkout-field-label">Complemento</label>
                            <input
                              type="text"
                              placeholder="Sala, Bloco, Apto..."
                              value={formData.complement}
                              onChange={(e) => setFormData({ ...formData, complement: e.target.value })}
                              className="checkout-text-input"
                            />
                          </div>
                        </div>

                        <div className="checkout-row">
                          <div>
                            <label className="checkout-field-label">Bairro *</label>
                            <input
                              type="text"
                              required
                              placeholder="Bairro"
                              value={formData.neighborhood}
                              onChange={(e) => setFormData({ ...formData, neighborhood: e.target.value })}
                              className="checkout-text-input"
                            />
                          </div>
                          <div>
                            <label className="checkout-field-label">Cidade / UF *</label>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 78px', gap: '8px' }}>
                              <input
                                type="text"
                                required
                                placeholder="Cidade"
                                value={formData.city}
                                onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                                className="checkout-text-input"
                              />
                              <input
                                type="text"
                                required
                                maxLength={2}
                                placeholder="UF"
                                value={formData.state}
                                onChange={(e) => setFormData({ ...formData, state: e.target.value.toUpperCase() })}
                                className="checkout-text-input"
                              />
                            </div>
                          </div>
                        </div>
                      </>
                    )}

                    <div className="checkout-row">
                      <div>
                        <label className="checkout-field-label">
                          E-mail de Acesso
                        </label>
                        <input
                          type="email"
                          required
                          placeholder="seu@email.com"
                          value={formData.email}
                          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                          disabled={isUpgrade}
                          className="checkout-text-input"
                        />
                      </div>
                      <div>
                        <label className="checkout-field-label">
                          WhatsApp com DDD
                        </label>
                        <input
                          type="tel"
                          required
                          placeholder="(11) 90000-0000"
                          value={formData.phone}
                          onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                          className="checkout-text-input"
                        />
                      </div>
                    </div>

                    {/* Aviso de 14 dias de teste com risco zero */}
                    {isTrial ? (
                      <div className="checkout-trial-notice">
                        <CheckCircle size={20} style={{ color: 'var(--color-accent)', flexShrink: 0, marginTop: '2px' }} />
                        <div>
                          <strong>14 dias de teste com risco zero ativado.</strong>
                          <br />
                          Experimente o Agillex Hub na rotina da sua empresa, ganhe tempo e organização no atendimento e agendamento dos seus clientes, cancele a qualquer momento sem custos adicionais.
                        </div>
                      </div>
                    ) : (
                      /* Seleção e dados de pagamento */
                      <div style={{ marginTop: '14px' }}>
                        <label className="checkout-field-label" style={{ marginBottom: '10px' }}>
                          Forma de Pagamento
                        </label>

                        <div className="checkout-method-tabs">
                          <button
                            type="button"
                            onClick={() => setBillingMethod('CREDIT_CARD')}
                            className={`checkout-method-choice ${billingMethod === 'CREDIT_CARD' ? 'checkout-method-choice--active-card' : ''}`}
                          >
                            <CreditCard size={18} />
                            <span>Crédito</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setBillingMethod('DEBIT_CARD')}
                            className={`checkout-method-choice ${billingMethod === 'DEBIT_CARD' ? 'checkout-method-choice--active-card' : ''}`}
                          >
                            <CreditCard size={18} />
                            <span>Débito</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setBillingMethod('PIX')}
                            className={`checkout-method-choice ${billingMethod === 'PIX' ? 'checkout-method-choice--active-pix' : ''}`}
                          >
                            <QrCode size={18} />
                            <span>PIX</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setBillingMethod('BOLETO')}
                            className={`checkout-method-choice ${billingMethod === 'BOLETO' ? 'checkout-method-choice--active-boleto' : ''}`}
                          >
                            <FileText size={18} />
                            <span>Boleto</span>
                          </button>
                        </div>

                        {billingMethod === 'CREDIT_CARD' && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            <div>
                              <label className="checkout-field-label">
                                Número do Cartão de Crédito
                              </label>
                              <input
                                type="text"
                                required
                                placeholder="0000 0000 0000 0000"
                                value={cardData.number}
                                onChange={(e) => setCardData({ ...cardData, number: e.target.value })}
                                className="checkout-text-input"
                              />
                            </div>

                            <div>
                              <label className="checkout-field-label">
                                Nome impresso no Cartão
                              </label>
                              <input
                                type="text"
                                required
                                placeholder="NOME COMO NO CARTÃO"
                                value={cardData.holderName}
                                onChange={(e) => setCardData({ ...cardData, holderName: e.target.value.toUpperCase() })}
                                className="checkout-text-input"
                              />
                            </div>

                            <div className="checkout-row">
                              <div>
                                <label className="checkout-field-label">
                                  Validade (MM/AA)
                                </label>
                                <input
                                  type="text"
                                  required
                                  placeholder="12/28"
                                  maxLength={5}
                                  value={cardData.expiry}
                                  onChange={(e) => setCardData({ ...cardData, expiry: e.target.value })}
                                  className="checkout-text-input"
                                />
                              </div>
                              <div>
                                <label className="checkout-field-label">
                                  Código CVV
                                </label>
                                <input
                                  type="password"
                                  required
                                  placeholder="123"
                                  maxLength={4}
                                  value={cardData.ccv}
                                  onChange={(e) => setCardData({ ...cardData, ccv: e.target.value })}
                                  className="checkout-text-input"
                                />
                              </div>
                            </div>
                          </div>
                        )}

                        {billingMethod === 'DEBIT_CARD' && (
                          <div
                            style={{
                              padding: '16px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'rgba(37, 99, 235, 0.08)',
                              border: '1px solid rgba(37, 99, 235, 0.28)',
                              fontSize: '13px',
                              color: 'var(--color-text-muted)',
                              lineHeight: 1.5,
                            }}
                          >
                            💳 <strong>Cartão de Débito (3DS):</strong> Ao continuar, geraremos o link de pagamento seguro no Asaas com autenticação bancária 3DS para concluir no débito.
                          </div>
                        )}

                        {billingMethod === 'PIX' && (
                          <div
                            style={{
                              padding: '14px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'rgba(30, 142, 62, 0.08)',
                              border: '1px solid rgba(30, 142, 62, 0.25)',
                              fontSize: '13px',
                              color: 'var(--color-success)',
                              lineHeight: 1.5,
                            }}
                          >
                            ⚡ <strong>PIX Instantâneo:</strong> O QR Code dinâmico e o código Copia e Cola serão gerados imediatamente para pagamento no app do seu banco.
                          </div>
                        )}

                        {billingMethod === 'BOLETO' && (
                          <div
                            style={{
                              padding: '14px',
                              borderRadius: 'var(--radius-sm)',
                              backgroundColor: 'rgba(201, 162, 39, 0.08)',
                              border: '1px solid rgba(201, 162, 39, 0.25)',
                              fontSize: '13px',
                              color: '#795700',
                              lineHeight: 1.5,
                            }}
                          >
                            📄 <strong>Boleto Bancário:</strong> O boleto será gerado com vencimento em 3 dias úteis e QR Code PIX no topo para compensação rápida.
                          </div>
                        )}
                      </div>
                    )}

                    {errorMsg && (
                      <div
                        style={{
                          color: 'var(--color-error)',
                          fontSize: '13px',
                          backgroundColor: '#fde8e8',
                          padding: '12px',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid #f8b4b4',
                        }}
                      >
                        {errorMsg}
                        {loginRequired && (
                          <a
                            href={`/login?redirect=${encodeURIComponent(`/checkout?upgrade=true&modulo=${selectedModule}&plano=${currentPlan.id}&ciclo=${cycle}`)}`}
                            style={{ display: 'block', marginTop: '8px', color: 'var(--color-primary)', fontWeight: 700 }}
                          >
                            Entrar na minha conta
                          </a>
                        )}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loading}
                      className="checkout-submit-btn btn-interactive"
                    >
                      <Lock size={16} />
                      <span>
                        {loading
                          ? 'Processando...'
                          : isTrial
                          ? 'Iniciar Teste de 14 Dias Grátis'
                          : isUpgrade
                          ? `Contratar plano (R$ ${totalPrice.toFixed(2).replace('.', ',')})`
                          : billingMethod === 'PIX'
                          ? `Gerar PIX de R$ ${totalPrice.toFixed(2).replace('.', ',')}`
                          : `Confirmar Assinatura (R$ ${totalPrice.toFixed(2).replace('.', ',')})`}
                      </span>
                    </button>

                    {/* Garantia Incondicional de 7 Dias */}
                    {selectedModule === 'hospedagem' && (
                      <div
                        style={{
                          marginTop: '16px',
                          padding: '12px 14px',
                          borderRadius: 'var(--radius-sm)',
                          backgroundColor: 'rgba(30, 142, 62, 0.06)',
                          border: '1px solid rgba(30, 142, 62, 0.2)',
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: '10px',
                        }}
                      >
                        <ShieldCheck size={20} style={{ color: 'var(--color-success)', flexShrink: 0, marginTop: '2px' }} />
                        <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
                          <strong style={{ color: 'var(--color-primary)' }}>Garantia Incondicional de 7 Dias:</strong>{' '}
                          Experimente com risco zero. Se não ficar totalmente satisfeito, solicite o cancelamento em até 7 dias e devolvemos 100% do valor da sua hospedagem.
                          <span style={{ display: 'block', marginTop: '6px', fontSize: '11px', color: 'var(--color-text-muted)', borderTop: '1px dashed rgba(30, 142, 62, 0.2)', paddingTop: '6px' }}>
                            * O reembolso refere-se estritamente à hospedagem. O registro do domínio (contratado ou bonificado no plano anual) é definitivo, registrado em seu nome por 1 ano e não reembolsável perante o Registro.br.
                          </span>
                        </div>
                      </div>
                    )}
                  </form>
                </div>

                {/* Coluna 2: Planos e Resumo */}
                <div className="checkout-card card-interactive" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div>
                    <h3 className="checkout-card-header">
                      <Sparkles size={20} className="checkout-card-header-icon" />
                      <span>Resumo do Plano</span>
                    </h3>

                    {/* Lista de Planos do Módulo */}
                    <div style={{ marginBottom: '20px' }}>
                      {availablePlans.map((plan) => {
                        const isSelected = plan.id === currentPlan.id;
                        const planMonthly = isYearly ? plan.priceYearlyMonthly : plan.priceMonthly;

                        return (
                          <div
                            key={plan.id}
                            onClick={() => setSelectedPlanId(plan.id)}
                            className={`checkout-plan-item ${isSelected ? 'checkout-plan-item--selected' : ''}`}
                          >
                            <div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <span className="checkout-plan-title">{plan.name}</span>
                                {plan.badge && (
                                  <span className="checkout-plan-badge-pill">{plan.badge}</span>
                                )}
                              </div>
                              <span className="checkout-plan-tagline">{plan.tagline}</span>
                            </div>

                            <div style={{ textAlign: 'right' }}>
                              <span className={`checkout-plan-price ${isSelected ? 'checkout-plan-price--active' : ''}`}>
                                R$ {planMonthly.toFixed(2).replace('.', ',')}
                              </span>
                              <span style={{ fontSize: '11px', color: 'var(--color-text-muted)', display: 'block' }}>/mês</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Recursos Inclusos */}
                    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: '16px', marginBottom: '20px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase', display: 'block', marginBottom: '12px', letterSpacing: '0.04em' }}>
                        Recursos inclusos neste plano:
                      </span>
                      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {currentPlan.features.map((feat, idx) => (
                          <li key={idx} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--color-text-muted)' }}>
                            <CheckCircle size={15} color="var(--color-success)" style={{ flexShrink: 0 }} />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Resumo do Total */}
                  <div className="checkout-summary-container">
                    <div className="checkout-summary-line">
                      <span>Ciclo de Cobrança:</span>
                      <span style={{ color: 'var(--color-primary)', fontWeight: 600 }}>
                        {isYearly ? 'Anual (20% de Economia)' : 'Mensal'}
                      </span>
                    </div>

                    <div className="checkout-summary-final">
                      <span className="checkout-summary-final-title">Total:</span>
                      <div style={{ textAlign: 'right' }}>
                        <span className="checkout-summary-final-val">
                          {isTrial ? 'R$ 0,00' : `R$ ${totalPrice.toFixed(2).replace('.', ',')}`}
                        </span>
                        <span style={{ fontSize: '12px', color: 'var(--color-text-muted)', display: 'block' }}>
                          {isTrial ? 'durante 14 dias de teste' : isYearly ? 'cobrado anualmente' : 'cobrado mensalmente'}
                        </span>
                      </div>
                    </div>

                    {selectedModule === 'hospedagem' && (
                      <div
                        style={{
                          marginTop: '12px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '11px',
                          color: 'var(--color-success)',
                          fontWeight: 600,
                        }}
                      >
                        <ShieldCheck size={14} style={{ flexShrink: 0 }} />
                        <span>Garantia de 7 dias com devolução de 100% do valor</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* 4. RODAPÉ AGILLEX (mesma identidade do site agillex.com.br) */}
      <AgillexFooter />

      {/* Botão Voltar ao Topo (BackToTop Agillex, idêntico ao site) */}
      <BackToTop />
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<div style={{ padding: '60px', textAlign: 'center', color: '#4a5568' }}>Carregando Checkout Seguro AllLogic...</div>}>
      <CheckoutContent />
    </Suspense>
  );
}
