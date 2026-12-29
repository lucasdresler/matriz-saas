'use client';

import React, { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import {
  LayoutDashboard,
  Kanban,
  MessageSquare,
  Calendar,
  Bot,
  QrCode,
  Building2,
  Users,
  Settings,
  Plus,
  Send,
  Pause,
  Play,
  CheckCircle2,
  Clock,
  Sparkles,
  Phone,
  Search,
  ChevronDown,
  Check,
  TrendingUp,
  FolderOpen,
  FileText,
  UploadCloud,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  Sliders,
  DollarSign,
  UserCheck,
  Zap,
  CalendarCheck2,
  Menu,
  X,
  ArrowLeft,
  Copy,
  CheckCheck,
  MapPin,
  Loader2,
  Trash2,
  Download,
  Pencil,
  Save,
  AlertTriangle,
  Receipt,
  BadgePercent,
  Star,
  Award,
  Shield,
  LogOut,
  Lock,
  Eye,
  EyeOff,
  CreditCard,
  BookOpen,
} from 'lucide-react';
import {
  initialOrganizations,
  initialLeads,
  initialMessages,
  initialAppointments,
  initialServices,
  initialKnowledgeDocs,
  initialSaaSClients,
  initialCobrancaRules,
  initialCobrancaLogs,
  initialReputacaoConfig,
  initialReputacaoFeedbacks,
  initialGedDocuments,
} from '@/lib/mockData';
import { Organization, Lead, LeadStatus, ChatMessage, Appointment, ServiceItem, KnowledgeDoc, SaaSClient, CobrancaRule, CobrancaNotificationLog, CobrancaStage, ReputacaoFeedback, ReputacaoConfig, GedDocument } from '@/types';
import AgendaModule from '@/components/AgendaModule';
import ProductTutorialModal from '@/components/ProductTutorialModal';

type DashboardTab = 'overview' | 'kanban' | 'livechat' | 'agenda' | 'ai_brain' | 'whatsapp' | 'saas' | 'cobranca' | 'reputacao' | 'ged';
type ImportedLeadRow = Record<string, unknown>;

function isRecord(value: unknown): value is ImportedLeadRow {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function importedText(row: ImportedLeadRow, keys: string[], fallback: string): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) return value;
    if (typeof value === 'number') return String(value);
  }
  return fallback;
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function isTabSupported(tab: DashboardTab, org: Organization): boolean {
  if (tab === 'saas') return org.slug === 'alllogic';
  if (tab === 'agenda') return Boolean(org.modules?.agenda);
  if (tab === 'livechat' || tab === 'ai_brain' || tab === 'whatsapp') return Boolean(org.modules?.atendimento);
  if (tab === 'overview' || tab === 'kanban') return Boolean(org.modules?.crm);
  if (tab === 'cobranca') return Boolean(org.modules?.cobranca);
  if (tab === 'reputacao') return Boolean(org.modules?.reputacao);
  if (tab === 'ged') return Boolean(org.modules?.ged);
  return false;
}

function getWorkspaceTab(tab: DashboardTab, org: Organization): DashboardTab {
  if (org.modules?.agenda && !org.modules?.crm && !org.modules?.atendimento) return 'agenda';
  if (isTabSupported(tab, org)) return tab;
  if (org.modules?.atendimento && !org.modules?.crm) return 'livechat';
  if (org.modules?.crm) return 'overview';
  if (org.modules?.agenda) return 'agenda';
  if (org.modules?.reputacao) return 'reputacao';
  if (org.modules?.cobranca) return 'cobranca';
  if (org.modules?.ged) return 'ged';
  if (org.slug === 'alllogic') return 'saas';
  return 'agenda';
}

export default function MatrizDashboard({ initialSlug }: { initialSlug?: string } = {}) {
  const router = useRouter();
  const routeParams = useParams();
  const currentRouteSlug = (typeof routeParams?.slug === 'string' ? routeParams.slug : undefined) || initialSlug;
  const messageIdPrefix = React.useId();
  const messageSequence = React.useRef(0);
  const createMessageId = () => `${messageIdPrefix}-${++messageSequence.current}`;

  // Estado Multi-Tenant (Organização Ativa)
  const [organizations, setOrganizations] = useState<Organization[]>(initialOrganizations);
  const [activeOrgId, setActiveOrgId] = useState<string>('org-alllogic');
  const [orgDropdownOpen, setOrgDropdownOpen] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState<string>('');

  // Navegação Principal (Inicia na Visão Geral ao entrar no Hub)
  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [atendeSubTab, setAtendeSubTab] = useState<'chat' | 'whatsapp'>('chat');

  // Estados do Agillex GED (Documentos reais em PostgreSQL/Volume + Assinatura)
  const [gedDocuments, setGedDocuments] = useState<GedDocument[]>([]);
  const [gedStorageUsedBytes, setGedStorageUsedBytes] = useState(0);
  const [gedStorageLimitBytes, setGedStorageLimitBytes] = useState(100 * 1024 * 1024 * 1024);
  const [gedUploading, setGedUploading] = useState(false);
  const [gedCategoryUpload, setGedCategoryUpload] = useState<'contrato' | 'certidao' | 'nota_fiscal' | 'laudo' | 'outro'>('contrato');
  const [gedExpiresUpload, setGedExpiresUpload] = useState('');
  const [gedSearch, setGedSearch] = useState('');
  const [gedCategoryFilter, setGedCategoryFilter] = useState<'todos' | 'contrato' | 'certidao' | 'nota_fiscal' | 'laudo'>('todos');

  // Estados do Agillex Cobrança (Subconta Asaas, Faturas Reais & Métricas)
  const [cobrancaRules, setCobrancaRules] = useState<CobrancaRule[]>([]);
  const [cobrancaLogs, setCobrancaLogs] = useState<CobrancaNotificationLog[]>([]);
  const [cobrancaInvoices, setCobrancaInvoices] = useState<any[]>([]);
  const [cobrancaSubaccount, setCobrancaSubaccount] = useState<{ connected: boolean; asaasAccountId?: string; walletId?: string; cpfCnpj?: string }>({ connected: false });
  const [cobrancaMetrics, setCobrancaMetrics] = useState<{ monitoredCount: number; liquidationRatePct: number; recoveredMonthAmount: number; overdueRatePct: number }>({
    monitoredCount: 0,
    liquidationRatePct: 0,
    recoveredMonthAmount: 0,
    overdueRatePct: 0,
  });
  const [subAccName, setSubAccName] = useState('');
  const [subAccEmail, setSubAccEmail] = useState('');
  const [subAccDoc, setSubAccDoc] = useState('');
  const [subAccPhone, setSubAccPhone] = useState('');
  const [subAccLoading, setSubAccLoading] = useState(false);
  const [invCustomerName, setInvCustomerName] = useState('');
  const [invCustomerPhone, setInvCustomerPhone] = useState('');
  const [invCustomerDoc, setInvCustomerDoc] = useState('');
  const [invDescription, setInvDescription] = useState('');
  const [invAmount, setInvAmount] = useState('');
  const [invDueDate, setInvDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [invCreating, setInvCreating] = useState(false);
  const [simName, setSimName] = useState('');
  const [simPhone, setSimPhone] = useState('');
  const [simValue, setSimValue] = useState('');
  const [simDesc, setSimDesc] = useState('');
  const [simStage, setSimStage] = useState<CobrancaStage>('preventivo');
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<{ success: boolean; text?: string } | null>(null);

  // Estados do Agillex Reputação (Métricas Reais + NPS + Gemini)
  const [reputacaoConfig, setReputacaoConfig] = useState<ReputacaoConfig>({
    businessName: 'Minha Empresa',
    googleReviewUrl: '',
    delayHours: 2,
    city: 'São Paulo',
    autoAiReply: true,
  });
  const [reputacaoFeedbacks, setReputacaoFeedbacks] = useState<ReputacaoFeedback[]>([]);
  const [reputacaoMetrics, setReputacaoMetrics] = useState<{
    answeredTotal: number;
    fiveStarCount: number;
    answeredThisMonth: number;
    promotersPct: number;
    detractorsCount: number;
    averageRating: number;
  }>({
    answeredTotal: 0,
    fiveStarCount: 0,
    answeredThisMonth: 0,
    promotersPct: 0,
    detractorsCount: 0,
    averageRating: 0,
  });
  const [repSimRating, setRepSimRating] = useState<number>(5);
  const [repSimName, setRepSimName] = useState('');
  const [repSimPhone, setRepSimPhone] = useState('');
  const [repSimService, setRepSimService] = useState('');
  const [repSimLoading, setRepSimLoading] = useState(false);
  const [repSimResult, setRepSimResult] = useState<{ success: boolean; text?: string } | null>(null);
  // Gerador de Resposta IA para Reviews
  const [reviewAuthor, setReviewAuthor] = useState('');
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState('');
  const [aiGeneratedReply, setAiGeneratedReply] = useState<string>('');
  const [aiReplyLoading, setAiReplyLoading] = useState(false);
  const [replyCopied, setReplyCopied] = useState(false);

  // Estados dos Dados com Persistência em localStorage
  const [leads, setLeads] = useState<Lead[]>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('agillex_hub_leads_prod');
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.map((l: Lead) => ({
              ...l,
              orgId: (!l.orgId || l.orgId === 'a0000000-0000-0000-0000-000000000001') ? 'org-alllogic' : l.orgId,
            }));
          }
        } catch {}
      }
    }
    return initialLeads;
  });
  const [messages, setMessages] = useState<Record<string, ChatMessage[]>>(initialMessages);

  // Salva automaticamente qualquer alteração nos leads no navegador
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('agillex_hub_leads_prod', JSON.stringify(leads));
    }
  }, [leads]);

  // Sincronização em tempo real com o backend do Hub (/api/leads)
  useEffect(() => {
    if (!workspaceReady) return;
    let isMounted = true;
    let initialSyncDone = false;

    const syncLeads = async () => {
      try {
        const res = await fetch(`/api/leads?orgId=${encodeURIComponent(activeOrgId)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data?.success && isMounted) {
          if (Array.isArray(data.leads)) {
            if (data.leads.length === 0 && !initialSyncDone) {
              const localSaved = localStorage.getItem('agillex_hub_leads_prod');
              const allLogicWorkspace = organizations.find((org) => org.id === activeOrgId)?.slug === 'alllogic';
              if (localSaved) {
                try {
                  const parsed = JSON.parse(localSaved);
                  if (Array.isArray(parsed)) {
                    const scopedLeads = parsed
                      .filter((localLead: Lead) => (
                        localLead.orgId === activeOrgId
                        || (
                          allLogicWorkspace
                          && (!localLead.orgId || localLead.orgId === 'org-alllogic' || localLead.orgId === 'a0000000-0000-0000-0000-000000000001')
                        )
                      ))
                      .map((localLead: Lead) => ({ ...localLead, orgId: activeOrgId }));
                    if (scopedLeads.length > 0) {
                      const syncResponse = await fetch('/api/leads', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ orgId: activeOrgId, syncAll: scopedLeads }),
                      });
                      if (!syncResponse.ok) {
                        throw new Error('Não foi possível sincronizar os leads locais deste workspace.');
                      }
                    }
                  }
                } catch (error) {
                  console.error('[Leads] Falha ao sincronizar leads locais:', error);
                }
              }
              initialSyncDone = true;
            } else if (data.leads.length > 0) {
              if (!selectedLeadId) {
                const firstActiveLead = data.leads.find((lead: Lead) => data.messages?.[lead.id]?.length > 0);
                setSelectedLeadId(firstActiveLead?.id || data.leads[0].id);
              }
              setLeads((prevLeads) => {
                const backendMap = new Map<string, Lead>();
                data.leads.forEach((l: Lead) => {
                  const phoneDigits = l.phone.replace(/\D/g, '').slice(-8);
                  backendMap.set(l.id, l);
                  if (phoneDigits) backendMap.set(phoneDigits, l);
                });

                // Preserva leads locais não sincronizados ainda
                const merged: Lead[] = data.leads.map((l: Lead) => ({
                  ...l,
                  orgId: l.orgId,
                }));
                prevLeads.forEach((localLead) => {
                  const phoneDigits = localLead.phone.replace(/\D/g, '').slice(-8);
                  const localOrgId =
                    localLead.orgId === 'org-alllogic' && organizations.find((org) => org.id === activeOrgId)?.slug === 'alllogic'
                      ? activeOrgId
                      : localLead.orgId;
                  if (
                    localOrgId === activeOrgId
                    && !backendMap.has(localLead.id)
                    && (!phoneDigits || !backendMap.has(phoneDigits))
                  ) {
                    merged.push({ ...localLead, orgId: activeOrgId });
                  }
                });
                return merged;
              });
            }
          }

          if (data.messages && typeof data.messages === 'object') {
            setMessages((prev) => ({
              ...prev,
              ...data.messages,
            }));
          }
        }
      } catch (err) {
        console.warn('Falha na sincronização de leads:', err);
      }
    };

    syncLeads();
    const interval = setInterval(syncLeads, 8000); // Polling a cada 8s
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [activeOrgId, organizations, selectedLeadId, workspaceReady]);

  const [appointments, setAppointments] = useState<Appointment[]>(initialAppointments);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [knowledgeDocs, setKnowledgeDocs] = useState<KnowledgeDoc[]>([]);
  const [ragUploading, setRagUploading] = useState(false);
  const [saasClients] = useState<SaaSClient[]>(initialSaaSClients);

  // Estados de Interatividade
  const [chatInput, setChatInput] = useState('');
  const [chatSearch, setChatSearch] = useState('');
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [selectedLeadDetails, setSelectedLeadDetails] = useState<Lead | null>(null);
  const [isEditingLead, setIsEditingLead] = useState(false);
  const [editLeadName, setEditLeadName] = useState('');
  const [editLeadPhone, setEditLeadPhone] = useState('');
  const [editLeadWhatsapp, setEditLeadWhatsapp] = useState('');
  const [editLeadEmail, setEditLeadEmail] = useState('');
  const [editLeadService, setEditLeadService] = useState('');
  const [editLeadValue, setEditLeadValue] = useState<string>('');
  const [editLeadMessage, setEditLeadMessage] = useState('');
  const [kanbanSearch, setKanbanSearch] = useState('');
  const [newLeadModalOpen, setNewLeadModalOpen] = useState(false);
  const [qrCodeRefreshing, setQrCodeRefreshing] = useState(false);
  const [evoStatus, setEvoStatus] = useState<{
    configured: boolean;
    instanceName: string;
    state: 'open' | 'connecting' | 'close' | 'not_found' | 'unconfigured';
    qrCodeBase64?: string | null;
    pairingCode?: string | null;
    webhookConfigured: boolean;
    lastError?: string;
  } | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [mobileChatView, setMobileChatView] = useState<'list' | 'chat'>('list');
  const [moduleModalOpen, setModuleModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [tutorialModalOpen, setTutorialModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [rescheduleApt, setRescheduleApt] = useState<Appointment | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState<string>('');
  const [rescheduleTime, setRescheduleTime] = useState<string>('');
  const [rescheduleSuccess, setRescheduleSuccess] = useState<boolean>(false);
  const [copiedMessage, setCopiedMessage] = useState<boolean>(false);

  // Estado e Logout do Usuário Autenticado
  const [currentUser, setCurrentUser] = useState<{ id: string; email: string; name: string; role: string; mustChangePassword?: boolean } | null>(null);

  useEffect(() => {
    let isMounted = true;
    const loadWorkspaces = async () => {
      try {
        const userResponse = await fetch('/api/auth/me');
        const userData = await userResponse.json();
        if (!userResponse.ok || !userData?.authenticated || !userData?.user) {
          throw new Error('Não foi possível identificar a sessão atual.');
        }
        if (isMounted) setCurrentUser(userData.user);

        const organizationsResponse = await fetch('/api/organizations');
        const organizationsData = await organizationsResponse.json();
        if (!organizationsResponse.ok || !organizationsData?.success || !Array.isArray(organizationsData.organizations)) {
          throw new Error(organizationsData?.error || 'Não foi possível carregar as empresas.');
        }
        if (!isMounted) return;

        const availableOrganizations = organizationsData.organizations as Organization[];
        if (availableOrganizations.length === 0) {
          throw new Error('Sua conta ainda não está vinculada a um workspace. Fale com o suporte.');
        }

        setOrganizations(availableOrganizations);

        let targetOrg: Organization | undefined;
        if (currentRouteSlug) {
          targetOrg = availableOrganizations.find(
            (org) => org.slug.toLowerCase() === currentRouteSlug.toLowerCase()
          );
          if (!targetOrg) {
            if (userData.user.role === 'super_admin') {
              setWorkspaceError(`Workspace com o identificador "${currentRouteSlug}" não foi encontrado.`);
            } else {
              targetOrg = availableOrganizations[0];
              router.replace(`/${targetOrg.slug}`);
            }
          }
        } else {
          targetOrg =
            userData.user.role === 'super_admin'
              ? availableOrganizations.find((org) => org.slug === 'alllogic') || availableOrganizations[0]
              : availableOrganizations[0];
          if (targetOrg) {
            router.replace(`/${targetOrg.slug}`);
          }
        }

        const selectedOrg = targetOrg || availableOrganizations[0];
        setActiveOrgId(selectedOrg.id);
        setActiveTab((tab) => getWorkspaceTab(tab, selectedOrg));
        if (targetOrg) {
          setWorkspaceError('');
        }
        setWorkspaceReady(true);
      } catch (error) {
        console.error('[Workspace] Falha ao carregar os workspaces:', error);
        if (isMounted) {
          setWorkspaceError(error instanceof Error ? error.message : 'Falha ao carregar as empresas.');
          setWorkspaceReady(true);
        }
      }
    };

    loadWorkspaces();
    return () => {
      isMounted = false;
    };
  }, []);

  // Sincroniza organização ativa caso a rota /slug mude dinamicamente
  useEffect(() => {
    if (!workspaceReady || !currentRouteSlug || organizations.length === 0) return;
    const matched = organizations.find((o) => o.slug.toLowerCase() === currentRouteSlug.toLowerCase());
    if (matched && matched.id !== activeOrgId) {
      setActiveOrgId(matched.id);
      setActiveTab((tab) => getWorkspaceTab(tab, matched));
    }
  }, [currentRouteSlug, workspaceReady, organizations, activeOrgId]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch (e) {
      console.error(e);
    }
    router.push('/login');
  };

  // Estados e Ação para Alteração de Senha
  const [changePassCurrent, setChangePassCurrent] = useState('');
  const [changePassNew, setChangePassNew] = useState('');
  const [changePassConfirm, setChangePassConfirm] = useState('');
  const [changePassShow, setChangePassShow] = useState(false);
  const [changePassLoading, setChangePassLoading] = useState(false);
  const [changePassError, setChangePassError] = useState<string | null>(null);
  const [changePassSuccess, setChangePassSuccess] = useState<string | null>(null);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setChangePassError(null);
    setChangePassSuccess(null);

    if (!changePassCurrent || !changePassNew) {
      setChangePassError('Preencha a senha atual e a nova senha.');
      return;
    }

    if (changePassNew.length < 8) {
      setChangePassError('A nova senha deve ter no mínimo 8 caracteres.');
      return;
    }

    if (changePassNew !== changePassConfirm) {
      setChangePassError('A confirmação não confere com a nova senha.');
      return;
    }

    setChangePassLoading(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: changePassCurrent,
          newPassword: changePassNew,
          confirmPassword: changePassConfirm,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erro ao alterar senha.');
      }

      setChangePassSuccess('Senha alterada com sucesso!');
      setChangePassCurrent('');
      setChangePassNew('');
      setChangePassConfirm('');
      setCurrentUser((prev) => (prev ? { ...prev, mustChangePassword: false } : prev));
    } catch (err: unknown) {
      setChangePassError(getErrorMessage(err, 'Erro ao comunicar com o servidor.'));
    } finally {
      setChangePassLoading(false);
    }
  };

  // Estados para Gestão de Serviços Oferecidos
  const [serviceModalOpen, setServiceModalOpen] = useState(false);
  const [editingService, setEditingService] = useState<ServiceItem | null>(null);
  const [serviceName, setServiceName] = useState('');
  const [servicePrice, setServicePrice] = useState('');
  const [serviceDuration, setServiceDuration] = useState('30');
  const [serviceDesc, setServiceDesc] = useState('');
  const [serviceSaving, setServiceSaving] = useState(false);

  // Carregar Serviços do Backend
  const loadServices = (targetOrgId?: string) => {
    const orgToLoad = targetOrgId || activeOrgId;
    const url = orgToLoad ? `/api/services?orgId=${encodeURIComponent(orgToLoad)}` : '/api/services';
    fetch(url)
      .then((r) => r.json())
      .then((data) => {
        if (data?.success && Array.isArray(data.services)) {
          const normalized = data.services.map((s: ServiceItem) => ({
            ...s,
            orgId: (!s.orgId || s.orgId === 'a0000000-0000-0000-0000-000000000001') ? 'org-alllogic' : s.orgId,
          }));
          setServices(normalized);
        }
      })
      .catch((err) => console.warn('Erro ao carregar serviços:', err));
  };

  // Carregar Agendamentos do Backend
  const loadAppointments = (targetOrgId?: string) => {
    const orgToLoad = targetOrgId || activeOrgId;
    const url = orgToLoad ? `/api/agenda/appointments?orgId=${encodeURIComponent(orgToLoad)}` : '/api/agenda/appointments';
    fetch(url)
      .then((r) => r.json())
      .then((data) => {
        if (data?.success && Array.isArray(data.appointments)) {
          const normalized = data.appointments.map((a: Appointment) => ({
            ...a,
            orgId: (!a.orgId || a.orgId === 'a0000000-0000-0000-0000-000000000001') ? 'org-alllogic' : a.orgId,
          }));
          setAppointments(normalized);
        }
      })
      .catch((err) => console.warn('Erro ao carregar agendamentos:', err));
  };

  useEffect(() => {
    if (!workspaceReady || !activeOrgId || activeOrgId === 'org-alllogic') return;
    loadServices(activeOrgId);
    loadAppointments(activeOrgId);
    const q = encodeURIComponent(activeOrgId);
    fetch(`/api/knowledge-docs?orgId=${q}`)
      .then((r) => r.json())
      .then((d) => { if (d?.success && Array.isArray(d.docs)) setKnowledgeDocs(d.docs); })
      .catch(() => {});
    fetch(`/api/cobranca/state?orgId=${q}`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) {
          if (Array.isArray(d.rules)) setCobrancaRules(d.rules);
          if (Array.isArray(d.logs)) setCobrancaLogs(d.logs);
          if (Array.isArray(d.invoices)) setCobrancaInvoices(d.invoices);
          if (d.subaccount) setCobrancaSubaccount(d.subaccount);
          if (d.metrics) setCobrancaMetrics(d.metrics);
        }
      })
      .catch(() => {});
    fetch(`/api/reputacao/state?orgId=${q}`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) {
          if (d.config) setReputacaoConfig(d.config);
          if (Array.isArray(d.feedbacks)) setReputacaoFeedbacks(d.feedbacks);
          if (d.metrics) setReputacaoMetrics(d.metrics);
        }
      })
      .catch(() => {});
    fetch(`/api/ged?orgId=${q}`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.documents)) {
          setGedDocuments(d.documents);
          if (typeof d.storageUsedBytes === 'number') setGedStorageUsedBytes(d.storageUsedBytes);
          if (typeof d.storageLimitBytes === 'number') setGedStorageLimitBytes(d.storageLimitBytes);
        }
      })
      .catch(() => {});
    fetch(`/api/whatsapp/instance?orgId=${q}`)
      .then((r) => r.json())
      .then((d) => { if (d?.success) setEvoStatus(d); })
      .catch(() => {});
  }, [workspaceReady, activeOrgId]);

  // Estados para Configuração do Cérebro da IA & RAG (n8n & Banco)
  const [systemPrompt, setSystemPrompt] = useState<string>('');
  const [toneOfVoice, setToneOfVoice] = useState<string>('amigavel');
  const [followupDelay, setFollowupDelay] = useState<string>('120');
  const [agentSaving, setAgentSaving] = useState(false);
  const [agentLoadedOrgId, setAgentLoadedOrgId] = useState('');
  const agentLoading = agentLoadedOrgId !== activeOrgId;
  const [agentFeedback, setAgentFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Carregar Configurações do Agente do Backend (/api/agent-config)
  useEffect(() => {
    if (!workspaceReady || !activeOrgId || activeOrgId === 'org-alllogic') return;
    let isMounted = true;
    fetch(`/api/agent-config?orgId=${encodeURIComponent(activeOrgId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!isMounted) return;
        if (data?.success) {
          if (data.system_prompt) setSystemPrompt(data.system_prompt);
          if (data.tone_of_voice) setToneOfVoice(data.tone_of_voice);
          if (data.followup_delay_minutes) setFollowupDelay(String(data.followup_delay_minutes));
        }
      })
      .catch((err) => console.warn('Erro ao carregar configurações do agente:', err))
      .finally(() => {
        if (isMounted) setAgentLoadedOrgId(activeOrgId);
      });
    return () => {
      isMounted = false;
    };
  }, [workspaceReady, activeOrgId]);

  const handleSaveAgentConfig = async () => {
    if (!systemPrompt || systemPrompt.trim() === '') {
      alert('O Prompt de Sistema não pode ficar vazio.');
      return;
    }

    setAgentSaving(true);
    setAgentFeedback(null);
    try {
      const res = await fetch('/api/agent-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: activeOrgId,
          systemPrompt: systemPrompt.trim(),
          toneOfVoice,
          followupDelay: parseInt(followupDelay, 10) || 120,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setAgentFeedback({
          type: 'success',
          message: 'Instruções salvas com sucesso no banco e ativas para o agente!',
        });
      } else {
        setAgentFeedback({
          type: 'error',
          message: data?.error || 'Erro ao salvar configurações no servidor.',
        });
      }
    } catch (err: unknown) {
      setAgentFeedback({
        type: 'error',
        message: getErrorMessage(err, 'Falha de conexão ao salvar configurações.'),
      });
    } finally {
      setAgentSaving(false);
      setTimeout(() => setAgentFeedback(null), 6000);
    }
  };

  const handleOpenNewService = () => {
    setEditingService(null);
    setServiceName('');
    setServicePrice('');
    setServiceDuration('30');
    setServiceDesc('');
    setServiceModalOpen(true);
  };

  const handleOpenEditService = (srv: ServiceItem) => {
    setEditingService(srv);
    setServiceName(srv.name);
    setServicePrice(String(srv.price));
    setServiceDuration(String(srv.durationMinutes || 30));
    setServiceDesc(srv.description || '');
    setServiceModalOpen(true);
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serviceName.trim()) return;
    setServiceSaving(true);
    try {
      const payload = {
        id: editingService?.id,
        organizationId: activeOrgId,
        name: serviceName.trim(),
        price: parseFloat(servicePrice.replace(/[^\d.,]/g, '').replace(',', '.')) || 0,
        durationMinutes: parseInt(serviceDuration, 10) || 30,
        description: serviceDesc.trim(),
      };
      const res = await fetch('/api/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data?.success) {
        const savedId = data.serviceId || editingService?.id || 'srv-' + Date.now();
        const updatedItem: ServiceItem = {
          id: savedId,
          orgId: activeOrgId,
          name: payload.name,
          price: payload.price,
          durationMinutes: payload.durationMinutes,
          description: payload.description,
        };
        setServices((prev) => {
          if (editingService) {
            return prev.map((s) => (s.id === editingService.id ? updatedItem : s));
          }
          return [...prev, updatedItem];
        });
        setServiceModalOpen(false);
      }
    } catch (err) {
      console.error('Erro ao salvar serviço:', err);
    } finally {
      setServiceSaving(false);
    }
  };

  const handleDeleteService = async (srvId: string, srvName: string) => {
    if (confirm(`Deseja realmente excluir o serviço "${srvName}"?`)) {
      setServices((prev) => prev.filter((s) => s.id !== srvId));
      fetch(`/api/services?id=${srvId}&orgId=${encodeURIComponent(activeOrgId)}`, { method: 'DELETE' }).catch(() => {});
    }
  };

  // Estados do Prospector Google Maps
  const [prospectorModalOpen, setProspectorModalOpen] = useState(false);
  const [prospectorNiche, setProspectorNiche] = useState('');
  const [prospectorCity, setProspectorCity] = useState('');
  const [prospectorLimit, setProspectorLimit] = useState(15);
  const [prospectorOnlyNoSite, setProspectorOnlyNoSite] = useState(false);
  const [isProspecting, setIsProspecting] = useState(false);
  const [prospectorError, setProspectorError] = useState('');
  const [prospectorSuccessMsg, setProspectorSuccessMsg] = useState('');

  // Handler de Prospecção no Google Maps
  const handleRunProspector = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prospectorNiche.trim() || !prospectorCity.trim()) {
      setProspectorError('Por favor, informe o nicho e a cidade desejada.');
      return;
    }

    setIsProspecting(true);
    setProspectorError('');
    setProspectorSuccessMsg('');

    try {
      const res = await fetch('/api/prospector', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nicho: prospectorNiche,
          cidade: prospectorCity,
          limite: prospectorLimit,
          semSite: prospectorOnlyNoSite,
          orgId: activeOrgId,
          clientExcludedPhones: leads.map((l) => l.phone).filter(Boolean),
          clientExcludedNames: leads.map((l) => l.name).filter(Boolean),
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Erro ao executar a prospecção no Google Maps.');
      }

      if (data.leads && data.leads.length > 0) {
        setLeads((prev) => {
          const existingIds = new Set(prev.map((l) => l.id));
          const existingPhones = new Set(
            prev.map((l) => (l.phone || '').replace(/\D/g, '').slice(-8)).filter((p) => p.length >= 8)
          );
          const newOnly = data.leads.filter((l: Lead) => {
            const p8 = (l.phone || '').replace(/\D/g, '').slice(-8);
            if (p8 && existingPhones.has(p8)) return false;
            return !existingIds.has(l.id);
          });
          return [...prev, ...newOnly];
        });

        // Persistir imediatamente no banco de dados na nuvem para nunca sumir
        fetch('/api/leads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orgId: activeOrgId, syncAll: data.leads }),
        }).catch(() => {});

        const msg = data.ignoredCount && data.ignoredCount > 0
          ? `✓ ${data.leads.length} novos leads minerados! (${data.ignoredCount} empresas já mineradas foram ignoradas).`
          : `✓ ${data.leads.length} novos leads minerados e adicionados ao Kanban com sucesso!`;

        setProspectorSuccessMsg(msg);
        setTimeout(() => {
          setProspectorModalOpen(false);
          setProspectorSuccessMsg('');
          setProspectorNiche('');
          setProspectorCity('');
        }, 2600);
      } else {
        setProspectorError('Nenhum resultado foi encontrado para os critérios informados.');
      }
    } catch (err: unknown) {
      setProspectorError(getErrorMessage(err, 'Falha na comunicação com o robô de prospecção.'));
    } finally {
      setIsProspecting(false);
    }
  };

  // Importador de Planilhas (CSV / JSON gerados pelo Prospector)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const chatMessagesEndRef = React.useRef<HTMLDivElement | null>(null);
  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        if (!text) return;

        // Se for JSON
        if (file.name.endsWith('.json')) {
          const parsed: unknown = JSON.parse(text);
          const rawList = Array.isArray(parsed)
            ? parsed.filter(isRecord)
            : isRecord(parsed) && Array.isArray(parsed.leads)
              ? parsed.leads.filter(isRecord)
              : [];
          const importedLeads: Lead[] = rawList.map((item: ImportedLeadRow, idx: number) => ({
            id: `lead-import-${Date.now()}-${idx}`,
            orgId: activeOrgId,
            name: importedText(item, ['Nome', 'name'], 'Empresa Importada'),
            phone: importedText(item, ['Telefone', 'phone'], 'N/A'),
            email: importedText(item, ['Email', 'email'], ''),
            status: 'novo',
            tags: ['Planilha', importedText(item, ['Categoria_Google', 'Nicho_Buscado'], 'Google Maps')],
            serviceInterest: importedText(item, ['Oferta_Recomendada', 'serviceInterest'], 'Hospedagem cPanel + Domínio'),
            lastMessage: importedText(item, ['Mensagem_Abordagem_WhatsApp', 'lastMessage'], 'Lead importado via planilha.'),
            lastMessageTime: 'Agora',
            aiPaused: false,
            unreadCount: 0,
            estimatedValue: 197,
            createdAt: 'Hoje',
            avatar: '',
          }));
          setLeads((prev) => [...prev, ...importedLeads]);
          alert(`✓ ${importedLeads.length} leads importados do arquivo com sucesso!`);
          return;
        }

        // Se for CSV
        const lines = text.split('\n').filter((l) => l.trim().length > 0);
        if (lines.length <= 1) return;

        const sep = lines[0].includes(';') ? ';' : ',';
        const headers = lines[0].split(sep).map((h) => h.trim().replace(/^"|"$/g, ''));

        const importedLeads: Lead[] = [];
        for (let i = 1; i < lines.length; i++) {
          const row = lines[i].split(sep).map((cell) => cell.trim().replace(/^"|"$/g, ''));
          if (row.length < 2) continue;

          const rowData: Record<string, string> = {};
          headers.forEach((h, idx) => {
            rowData[h] = row[idx] || '';
          });

          const name = rowData['Nome'] || rowData['name'] || row[0] || 'Empresa';
          const phone = rowData['Telefone'] || rowData['phone'] || row[1] || '';
          const copy = rowData['Mensagem_Abordagem_WhatsApp'] || rowData['copy'] || 'Lead importado do Google Maps.';
          const offer = rowData['Oferta_Recomendada'] || rowData['service'] || 'Hospedagem cPanel + Domínio';
          const cat = rowData['Categoria_Google'] || rowData['Nicho_Buscado'] || 'Google Maps';

          importedLeads.push({
            id: `lead-csv-${Date.now()}-${i}`,
            orgId: activeOrgId,
            name,
            phone,
            email: '',
            status: 'novo',
            tags: ['Google Maps', cat, 'Importado'],
            serviceInterest: offer,
            lastMessage: copy,
            lastMessageTime: 'Agora',
            aiPaused: false,
            unreadCount: 0,
            estimatedValue: 197,
            createdAt: 'Hoje',
            avatar: '',
          });
        }

        if (importedLeads.length > 0) {
          setLeads((prev) => [...prev, ...importedLeads]);
          alert(`✓ ${importedLeads.length} leads importados com sucesso para o seu CRM!`);
        }
      } catch (err: unknown) {
        alert('Erro ao importar planilha: ' + getErrorMessage(err, 'formato inválido'));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Organização Atual
  const handleTabChange = (tab: DashboardTab) => {
    if (tab === 'saas' && !(currentUser?.role === 'super_admin' && currentOrg.slug === 'alllogic')) {
      return;
    }
    setActiveTab(tab);
    setMobileSidebarOpen(false);
    if (tab === 'livechat') {
      const currentHasMsgs = selectedLeadId && Boolean(messages[selectedLeadId]?.length > 0);
      if (!currentHasMsgs) {
        const firstActive = orgLeads.find((l) => Boolean(messages[l.id] && messages[l.id].length > 0));
        if (firstActive) {
          setSelectedLeadId(firstActive.id);
        }
      }
    }
  };

  const toggleCobrancaRule = async (ruleId: string) => {
    const current = cobrancaRules.find((r) => r.id === ruleId);
    const nextActive = current ? !current.active : true;
    setCobrancaRules((prev) =>
      prev.map((r) => (r.id === ruleId ? { ...r, active: nextActive } : r))
    );
    await fetch('/api/cobranca/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: activeOrgId, action: 'toggle_rule', ruleId, active: nextActive }),
    }).catch(() => {});
  };

  const handleSendCobrancaTest = async () => {
    setSimLoading(true);
    setSimResult(null);
    try {
      const res = await fetch('/api/cobranca/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: activeOrgId,
          customerName: simName,
          customerPhone: simPhone,
          value: simValue,
          description: simDesc,
          stage: simStage,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSimResult({ success: true, text: data.feedback });
        const numericValue = parseFloat(simValue.replace(',', '.')) || 0;
        const logRes = await fetch('/api/cobranca/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orgId: activeOrgId,
            action: 'log_notification',
            customerName: simName,
            customerPhone: simPhone,
            paymentId: `cob_${Date.now()}`,
            value: numericValue,
            stage: simStage,
            status: data.delivered ? 'sent' : 'simulated',
          }),
        }).then((r) => r.json()).catch(() => null);
        if (logRes?.success && logRes.log) {
          setCobrancaLogs((prev) => [logRes.log, ...prev]);
        }
      } else {
        setSimResult({ success: false, text: data.error || 'Falha ao processar notificação' });
      }
    } catch (err: unknown) {
      setSimResult({ success: false, text: getErrorMessage(err, 'Erro de comunicação') });
    } finally {
      setSimLoading(false);
    }
  };

  const handleSendReputacaoSurvey = async () => {
    setRepSimLoading(true);
    setRepSimResult(null);
    try {
      const res = await fetch('/api/reputacao/survey', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: activeOrgId,
          customerName: repSimName,
          customerPhone: repSimPhone,
          serviceName: repSimService,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setRepSimResult({ success: true, text: data.feedback });
        const isPromoter = repSimRating >= 4;
        const fbRes = await fetch('/api/reputacao/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orgId: activeOrgId,
            action: 'add_feedback',
            customerName: repSimName,
            customerPhone: repSimPhone,
            rating: repSimRating,
            status: isPromoter ? 'publicado' : 'resolvido',
            comment: isPromoter
              ? 'Avaliação 5 estrelas compartilhada no Google Meu Negócio!'
              : 'Feedback recebido e direcionado para acolhimento interno.',
          }),
        }).then((r) => r.json()).catch(() => null);
        if (fbRes?.success && fbRes.feedback) {
          setReputacaoFeedbacks((prev) => [fbRes.feedback, ...prev]);
        }
      } else {
        setRepSimResult({ success: false, text: data.error || 'Falha ao enviar pesquisa' });
      }
    } catch (err: unknown) {
      setRepSimResult({ success: false, text: getErrorMessage(err, 'Erro de conexão') });
    } finally {
      setRepSimLoading(false);
    }
  };

  const handleGenerateAiReply = async () => {
    setAiReplyLoading(true);
    try {
      const res = await fetch('/api/reputacao/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: activeOrgId,
          authorName: reviewAuthor,
          rating: reviewRating,
          comment: reviewComment,
          serviceName: repSimService,
        }),
      });
      const data = await res.json();
      if (res.ok && data.reply) {
        setAiGeneratedReply(data.reply);
      }
    } catch (error: unknown) {
      console.error(error);
    } finally {
      setAiReplyLoading(false);
    }
  };

  const currentOrg = organizations.find((o) => o.id === activeOrgId) || organizations[0];
  const isOrgMatch = (itemOrgId?: string) => {
    if (!itemOrgId) return currentOrg.slug === 'alllogic';
    if (itemOrgId === activeOrgId) return true;
    if (
      currentOrg.slug === 'alllogic' &&
      (itemOrgId === 'a0000000-0000-0000-0000-000000000001' || itemOrgId === 'org-alllogic')
    ) {
      return true;
    }
    return false;
  };

  const orgLeads = leads.filter((l) => isOrgMatch(l.orgId));
  const orgAppointments = appointments.filter((a) => isOrgMatch(a.orgId));
  const orgServices = services.filter((s) => isOrgMatch(s.orgId));
  const orgDocs = knowledgeDocs.filter((d) => isOrgMatch(d.orgId));

  // Filtro de Busca em Tempo Real no Funil Kanban
  const filteredLeads = orgLeads.filter((l) => {
    if (!kanbanSearch.trim()) return true;
    const q = kanbanSearch.toLowerCase();
    if (!workspaceReady || workspaceError) {
      return (
        <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#070B14', color: '#E2E8F0', padding: '24px' }}>
          <div role={workspaceError ? 'alert' : 'status'} style={{ maxWidth: '420px', textAlign: 'center' }}>
            <p>{workspaceError || 'Carregando seu workspace...'}</p>
            {workspaceError && (
              <button onClick={handleLogout} style={{ color: '#67E8F9', textDecoration: 'underline' }}>
                Sair e entrar novamente
              </button>
            )}
          </div>
        </main>
      );
    }

    return (
      (l.name && l.name.toLowerCase().includes(q)) ||
      (l.phone && l.phone.toLowerCase().includes(q)) ||
      (l.email && l.email.toLowerCase().includes(q)) ||
      (l.serviceInterest && l.serviceInterest.toLowerCase().includes(q)) ||
      (l.tags && l.tags.some((t) => t.toLowerCase().includes(q)))
    );
  });

  // Excluir Lead Individual
  const handleDeleteLead = (leadId: string, leadName: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (confirm(`Deseja realmente excluir o lead "${leadName}" do funil?`)) {
      setLeads((prev) => prev.filter((l) => l.id !== leadId));
      if (selectedLeadDetails?.id === leadId) {
        setSelectedLeadDetails(null);
      }
      if (selectedLeadId === leadId) {
        setSelectedLeadId('');
      }
      fetch(`/api/leads?id=${leadId}&orgId=${encodeURIComponent(activeOrgId)}`, { method: 'DELETE' }).catch(() => {});
    }
  };

  // Limpar Funil Completo (Zerar para começar do zero)
  const handleClearFunnel = () => {
    if (orgLeads.length === 0) return;
    if (confirm(`Atenção: Deseja realmente excluir todos os ${orgLeads.length} leads do funil para recomeçar do zero?`)) {
      setLeads((prev) => prev.filter((l) => l.orgId !== activeOrgId));
      setSelectedLeadDetails(null);
      setSelectedLeadId('');
      if (typeof window !== 'undefined') {
        localStorage.removeItem('agillex_hub_leads_prod');
      }
    }
  };

  // Exportar Leads para CSV
  const handleExportCSV = () => {
    if (orgLeads.length === 0) {
      alert('Nenhum lead no funil para exportar.');
      return;
    }
    const headers = ['ID', 'Nome', 'Telefone', 'Email', 'Serviço de Interesse', 'Status', 'Valor Estimado', 'Criado Em', 'Tags'];
    const rows = orgLeads.map((l) => [
      l.id,
      `"${(l.name || '').replace(/"/g, '""')}"`,
      `"${l.phone || ''}"`,
      `"${l.email || ''}"`,
      `"${(l.serviceInterest || '').replace(/"/g, '""')}"`,
      `"${l.status || ''}"`,
      l.estimatedValue || 0,
      `"${l.createdAt || ''}"`,
      `"${(l.tags || []).join(', ')}"`,
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `leads_alllogic_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Abrir Detalhes do Lead preparando modo edição
  const handleOpenLeadDetails = (lead: Lead) => {
    setSelectedLeadDetails(lead);
    setIsEditingLead(false);
    setEditLeadName(lead.name || '');
    setEditLeadPhone(lead.phone || '');
    setEditLeadWhatsapp(lead.whatsapp || '');
    setEditLeadEmail(lead.email || '');
    setEditLeadService(lead.serviceInterest || '');
    setEditLeadValue(lead.estimatedValue ? String(lead.estimatedValue) : '');
    setEditLeadMessage(lead.lastMessage || '');
  };

  // Salvar Edição do Lead
  const handleSaveLeadEdit = () => {
    if (!selectedLeadDetails) return;
    const parsedValue = editLeadValue.trim() ? parseFloat(editLeadValue.replace(/[^\d.,]/g, '').replace(',', '.')) : undefined;
    const updated: Lead = {
      ...selectedLeadDetails,
      name: editLeadName.trim() || selectedLeadDetails.name,
      phone: editLeadPhone.trim() || selectedLeadDetails.phone,
      whatsapp: editLeadWhatsapp.trim() || undefined,
      email: editLeadEmail.trim() || undefined,
      serviceInterest: editLeadService.trim() || selectedLeadDetails.serviceInterest,
      estimatedValue: !isNaN(Number(parsedValue)) ? Number(parsedValue) : selectedLeadDetails.estimatedValue,
      lastMessage: editLeadMessage.trim() ? editLeadMessage : selectedLeadDetails.lastMessage,
    };
    setLeads((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
    setSelectedLeadDetails(updated);
    setIsEditingLead(false);
    fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: activeOrgId, lead: updated }),
    }).catch(() => {});
  };

  // Ativação / Desativação de Módulos (Sincronizado com backend e período de teste)
  const handleToggleModule = async (moduleId: 'agenda' | 'atendimento' | 'crm' | 'cobranca' | 'reputacao' | 'ged') => {
    if (!activeOrgId) return;
    const currentStatus = Boolean(currentOrg.modules?.[moduleId]);
    const targetStatus = !currentStatus;

    // Atualização otimista na interface
    setOrganizations((prev) =>
      prev.map((org) => {
        if (org.id === activeOrgId) {
          const updatedModules = {
            ...org.modules,
            [moduleId]: targetStatus,
            ...(moduleId === 'atendimento' && targetStatus ? { crm: true } : {}),
          };
          return { ...org, modules: updatedModules };
        }
        return org;
      })
    );

    try {
      const res = await fetch('/api/organizations/modules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: activeOrgId,
          module: moduleId,
          enabled: targetStatus,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Não foi possível atualizar o módulo.');
        // Reverte se houver erro
        setOrganizations((prev) =>
          prev.map((org) => {
            if (org.id === activeOrgId) {
              return { ...org, modules: { ...org.modules, [moduleId]: currentStatus } };
            }
            return org;
          })
        );
      }
    } catch (err) {
      console.error('Falha ao sincronizar módulo:', err);
    }
  };

  // Função para calcular o momento de atividade mais recente de um lead
  const getLeadRecencyTime = (l: Lead) => {
    if (l.lastMessageAt) {
      const t = new Date(l.lastMessageAt).getTime();
      if (!isNaN(t) && t > 0) return t;
    }
    if (l.createdAt) {
      const t = new Date(l.createdAt).getTime();
      if (!isNaN(t) && t > 0) return t;
    }
    return 0;
  };

  // Conversas ativas no WhatsApp:
  // As conversas mais antigas no topo e as MAIS RECENTES (novas) EM BAIXO
  const activeChatLeads = orgLeads
    .filter((lead) => {
      const hasMessages = Boolean(messages[lead.id] && messages[lead.id].length > 0);
      const isExplicitDraft = lead.id === selectedLeadId && activeTab === 'livechat' && Boolean(selectedLeadId);
      return hasMessages || isExplicitDraft;
    })
    .sort((a, b) => {
      const aHasMsgs = Boolean(messages[a.id] && messages[a.id].length > 0);
      const bHasMsgs = Boolean(messages[b.id] && messages[b.id].length > 0);
      // Rascunho sem mensagens iniciado agora fica no fim absoluto (em baixo)
      if (aHasMsgs && !bHasMsgs) return -1;
      if (!aHasMsgs && bHasMsgs) return 1;

      const timeA = getLeadRecencyTime(a);
      const timeB = getLeadRecencyTime(b);
      if (timeA !== timeB) {
        return timeA - timeB; // Mais antigas no topo, mais recentes (novas) em baixo
      }
      return a.id.localeCompare(b.id);
    });

  const selectedLead =
    orgLeads.find((l) => l.id === selectedLeadId) ||
    activeChatLeads[activeChatLeads.length - 1] ||
    activeChatLeads[0] ||
    orgLeads[0] ||
    null;

  const currentLeadMessages = selectedLead ? (messages[selectedLead.id] || []) : [];

  // Alternar pausa da IA para um lead (Human Handoff)
  const toggleAiForLead = (leadId: string) => {
    setLeads((prev) =>
      prev.map((l) => (l.id === leadId ? { ...l, aiPaused: !l.aiPaused } : l))
    );
  };

  // Mover lead de status no Kanban
  const moveLeadStatus = (leadId: string, newStatus: LeadStatus) => {
    const nowIso = new Date().toISOString();
    setLeads((prev) => {
      const nextLeads = prev.map((l) => (l.id === leadId ? { ...l, status: newStatus, lastMessageAt: nowIso } : l));
      const target = nextLeads.find((l) => l.id === leadId);
      if (target) {
        fetch('/api/leads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orgId: activeOrgId, lead: target }),
        }).catch(() => {});
      }
      return nextLeads;
    });
  };

  // Gerar link direto para o WhatsApp Web (evita popup do xdg-open e tela intermediária de download)
  const getWhatsAppWebUrl = (phone?: string, text?: string) => {
    const raw = (phone || '').replace(/\D/g, '');
    const cleanPhone = raw.startsWith('55') ? raw : '55' + raw;
    return `https://web.whatsapp.com/send?phone=${cleanPhone}${text ? `&text=${encodeURIComponent(text)}` : ''}`;
  };

  // Disparar início de contato via WhatsApp e registrar a abordagem no Live Chat
  const handleInitiateWhatsAppContact = (targetLead: Lead) => {
    if (!targetLead) return;
    const leadMsgs = messages[targetLead.id] || [];
    if (targetLead.lastMessage && leadMsgs.length === 0) {
      const newMsgId = createMessageId();
      const timestamp = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const newMsg: ChatMessage = {
        id: newMsgId,
        leadId: targetLead.id,
        sender: 'human',
        content: targetLead.lastMessage,
        timestamp,
        status: 'delivered',
        type: 'text',
      };

      const nowIso = new Date().toISOString();
      setMessages((prev) => ({
        ...prev,
        [targetLead.id]: [newMsg],
      }));

      setLeads((prev) =>
        prev.map((l) =>
          l.id === targetLead.id
            ? {
                ...l,
                status: l.status === 'novo' ? 'em_atendimento' : l.status,
                lastMessageAt: nowIso,
              }
            : l
        )
      );

      fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId: activeOrgId, message: newMsg }),
      }).catch(() => {});
    }
  };

  // Enviar Mensagem no Live Chat
  const handleSendMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!chatInput.trim() || !selectedLead) return;

    const userText = chatInput.trim();
    const newMsgId = createMessageId();
    const timestamp = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

    const newMsg: ChatMessage = {
      id: newMsgId,
      leadId: selectedLead.id,
      sender: 'human',
      content: userText,
      timestamp,
      status: 'sent',
    };

    const nowIso = new Date().toISOString();
    setMessages((prev) => ({
      ...prev,
      [selectedLead.id]: [...(prev[selectedLead.id] || []), newMsg],
    }));

    setLeads((prev) =>
      prev.map((l) =>
        l.id === selectedLead.id
          ? {
              ...l,
              status: l.status === 'novo' ? 'em_atendimento' : l.status,
              lastMessage: userText,
              lastMessageTime: timestamp,
              lastMessageAt: nowIso,
            }
          : l
      )
    );

    setChatInput('');

    // Persistir mensagem enviada no PostgreSQL
    fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orgId: activeOrgId, message: newMsg }),
    }).catch(() => {});

    // Se a mensagem foi do lead e a IA estiver ativa, simular resposta inteligente da IA
    if (!selectedLead.aiPaused) {
      setIsAiThinking(true);
      setTimeout(() => {
        let aiReplyText = '';
        let shouldBook = false;

        const lower = userText.toLowerCase();
        if (lower.includes('horário') || lower.includes('amanhã') || lower.includes('agendar') || lower.includes('marcar') || lower.includes('quero')) {
          aiReplyText = `Perfeito, ${selectedLead.name.split(' ')[0]}! Reservei o horário para você com sucesso. Nosso time já confirmou e o agendamento foi sincronizado com a agenda! ✅ Te enviamos um lembrete 1h antes.`;
          shouldBook = true;
        } else if (lower.includes('preço') || lower.includes('valor') || lower.includes('quanto')) {
          const sampleService = orgServices[0]?.name || 'Nossos serviços';
          const samplePrice = orgServices[0]?.price || 350;
          aiReplyText = `O investimento para ${sampleService} é a partir de R$ ${samplePrice}. Trabalhamos com atendimento personalizado. Gostaria de verificar os horários livres desta semana?`;
        } else {
          aiReplyText = `Entendido, ${selectedLead.name.split(' ')[0]}! Como posso te ajudar a avançar com isso hoje? Temos opções para hoje à tarde ou amanhã pela manhã.`;
        }

        const aiMsg: ChatMessage = {
          id: 'ai-' + Date.now(),
          leadId: selectedLead.id,
          sender: 'ai',
          content: aiReplyText,
          timestamp: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          status: 'read',
          type: shouldBook ? 'appointment_booked' : 'text',
        };

        const nowIso = new Date().toISOString();
        setMessages((prev) => ({
          ...prev,
          [selectedLead.id]: [...(prev[selectedLead.id] || []), aiMsg],
        }));

        setLeads((prev) =>
          prev.map((l) =>
            l.id === selectedLead.id
              ? {
                  ...l,
                  lastMessage: aiReplyText,
                  lastMessageTime: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
                  lastMessageAt: nowIso,
                }
              : l
          )
        );

        setIsAiThinking(false);

        // Se marcou horário, atualizar o status no Kanban para 'agendado' e criar o agendamento
        if (shouldBook) {
          moveLeadStatus(selectedLead.id, 'agendado');
          const newApt: Appointment = {
            id: 'apt-' + Date.now(),
            orgId: activeOrgId,
            leadId: selectedLead.id,
            leadName: selectedLead.name,
            serviceName: selectedLead.serviceInterest || 'Consulta / Atendimento',
            date: '2026-10-14',
            time: '16:30',
            durationMinutes: 45,
            status: 'confirmed',
            googleSynced: true,
          };
          setAppointments((prev) => [newApt, ...prev]);
        }
      }, 1200);
    }
  };

  // Conexão real de WhatsApp via Evolution API (/api/whatsapp/instance)
  const handleRefreshQr = async () => {
    if (!activeOrgId) return;
    setQrCodeRefreshing(true);
    try {
      const res = await fetch('/api/whatsapp/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId: activeOrgId, action: 'connect' }),
      });
      const data = await res.json();
      setEvoStatus(data);
    } catch {
      // erro de rede silencioso; estado anterior preservado
    } finally {
      setQrCodeRefreshing(false);
    }
  };

  const handleDisconnectWhatsapp = async () => {
    if (!activeOrgId || !confirm('Deseja desconectar esta instância WhatsApp?')) return;
    setQrCodeRefreshing(true);
    try {
      const res = await fetch('/api/whatsapp/instance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId: activeOrgId, action: 'disconnect' }),
      });
      const data = await res.json();
      if (data?.success) {
        setEvoStatus((prev) => (prev ? { ...prev, state: 'close', qrCodeBase64: null } : prev));
      }
    } finally {
      setQrCodeRefreshing(false);
    }
  };

  useEffect(() => {
    if (!activeOrgId || activeTab !== 'livechat' || atendeSubTab !== 'whatsapp') return;
    const poll = () => {
      fetch(`/api/whatsapp/instance?orgId=${encodeURIComponent(activeOrgId)}`)
        .then((r) => r.json())
        .then((d) => {
          if (d?.success) {
            setEvoStatus((prev) => ({ ...d, qrCodeBase64: d.state === 'open' ? null : (prev?.qrCodeBase64 ?? null) }));
          }
        })
        .catch(() => {});
    };
    const timer = setInterval(poll, 5000);
    return () => clearInterval(timer);
  }, [activeOrgId, activeTab, atendeSubTab]);

  const handleCreateAsaasSubaccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId) return;
    setSubAccLoading(true);
    try {
      const res = await fetch('/api/cobranca/subaccount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: activeOrgId,
          mode: 'create_subaccount',
          name: subAccName || currentOrg.name,
          email: subAccEmail,
          cpfCnpj: subAccDoc,
          mobilePhone: subAccPhone,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setCobrancaSubaccount(data.subaccount);
        alert('Subconta Asaas ativada e webhook configurado!');
      } else {
        alert(data?.error || 'Não foi possível criar subconta Asaas.');
      }
    } finally {
      setSubAccLoading(false);
    }
  };

  const handleCreateCobrancaInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrgId) return;
    setInvCreating(true);
    try {
      const res = await fetch('/api/cobranca/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgId: activeOrgId,
          customerName: invCustomerName,
          customerPhone: invCustomerPhone,
          customerCpfCnpj: invCustomerDoc,
          description: invDescription,
          amount: parseFloat(invAmount.replace(',', '.')),
          dueDate: invDueDate,
          billingType: 'PIX',
          sendWhatsApp: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success && data.invoice) {
        setCobrancaInvoices((prev) => [data.invoice, ...prev]);
        setCobrancaMetrics((prev) => ({ ...prev, monitoredCount: prev.monitoredCount + 1 }));
        setInvCustomerName('');
        setInvCustomerPhone('');
        setInvCustomerDoc('');
        setInvDescription('');
        setInvAmount('');
        alert(data.whatsappDelivered ? 'Cobrança Pix criada no Asaas e enviada no WhatsApp!' : 'Cobrança Pix criada no Asaas com sucesso!');
      } else {
        alert(data?.error || 'Falha ao gerar cobrança Pix.');
      }
    } finally {
      setInvCreating(false);
    }
  };

  // KPIs calculados
  const totalLeadsCount = orgLeads.length;
  const scheduledCount = orgLeads.filter((l) => l.status === 'agendado').length;
  const inAiChatCount = orgLeads.filter((l) => l.status === 'em_atendimento').length;
  const followupCount = orgLeads.filter((l) => l.status === 'aguardando_followup').length;

  const isPartnerOrSuperAdmin =
    (currentUser?.role === 'super_admin' && currentOrg.slug === 'alllogic') ||
    currentUser?.role === 'agency_admin';

  const isSubClient = Boolean(currentOrg.parentPartnerId);
  const isWhiteLabelAccount = isSubClient || currentUser?.role === 'agency_admin';
  const effectiveBrandName =
    currentOrg.branding?.brandName && currentOrg.branding.brandName !== 'Agillex'
      ? currentOrg.branding.brandName
      : currentOrg.name;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isWhiteLabelAccount) {
      document.title = `${effectiveBrandName} | Painel Operacional`;
      window.dispatchEvent(
        new CustomEvent('alllogic-wl-branding', {
          detail: {
            brandName: effectiveBrandName,
            brandSubtitle: currentOrg.branding?.brandSubtitle || 'Plataforma Operacional',
            logoUrl: currentOrg.branding?.logoUrl || '',
            primaryColor: currentOrg.branding?.primaryColor || '#1F6FFF',
          },
        })
      );
    } else {
      document.title = 'Agillex Hub | Engenharia de Soluções Digitais & Atendimento IA';
      window.dispatchEvent(new CustomEvent('alllogic-wl-branding', { detail: null }));
    }
  }, [isWhiteLabelAccount, effectiveBrandName, currentOrg.branding?.brandSubtitle, currentOrg.branding?.logoUrl, currentOrg.branding?.primaryColor]);

  const managedOrgs =
    currentUser?.role === 'super_admin'
      ? organizations.filter((o) => o.slug !== 'alllogic')
      : organizations.filter((o) => o.parentPartnerId === currentOrg.id);

  const totalMrr = managedOrgs.reduce(
    (acc, o) => acc + Math.round((o.monthlyPriceCents || 0) / 100),
    0
  );

  const [wlBrandName, setWlBrandName] = useState(currentOrg.branding?.brandName || 'Agillex');
  const [wlBrandSubtitle, setWlBrandSubtitle] = useState(currentOrg.branding?.brandSubtitle || 'Ecossistema');
  const [wlLogoUrl, setWlLogoUrl] = useState(currentOrg.branding?.logoUrl || '');
  const [wlPrimaryColor, setWlPrimaryColor] = useState(currentOrg.branding?.primaryColor || '#1F6FFF');
  const [wlCustomDomain, setWlCustomDomain] = useState(currentOrg.branding?.customDomain || '');
  const [wlSaving, setWlSaving] = useState(false);
  const [wlSavedMsg, setWlSavedMsg] = useState('');
  const [partnerInvoices, setPartnerInvoices] = useState<Array<{
    id: string;
    reference_month: string;
    active_clients_count: number;
    discount_percent: number;
    gross_cents: number;
    discount_cents: number;
    net_cents: number;
    invoice_url: string | null;
    bank_slip_url: string | null;
    status: string;
    created_at: string;
  }>>([]);
  const [partnerBillingLoading, setPartnerBillingLoading] = useState(false);
  const [partnerBillingMsg, setPartnerBillingMsg] = useState('');
  const [subClientModalOpen, setSubClientModalOpen] = useState(false);
  const [subClientName, setSubClientName] = useState('');
  const [subClientEmail, setSubClientEmail] = useState('');
  const [subClientPlan, setSubClientPlan] = useState('Agillex Hub Pro');
  const [subClientPrice, setSubClientPrice] = useState('249.90');
  const [subClientSaving, setSubClientSaving] = useState(false);
  const [subClientError, setSubClientError] = useState('');
  const [subClientCreds, setSubClientCreds] = useState<{ email: string; temporaryPassword: string; loginUrl: string } | null>(null);

  useEffect(() => {
    if (activeTab !== 'saas' || !isPartnerOrSuperAdmin || !activeOrgId || activeOrgId === 'org-alllogic') return;
    fetch(`/api/partner/billing?orgId=${encodeURIComponent(activeOrgId)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.invoices)) setPartnerInvoices(d.invoices);
      })
      .catch(() => {});
  }, [activeTab, isPartnerOrSuperAdmin, activeOrgId]);

  useEffect(() => {
    setWlBrandName(currentOrg.branding?.brandName || 'Agillex');
    setWlBrandSubtitle(currentOrg.branding?.brandSubtitle || 'Ecossistema');
    setWlLogoUrl(currentOrg.branding?.logoUrl || '');
    setWlPrimaryColor(currentOrg.branding?.primaryColor || '#1F6FFF');
    setWlCustomDomain(currentOrg.branding?.customDomain || '');
  }, [currentOrg.id, currentOrg.branding?.brandName, currentOrg.branding?.brandSubtitle, currentOrg.branding?.logoUrl, currentOrg.branding?.primaryColor, currentOrg.branding?.customDomain]);

  return (
    <div className="app-layout">
      {/* Backdrop overlay para fechar sidebar no mobile */}
      {mobileSidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* 1. SIDEBAR LATERAL NAVEGAÇÃO */}
      <aside className={`app-sidebar ${mobileSidebarOpen ? 'sidebar-open' : ''}`}>
        {/* Logo & Marca da Plataforma */}
        <div style={{ padding: '20px 18px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '12px',
                background: currentOrg.branding?.logoUrl
                  ? '#0F172A'
                  : `linear-gradient(135deg, ${currentOrg.branding?.primaryColor || '#1F6FFF'} 0%, #00F5D4 100%)`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 0 20px rgba(0, 245, 212, 0.35)',
                flexShrink: 0,
                overflow: 'hidden',
              }}
            >
              {currentOrg.branding?.logoUrl ? (
                <img src={currentOrg.branding.logoUrl} alt={currentOrg.branding.brandName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <Bot size={22} color="#060B18" strokeWidth={2.4} />
              )}
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: '1.16rem', letterSpacing: '-0.02em', color: '#fff', display: 'flex', alignItems: 'center', gap: '6px' }}>
                {currentOrg.branding?.brandName && currentOrg.branding.brandName !== 'Agillex'
                  ? currentOrg.branding.brandName
                  : 'Agillex Hub'}{' '}
                <span style={{ fontSize: '0.64rem', background: 'rgba(0, 245, 212, 0.15)', color: '#00F5D4', padding: '1px 6px', borderRadius: '4px', border: '1px solid rgba(0, 245, 212, 0.3)', fontWeight: 700 }}>PRO</span>
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                {currentOrg.branding?.brandSubtitle && currentOrg.branding.brandSubtitle !== 'Ecossistema'
                  ? currentOrg.branding.brandSubtitle
                  : 'Engenharia de Soluções Digitais'}
              </div>
            </div>
          </div>
          <button
            className="sidebar-close-btn"
            onClick={() => setMobileSidebarOpen(false)}
            title="Fechar menu"
            aria-label="Fechar menu"
          >
            <X size={18} />
          </button>
        </div>

        {/* IDENTIFICAÇÃO DA EMPRESA / WORKSPACE */}
        <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 600, marginBottom: '6px', letterSpacing: '0.05em' }}>
            Empresa
          </div>
          {(currentUser?.role === 'super_admin' || currentUser?.role === 'agency_admin') && organizations.length > 1 ? (
            <div style={{ position: 'relative' }}>
              <button
                onClick={() => setOrgDropdownOpen(!orgDropdownOpen)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: '#1E293B',
                  border: '1px solid #334155',
                  color: '#F8FAFC',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                  <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: currentOrg.logoColor, flexShrink: 0 }} />
                  <span style={{ fontSize: '0.85rem', fontWeight: 600, color: '#F8FAFC', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {currentOrg.name}
                  </span>
                </div>
                <ChevronDown size={15} color="#94A3B8" />
              </button>
              {workspaceError && (
                <div role="alert" style={{ color: '#FCA5A5', fontSize: '0.72rem', marginTop: '6px' }}>
                  {workspaceError}
                </div>
              )}

              {/* Menu Dropdown de Workspaces para Super Admin */}
              {orgDropdownOpen && (
                <div
                  style={{
                    position: 'absolute',
                    top: '110%',
                    left: 0,
                    right: 0,
                    backgroundColor: '#0F172A',
                    border: '1px solid #334155',
                    borderRadius: '10px',
                    boxShadow: '0 12px 30px rgba(0, 0, 0, 0.7), 0 0 15px rgba(31, 111, 255, 0.15)',
                    zIndex: 100,
                    overflow: 'hidden',
                    padding: '6px',
                  }}
                >
                  <div style={{ fontSize: '0.64rem', textTransform: 'uppercase', color: '#94A3B8', fontWeight: 700, padding: '4px 8px 6px', letterSpacing: '0.05em' }}>
                    Workspaces Disponíveis
                  </div>
                  {organizations.map((org) => {
                    const isSelected = org.id === activeOrgId;
                    return (
                      <button
                        key={org.id}
                        type="button"
                        onClick={() => {
                          setActiveOrgId(org.id);
                          const targetTab = (org.modules?.agenda && !org.modules?.crm && !org.modules?.atendimento)
                            ? 'agenda'
                            : getWorkspaceTab(activeTab, org);
                          setActiveTab(targetTab);
                          const workspaceLeads = leads.filter((lead) => (
                            lead.orgId === org.id
                            || (
                              org.slug === 'alllogic'
                              && (lead.orgId === 'org-alllogic' || lead.orgId === 'a0000000-0000-0000-0000-000000000001')
                            )
                          ));
                          const firstActiveLead = workspaceLeads.find((lead) => messages[lead.id]?.length > 0);
                          setSelectedLeadId(firstActiveLead?.id || workspaceLeads[0]?.id || '');
                          setOrgDropdownOpen(false);
                          router.push(`/${org.slug}`);
                        }}
                        style={{
                          width: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '9px 10px',
                          borderRadius: '6px',
                          border: 'none',
                          cursor: 'pointer',
                          backgroundColor: isSelected ? 'rgba(37, 99, 235, 0.3)' : 'transparent',
                          color: isSelected ? '#FFFFFF' : '#E2E8F0',
                          fontSize: '0.82rem',
                          fontWeight: isSelected ? 700 : 500,
                          textAlign: 'left',
                          transition: 'background-color 0.15s ease',
                        }}
                        onMouseEnter={(e) => {
                          if (!isSelected) e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
                        }}
                        onMouseLeave={(e) => {
                          if (!isSelected) e.currentTarget.style.backgroundColor = 'transparent';
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                          <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: org.logoColor || '#38BDF8', flexShrink: 0 }} />
                          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {org.name}
                          </span>
                        </div>
                        {isSelected && <Check size={14} color="#10B981" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* Visualização estática para o cliente: sem dropdown nem chevron */
            <div
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '9px 12px',
                borderRadius: '8px',
                backgroundColor: '#1E293B',
                border: '1px solid #334155',
                color: '#F8FAFC',
              }}
            >
              <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: currentOrg.logoColor || '#38BDF8', flexShrink: 0 }} />
              <span style={{ fontSize: '0.85rem', fontWeight: 600, color: '#F8FAFC', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {currentOrg.name}
              </span>
            </div>
          )}
        </div>

        {/* Links de Navegação Modular (Layout limpo e direto) */}
        <nav style={{ padding: '14px 12px', flex: 1, display: 'flex', flexDirection: 'column', gap: '14px', overflowY: 'auto' }}>
          {/* GRUPO 1: OPERAÇÃO DIÁRIA */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <div style={{ fontSize: '0.66rem', textTransform: 'uppercase', color: '#94A3B8', fontWeight: 700, padding: '0 10px 4px', letterSpacing: '0.06em' }}>
              Operação
            </div>

            {currentOrg.modules?.crm && (
              <button
                onClick={() => handleTabChange('overview')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: activeTab === 'overview' ? 'rgba(31, 111, 255, 0.16)' : 'transparent',
                  color: activeTab === 'overview' ? '#60A5FA' : 'var(--text-secondary)',
                  fontWeight: activeTab === 'overview' ? 600 : 400,
                  border: activeTab === 'overview' ? '1px solid rgba(31, 111, 255, 0.35)' : '1px solid transparent',
                }}
              >
                <LayoutDashboard size={17} />
                <span style={{ fontSize: '0.86rem' }}>Visão Geral</span>
              </button>
            )}

            {currentOrg.modules?.agenda && (
              <button
                onClick={() => handleTabChange('agenda')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: activeTab === 'agenda' ? 'rgba(59, 130, 246, 0.16)' : 'transparent',
                  color: activeTab === 'agenda' ? '#60A5FA' : 'var(--text-secondary)',
                  fontWeight: activeTab === 'agenda' ? 600 : 400,
                  border: activeTab === 'agenda' ? '1px solid rgba(59, 130, 246, 0.35)' : '1px solid transparent',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <Calendar size={17} />
                  <span style={{ fontSize: '0.86rem' }}>{isWhiteLabelAccount ? 'Agenda' : 'Agillex Agenda'}</span>
                </div>
                <span style={{ fontSize: '0.72rem', background: 'rgba(59, 130, 246, 0.2)', color: '#93C5FD', padding: '1px 6px', borderRadius: '99px', fontWeight: 600 }}>
                  {orgAppointments.length}
                </span>
              </button>
            )}

            {currentOrg.modules?.atendimento && (
              <button
                onClick={() => handleTabChange('livechat')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: activeTab === 'livechat' ? 'rgba(31, 111, 255, 0.16)' : 'transparent',
                  color: activeTab === 'livechat' ? '#60A5FA' : 'var(--text-secondary)',
                  fontWeight: activeTab === 'livechat' ? 600 : 400,
                  border: activeTab === 'livechat' ? '1px solid rgba(31, 111, 255, 0.35)' : '1px solid transparent',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <MessageSquare size={17} />
                  <span style={{ fontSize: '0.86rem' }}>{isWhiteLabelAccount ? 'Atendimento IA' : 'Agillex Atende'}</span>
                </div>
                <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: '#10B981' }} />
              </button>
            )}

            {currentOrg.modules?.crm && (
              <button
                onClick={() => handleTabChange('kanban')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: activeTab === 'kanban' ? 'rgba(31, 111, 255, 0.16)' : 'transparent',
                  color: activeTab === 'kanban' ? '#60A5FA' : 'var(--text-secondary)',
                  fontWeight: activeTab === 'kanban' ? 600 : 400,
                  border: activeTab === 'kanban' ? '1px solid rgba(31, 111, 255, 0.35)' : '1px solid transparent',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <Kanban size={17} />
                  <span style={{ fontSize: '0.86rem' }}>{isWhiteLabelAccount ? 'Funil CRM' : 'Agillex Hub'}</span>
                </div>
                <span style={{ fontSize: '0.72rem', background: 'rgba(31, 111, 255, 0.2)', color: '#93C5FD', padding: '1px 6px', borderRadius: '99px', fontWeight: 600 }}>
                  {orgLeads.length}
                </span>
              </button>
            )}

            {currentOrg.modules?.cobranca && (
              <button
                onClick={() => handleTabChange('cobranca')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: activeTab === 'cobranca' ? 'rgba(16, 185, 129, 0.16)' : 'transparent',
                  color: activeTab === 'cobranca' ? '#34D399' : 'var(--text-secondary)',
                  fontWeight: activeTab === 'cobranca' ? 600 : 400,
                  border: activeTab === 'cobranca' ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid transparent',
                }}
              >
                <Receipt size={17} />
                <span style={{ fontSize: '0.86rem' }}>{isWhiteLabelAccount ? 'Cobrança' : 'Agillex Cobrança'}</span>
              </button>
            )}

            {currentOrg.modules?.reputacao && (
              <button
                onClick={() => handleTabChange('reputacao')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: activeTab === 'reputacao' ? 'rgba(245, 158, 11, 0.16)' : 'transparent',
                  color: activeTab === 'reputacao' ? '#FBBF24' : 'var(--text-secondary)',
                  fontWeight: activeTab === 'reputacao' ? 600 : 400,
                  border: activeTab === 'reputacao' ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid transparent',
                }}
              >
                <Star size={17} />
                <span style={{ fontSize: '0.86rem' }}>{isWhiteLabelAccount ? 'Reputação' : 'Agillex Reputação'}</span>
              </button>
            )}

            {currentOrg.modules?.ged && (
              <button
                onClick={() => handleTabChange('ged')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: activeTab === 'ged' ? 'rgba(56, 189, 248, 0.16)' : 'transparent',
                  color: activeTab === 'ged' ? '#38BDF8' : 'var(--text-secondary)',
                  fontWeight: activeTab === 'ged' ? 600 : 400,
                  border: activeTab === 'ged' ? '1px solid rgba(56, 189, 248, 0.35)' : '1px solid transparent',
                }}
              >
                <FolderOpen size={17} />
                <span style={{ fontSize: '0.86rem' }}>{isWhiteLabelAccount ? 'Documentos GED' : 'Agillex GED'}</span>
              </button>
            )}
          </div>

          {/* GRUPO 2: AUTOMAÇÃO & CANAL */}
          {currentOrg.modules?.atendimento && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <div style={{ fontSize: '0.66rem', textTransform: 'uppercase', color: '#94A3B8', fontWeight: 700, padding: '0 10px 4px', letterSpacing: '0.06em' }}>
                Automação & Canal
              </div>

              <button
                onClick={() => handleTabChange('ai_brain')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: activeTab === 'ai_brain' ? 'rgba(31, 111, 255, 0.16)' : 'transparent',
                  color: activeTab === 'ai_brain' ? '#60A5FA' : 'var(--text-secondary)',
                  fontWeight: activeTab === 'ai_brain' ? 600 : 400,
                  border: activeTab === 'ai_brain' ? '1px solid rgba(31, 111, 255, 0.35)' : '1px solid transparent',
                }}
              >
                <Bot size={17} />
                <span style={{ fontSize: '0.86rem' }}>Cérebro IA & RAG</span>
              </button>
            </div>
          )}

          {/* GRUPO 3: CONTA & PLANO */}
          <div style={{ marginTop: 'auto', paddingTop: '10px', borderTop: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {!isSubClient && (
            <button
              onClick={() => {
                setMobileSidebarOpen(false);
                setModuleModalOpen(true);
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 12px',
                borderRadius: '8px',
                backgroundColor: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid var(--border-subtle)',
                color: '#CBD5E1',
                fontSize: '0.8rem',
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              <Sparkles size={15} color="#00F5D4" />
              <span>Experimentar Módulos</span>
            </button>
            )}

            {currentOrg.slug !== 'alllogic' && !isSubClient && (
              <a
                href="/plans?upgrade=true"
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  background: currentOrg.isTrial
                    ? 'linear-gradient(135deg, #10B981, #059669)'
                    : 'rgba(16, 185, 129, 0.14)',
                  border: currentOrg.isTrial ? 'none' : '1px solid rgba(16, 185, 129, 0.35)',
                  color: currentOrg.isTrial ? '#fff' : '#34D399',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  textDecoration: 'none',
                  cursor: 'pointer',
                }}
              >
                <CreditCard size={15} />
                <span>{currentOrg.isTrial ? 'Assinar Plano' : 'Adicionar Módulos'}</span>
              </a>
            )}

            {isPartnerOrSuperAdmin && (
              <button
                onClick={() => handleTabChange('saas')}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  backgroundColor: activeTab === 'saas' ? 'rgba(139, 92, 246, 0.16)' : 'transparent',
                  color: activeTab === 'saas' ? '#A78BFA' : 'var(--text-secondary)',
                  fontWeight: activeTab === 'saas' ? 600 : 400,
                  border: activeTab === 'saas' ? '1px solid rgba(139, 92, 246, 0.3)' : '1px solid transparent',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <Building2 size={17} />
                  <span style={{ fontSize: '0.84rem' }}>Painel SaaS & MRR</span>
                </div>
                <span style={{ fontSize: '0.62rem', background: '#8B5CF6', color: '#fff', padding: '1px 5px', borderRadius: '4px', fontWeight: 700 }}>
                  {currentUser?.role === 'agency_admin' ? 'PARCEIRO' : 'ADMIN'}
                </span>
              </button>
            )}
          </div>
        </nav>

        {/* Rodapé da Sidebar com Status do Usuário */}
        <div style={{ padding: '14px 16px', borderTop: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <div style={{ width: '32px', height: '32px', borderRadius: '50%', backgroundColor: '#2563EB', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '0.85rem', color: '#fff', flexShrink: 0 }}>
              {(currentUser?.name || 'Lucas Dresler').charAt(0).toUpperCase()}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#fff', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                {currentUser?.name || 'Lucas Dresler'}
              </div>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                {currentUser?.role === 'admin' ? 'Administrador' : 'Super Admin'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            <button
              onClick={() => setIsSettingsOpen(true)}
              style={{
                color: 'var(--text-muted)',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: '6px',
                borderRadius: '6px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'color 0.2s',
              }}
              title="Configurações da Empresa e Workspace"
            >
              <Settings size={16} />
            </button>
            <button
              onClick={handleLogout}
              style={{
                color: 'var(--text-muted)',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: '6px',
                borderRadius: '6px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transition: 'color 0.2s',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.color = '#EF4444')}
              onMouseLeave={(e) => (e.currentTarget.style.color = 'var(--text-muted)')}
              title="Sair da Plataforma"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* 2. ÁREA CENTRAL DE CONTEÚDO */}
      <main className="main-wrapper">
        {/* Topbar Superior com Status do Sistema */}
        <header className="topbar-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
            <button
              className="mobile-only"
              onClick={() => setMobileSidebarOpen(true)}
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '8px',
                backgroundColor: 'var(--bg-surface-elevated)',
                border: '1px solid var(--border-subtle)',
                color: '#fff',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                cursor: 'pointer',
              }}
              title="Abrir menu"
              aria-label="Abrir menu"
            >
              <Menu size={20} />
            </button>

            <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <h1 className="topbar-title" style={{ fontSize: '1.15rem', fontWeight: 700, color: '#fff', letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
                {activeTab === 'overview' && 'Visão Geral'}
                {activeTab === 'kanban' && (isWhiteLabelAccount ? 'Funil CRM' : 'Agillex Hub — Funil CRM')}
                {activeTab === 'livechat' && (isWhiteLabelAccount ? 'Atendimento IA — Live Chat WhatsApp' : 'Agillex Atende — Live Chat WhatsApp')}
                {activeTab === 'agenda' && (isWhiteLabelAccount ? 'Agenda' : 'Agillex Agenda')}
                {activeTab === 'ai_brain' && 'Cérebro IA & RAG'}
                {activeTab === 'whatsapp' && 'Conexão WhatsApp'}
                {activeTab === 'saas' && 'Painel SaaS & MRR'}
                {activeTab === 'cobranca' && (isWhiteLabelAccount ? 'Cobrança Inteligente' : 'Agillex Cobrança Inteligente')}
                {activeTab === 'reputacao' && (isWhiteLabelAccount ? 'Reputação — Google 5★' : 'Agillex Reputação — Acelerador Google 5★')}
                {activeTab === 'ged' && (isWhiteLabelAccount ? 'Gestão Eletrônica de Documentos' : 'Agillex GED — Gestão Eletrônica de Documentos')}
              </h1>
              <div className="desktop-only" style={{ display: 'flex', alignItems: 'center', gap: '8px', borderLeft: '1px solid var(--border-subtle)', paddingLeft: '10px' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Workspace: <strong style={{ color: '#fff' }}>{currentOrg.name}</strong>
                </span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <button
              type="button"
              onClick={() => setTutorialModalOpen(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 11px',
                borderRadius: '99px',
                backgroundColor: 'rgba(56, 189, 248, 0.12)',
                border: '1px solid rgba(56, 189, 248, 0.3)',
                color: '#38BDF8',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
              title="Ver tutorial de uso e configuração deste módulo"
            >
              <BookOpen size={13} />
              <span className="desktop-only">Tutorial</span>
            </button>

            {/* Status Conexão WhatsApp (Se módulo Atendimento contratado) */}
            {currentOrg.modules?.atendimento && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 10px', borderRadius: '99px', backgroundColor: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.25)' }}>
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#10B981', boxShadow: '0 0 6px #10B981' }} />
                <span className="desktop-only" style={{ fontSize: '0.75rem', fontWeight: 600, color: '#34D399' }}>WhatsApp Conectado</span>
              </div>
            )}

            {/* Status Google Calendar (Se módulo Agenda contratado) */}
            {currentOrg.modules?.agenda && !currentOrg.modules?.atendimento && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 10px', borderRadius: '99px', backgroundColor: 'rgba(59, 130, 246, 0.1)', border: '1px solid rgba(59, 130, 246, 0.25)' }}>
                <CalendarCheck2 size={13} color="#60A5FA" />
                <span className="desktop-only" style={{ fontSize: '0.75rem', fontWeight: 600, color: '#60A5FA' }}>Google Calendar Sincronizado</span>
              </div>
            )}

            {/* Status Agente de IA (Se módulo Atendimento contratado) */}
            {currentOrg.modules?.atendimento && (
              <div className="desktop-only" style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 12px', borderRadius: '99px', backgroundColor: 'rgba(31, 111, 255, 0.1)', border: '1px solid rgba(31, 111, 255, 0.25)' }}>
                <Sparkles size={13} color="#60A5FA" />
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#60A5FA' }}>Agente IA Ativo</span>
              </div>
            )}
          </div>
        </header>

        {/* CORPO PRINCIPAL COM CONTEÚDO DA ABA SELECIONADA */}
        <div className="content-scroll">
          {/* ======================================================== */}
          {/* ABA 1: VISÃO GERAL (DASHBOARD & KPIS)                    */}
          {/* ======================================================== */}
          {activeTab === 'overview' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              {/* Banner de Destaque da Operação */}
              <div className="hero-banner">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                    <span style={{ fontSize: '0.75rem', color: '#60A5FA', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                      Automação em Execução
                    </span>
                    <span style={{ fontSize: '0.7rem', background: 'rgba(31, 111, 255, 0.2)', color: '#93C5FD', padding: '2px 8px', borderRadius: '99px' }}>
                      AllLogic Online
                    </span>
                  </div>
                  <h2 style={{ fontSize: '1.45rem', fontWeight: 700, color: '#fff', marginBottom: '8px' }}>
                    O Agente de IA está atendendo seus clientes no WhatsApp 24/7
                  </h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem', maxWidth: '640px' }}>
                    Contatos que chegam pelo WhatsApp entram diretamente no CRM, são qualificados sem cardápio de &quot;digite 1&quot;, recebem follow-up automático se esfriarem e concluem agendamentos sozinhos.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '12px' }}>
                  <button
                    onClick={() => handleTabChange('livechat')}
                    style={{
                      padding: '12px 20px',
                      borderRadius: '10px',
                      background: 'linear-gradient(135deg, #1F6FFF, #1754C7)',
                      color: '#fff',
                      fontWeight: 600,
                      fontSize: '0.88rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      border: 'none',
                      boxShadow: '0 2px 10px rgba(31, 111, 255, 0.35)',
                      cursor: 'pointer',
                    }}
                  >
                    <MessageSquare size={16} /> Ver Chat Ao Vivo
                  </button>
                  <button
                    onClick={() => handleTabChange('kanban')}
                    style={{
                      padding: '12px 18px',
                      borderRadius: '10px',
                      backgroundColor: 'rgba(255, 255, 255, 0.08)',
                      border: '1px solid var(--border-hover)',
                      color: '#fff',
                      fontWeight: 600,
                      fontSize: '0.88rem',
                    }}
                  >
                    Abrir Funil Kanban
                  </button>
                </div>
              </div>

              {/* Grid de 4 Cards de Métricas Principais */}
              <div className="metrics-grid">
                <div style={{ padding: '20px', borderRadius: '12px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', marginBottom: '10px' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>Total de Leads no CRM</span>
                    <Users size={18} color="#38BDF8" />
                  </div>
                  <div style={{ fontSize: '1.8rem', fontWeight: 700, color: '#fff' }}>{totalLeadsCount}</div>
                  <div style={{ fontSize: '0.75rem', color: '#34D399', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '6px' }}>
                    <TrendingUp size={13} /> +18% esta semana
                  </div>
                </div>

                <div style={{ padding: '20px', borderRadius: '12px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', marginBottom: '10px' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>Agendamentos Fechados</span>
                    <CalendarCheck2 size={18} color="#34D399" />
                  </div>
                  <div style={{ fontSize: '1.8rem', fontWeight: 700, color: '#fff' }}>{scheduledCount}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '6px' }}>
                    Taxa de conversão: <strong style={{ color: '#fff' }}>{totalLeadsCount ? Math.round((scheduledCount / totalLeadsCount) * 100) : 0}%</strong>
                  </div>
                </div>

                <div style={{ padding: '20px', borderRadius: '12px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', marginBottom: '10px' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>Em Atendimento com IA</span>
                    <Bot size={18} color="#A78BFA" />
                  </div>
                  <div style={{ fontSize: '1.8rem', fontWeight: 700, color: '#fff' }}>{inAiChatCount}</div>
                  <div style={{ fontSize: '0.75rem', color: '#A78BFA', marginTop: '6px' }}>
                    Tempo médio de resposta: <strong>1.4 seg</strong>
                  </div>
                </div>

                <div style={{ padding: '20px', borderRadius: '12px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)', marginBottom: '10px' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>Resgatados por Follow-up</span>
                    <RefreshCw size={18} color="#FBBF24" />
                  </div>
                  <div style={{ fontSize: '1.8rem', fontWeight: 700, color: '#fff' }}>{followupCount + 2}</div>
                  <div style={{ fontSize: '0.75rem', color: '#FBBF24', marginTop: '6px' }}>
                    R$ {(followupCount + 2) * 350} recuperados este mês
                  </div>
                </div>
              </div>

              {/* Divisão em 2 Colunas: Últimos Leads & Agendamentos Próximos */}
              <div className="split-grid-2col">
                {/* Coluna 1: Leads Recentes */}
                <div style={{ padding: '20px', borderRadius: '14px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#fff' }}>Últimas Oportunidades do WhatsApp</h3>
                    <button onClick={() => handleTabChange('kanban')} style={{ fontSize: '0.78rem', color: '#34D399', fontWeight: 600 }}>
                      Ver todos no Kanban &rarr;
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {orgLeads.slice(0, 4).map((lead) => (
                      <div
                        key={lead.id}
                        onClick={() => {
                          setSelectedLeadId(lead.id);
                          setActiveTab('livechat');
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '12px 14px',
                          borderRadius: '10px',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          cursor: 'pointer',
                          transition: 'border-color 0.2s',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <div style={{ width: '38px', height: '38px', borderRadius: '50%', backgroundColor: '#10B981', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: '#fff' }}>
                            {lead.name.charAt(0)}
                          </div>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.88rem', color: '#fff' }}>{lead.name}</div>
                            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>{lead.lastMessage.slice(0, 42)}...</div>
                          </div>
                        </div>

                        <div style={{ textAlign: 'right' }}>
                          <span
                            style={{
                              fontSize: '0.72rem',
                              padding: '2px 8px',
                              borderRadius: '99px',
                              fontWeight: 600,
                              backgroundColor:
                                lead.status === 'agendado' ? 'rgba(16, 185, 129, 0.15)' :
                                lead.status === 'em_atendimento' ? 'rgba(59, 130, 246, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                              color:
                                lead.status === 'agendado' ? '#34D399' :
                                lead.status === 'em_atendimento' ? '#60A5FA' : '#FBBF24',
                            }}
                          >
                            {lead.status.replace('_', ' ').toUpperCase()}
                          </span>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '4px' }}>{lead.lastMessageTime}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Coluna 2: Agendamentos Confirmados */}
                <div style={{ padding: '20px', borderRadius: '14px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 600, color: '#fff' }}>Próximos Agendamentos</h3>
                    <span style={{ fontSize: '0.72rem', color: '#34D399', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <CheckCircle2 size={13} /> Sincronizado Google Calendar
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {orgAppointments.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                        Nenhum agendamento pendente para esta empresa.
                      </div>
                    ) : (
                      orgAppointments.map((apt) => (
                        <div
                          key={apt.id}
                          style={{
                            padding: '12px 14px',
                            borderRadius: '10px',
                            backgroundColor: 'var(--bg-surface-elevated)',
                            border: '1px solid var(--border-subtle)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 600, fontSize: '0.88rem', color: '#fff' }}>{apt.leadName}</div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{apt.serviceName}</div>
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#34D399' }}>{apt.time}</div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{apt.date}</div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {activeTab === 'kanban' && (
            <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                <div>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                    Gerencie o fluxo de atendimento da <strong>{currentOrg.name}</strong>. Os leads avançam sozinhos conforme interagem com o agente de IA.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  {/* Busca Rápida de Leads */}
                  <div style={{ position: 'relative', minWidth: '180px' }}>
                    <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    <input
                      type="text"
                      placeholder="Buscar lead ou telefone..."
                      value={kanbanSearch}
                      onChange={(e) => setKanbanSearch(e.target.value)}
                      style={{
                        padding: '7px 10px 7px 30px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--bg-surface-elevated)',
                        border: '1px solid var(--border-subtle)',
                        color: '#fff',
                        fontSize: '0.78rem',
                        width: '100%',
                      }}
                    />
                  </div>

                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleImportFile}
                    accept=".csv, .json"
                    style={{ display: 'none' }}
                  />
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(255, 255, 255, 0.06)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      cursor: 'pointer',
                    }}
                    title="Importar lista de leads de um arquivo CSV ou JSON"
                  >
                    <UploadCloud size={14} color="#38BDF8" /> Importar
                  </button>

                  <button
                    onClick={handleExportCSV}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(255, 255, 255, 0.06)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      cursor: 'pointer',
                    }}
                    title="Exportar todos os leads do funil para planilha CSV"
                  >
                    <Download size={14} color="#C9A227" /> Exportar CSV
                  </button>

                  {orgLeads.length > 0 && (
                    <button
                      onClick={handleClearFunnel}
                      style={{
                        padding: '7px 10px',
                        borderRadius: '8px',
                        backgroundColor: 'rgba(239, 68, 68, 0.1)',
                        border: '1px solid rgba(239, 68, 68, 0.25)',
                        color: '#F87171',
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        cursor: 'pointer',
                      }}
                      title="Limpar todos os leads do funil e começar do zero"
                    >
                      <Trash2 size={13} /> Limpar Funil
                    </button>
                  )}

                  <button
                    onClick={() => {
                      setProspectorModalOpen(true);
                      setProspectorError('');
                      setProspectorSuccessMsg('');
                    }}
                    style={{
                      padding: '7px 13px',
                      borderRadius: '8px',
                      background: 'linear-gradient(135deg, #C9A227, #9B7B1B)',
                      color: '#fff',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      cursor: 'pointer',
                      border: 'none',
                      boxShadow: '0 2px 10px rgba(201, 162, 39, 0.35)',
                    }}
                  >
                    <MapPin size={14} color="#fff" /> Prospectar no Maps
                  </button>

                  <button
                    onClick={() => setNewLeadModalOpen(true)}
                    style={{
                      padding: '7px 13px',
                      borderRadius: '8px',
                      background: 'linear-gradient(135deg, #1F6FFF, #1754C7)',
                      color: '#fff',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      border: 'none',
                      boxShadow: '0 2px 10px rgba(31, 111, 255, 0.35)',
                      cursor: 'pointer',
                    }}
                  >
                    <Plus size={14} /> Novo Lead
                  </button>
                </div>
              </div>

              {/* Colunas do Kanban */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, minmax(260px, 1fr))',
                  gap: '16px',
                  alignItems: 'flex-start',
                  overflowX: 'auto',
                  paddingBottom: '16px',
                }}
              >
                {[
                  { id: 'novo', title: 'Novo Lead', color: '#1F6FFF', desc: 'Chegou ou Prospectado' },
                  { id: 'em_atendimento', title: 'Em Atendimento IA', color: '#818CF8', desc: 'Agente conversando' },
                  { id: 'aguardando_followup', title: 'Follow-up Automático', color: '#C9A227', desc: 'Contato parou de falar' },
                  { id: 'agendado', title: 'Agendado / Fechado', color: '#10B981', desc: 'Horário ou Negócio confirmado' },
                ].map((col) => {
                  const colLeads = filteredLeads
                    .filter((l) => l.status === col.id)
                    .sort((a, b) => {
                      const timeA = getLeadRecencyTime(a);
                      const timeB = getLeadRecencyTime(b);
                      if (timeA !== timeB) {
                        return timeA - timeB; // Mais antigos no topo, mais recentes/novos em baixo
                      }
                      return a.id.localeCompare(b.id);
                    });
                  return (
                    <div
                      key={col.id}
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderRadius: '12px',
                        border: '1px solid var(--border-subtle)',
                        padding: '14px',
                        display: 'flex',
                        flexDirection: 'column',
                        minHeight: '480px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ width: '9px', height: '9px', borderRadius: '50%', backgroundColor: col.color }} />
                          <h4 style={{ fontSize: '0.9rem', fontWeight: 700, color: '#fff' }}>{col.title}</h4>
                        </div>
                        <span style={{ fontSize: '0.72rem', background: 'rgba(255, 255, 255, 0.1)', padding: '2px 7px', borderRadius: '99px', color: '#fff', fontWeight: 600 }}>
                          {colLeads.length}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '14px' }}>{col.desc}</div>

                      {/* Lista de Cards da Coluna */}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1 }}>
                        {colLeads.map((lead) => (
                          <div
                            key={lead.id}
                            onClick={() => handleOpenLeadDetails(lead)}
                            style={{
                              padding: '12px',
                              borderRadius: '10px',
                              backgroundColor: 'var(--bg-surface-elevated)',
                              border: '1px solid var(--border-subtle)',
                              boxShadow: 'var(--shadow-sm)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '8px',
                              cursor: 'pointer',
                              transition: 'transform 0.15s ease, border-color 0.15s ease',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                              <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-primary)', lineHeight: 1.3 }}>{lead.name}</div>
                              <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', flexShrink: 0 }}>{lead.lastMessageTime}</span>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                              <span>📞 {lead.phone}</span>
                              {lead.whatsapp && lead.whatsapp !== lead.phone && (
                                <span style={{ color: '#25D366', fontWeight: 600 }}>💬 WA: {lead.whatsapp}</span>
                              )}
                            </div>

                            <div
                              style={{
                                fontSize: '0.75rem',
                                color: 'var(--text-secondary)',
                                lineHeight: 1.4,
                                display: '-webkit-box',
                                WebkitLineClamp: 3,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                wordBreak: 'break-word',
                              }}
                              title={lead.lastMessage}
                            >
                              {lead.lastMessage}
                            </div>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                              {lead.tags.map((t, idx) => (
                                <span
                                  key={idx}
                                  style={{
                                    fontSize: '0.65rem',
                                    padding: '1px 6px',
                                    borderRadius: '4px',
                                    backgroundColor: 'rgba(31, 111, 255, 0.12)',
                                    color: '#93C5FD',
                                    border: '1px solid rgba(31, 111, 255, 0.2)',
                                  }}
                                >
                                  {t}
                                </span>
                              ))}
                            </div>

                            {/* Ações Rápidas no Card */}
                            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedLeadId(lead.id);
                                    setActiveTab('livechat');
                                  }}
                                  style={{
                                    fontSize: '0.74rem',
                                    color: '#60A5FA',
                                    fontWeight: 600,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    cursor: 'pointer',
                                  }}
                                >
                                  <MessageSquare size={13} /> Chat
                                </button>
                                <a
                                  href={getWhatsAppWebUrl(lead.whatsapp || lead.phone, lead.lastMessage)}
                                  target="whatsapp_web"
                                  rel="noopener"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleInitiateWhatsAppContact(lead);
                                  }}
                                  style={{
                                    fontSize: '0.74rem',
                                    color: '#25D366',
                                    fontWeight: 600,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    textDecoration: 'none',
                                  }}
                                  title="Chamar no WhatsApp"
                                >
                                  <Phone size={12} /> WhatsApp
                                </a>
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                {/* Botão Excluir Lead */}
                                <button
                                  onClick={(e) => handleDeleteLead(lead.id, lead.name, e)}
                                  style={{
                                    fontSize: '0.72rem',
                                    color: 'var(--text-muted)',
                                    padding: '3px 6px',
                                    borderRadius: '4px',
                                    backgroundColor: 'transparent',
                                    cursor: 'pointer',
                                  }}
                                  title="Excluir este lead"
                                >
                                  <Trash2 size={13} color="#94A3B8" />
                                </button>

                                {/* Mover para próximo estágio */}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const stages: LeadStatus[] = ['novo', 'em_atendimento', 'aguardando_followup', 'agendado'];
                                    const currIdx = stages.indexOf(lead.status);
                                    const nextStage = stages[(currIdx + 1) % stages.length];
                                    moveLeadStatus(lead.id, nextStage);
                                  }}
                                  style={{
                                    fontSize: '0.72rem',
                                    color: '#93C5FD',
                                    padding: '3px 8px',
                                    borderRadius: '5px',
                                    backgroundColor: 'rgba(31, 111, 255, 0.15)',
                                    border: '1px solid rgba(31, 111, 255, 0.3)',
                                    cursor: 'pointer',
                                    fontWeight: 500,
                                  }}
                                  title="Avançar para a próxima coluna do funil"
                                >
                                  Mover &rarr;
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}

                        {colLeads.length === 0 && (
                          <div
                            style={{
                              textAlign: 'center',
                              padding: '32px 14px',
                              color: 'var(--text-muted)',
                              fontSize: '0.8rem',
                              border: '1px dashed var(--border-subtle)',
                              borderRadius: '10px',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              gap: '8px',
                              backgroundColor: 'rgba(255, 255, 255, 0.01)',
                            }}
                          >
                            <div style={{ width: '32px', height: '32px', borderRadius: '50%', backgroundColor: 'rgba(255, 255, 255, 0.04)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <Users size={16} color="var(--text-muted)" />
                            </div>
                            <span>Nenhum lead nesta etapa</span>
                            {col.id === 'novo' && (
                              <button
                                onClick={() => setNewLeadModalOpen(true)}
                                style={{
                                  fontSize: '0.72rem',
                                  color: '#60A5FA',
                                  fontWeight: 600,
                                  marginTop: '4px',
                                  padding: '4px 10px',
                                  borderRadius: '5px',
                                  backgroundColor: 'rgba(31, 111, 255, 0.1)',
                                  border: '1px solid rgba(31, 111, 255, 0.25)',
                                  cursor: 'pointer',
                                }}
                              >
                                + Adicionar Lead
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {/* ABA 3: AGILLEX ATENDE (LIVE CHAT + CONEXÃO WHATSAPP)     */}
          {/* ======================================================== */}
          {activeTab === 'livechat' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setAtendeSubTab('chat')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    padding: '7px 14px',
                    borderRadius: '8px',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    backgroundColor: atendeSubTab === 'chat' ? 'rgba(31, 111, 255, 0.18)' : 'var(--bg-surface)',
                    color: atendeSubTab === 'chat' ? '#60A5FA' : 'var(--text-secondary)',
                    border: atendeSubTab === 'chat' ? '1px solid rgba(31, 111, 255, 0.4)' : '1px solid var(--border-subtle)',
                  }}
                >
                  <MessageSquare size={15} />
                  Conversas & Atendimento
                </button>
                <button
                  type="button"
                  onClick={() => setAtendeSubTab('whatsapp')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    padding: '7px 14px',
                    borderRadius: '8px',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    backgroundColor: atendeSubTab === 'whatsapp' ? 'rgba(16, 185, 129, 0.18)' : 'var(--bg-surface)',
                    color: atendeSubTab === 'whatsapp' ? '#34D399' : 'var(--text-secondary)',
                    border: atendeSubTab === 'whatsapp' ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid var(--border-subtle)',
                  }}
                >
                  <QrCode size={15} />
                  Conexão WhatsApp (QR Code)
                </button>
              </div>

              {atendeSubTab === 'whatsapp' ? (
                <div style={{ maxWidth: '800px', margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: '24px' }}>
                  <div style={{ padding: '24px', borderRadius: '16px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
                      <div>
                        <h3 style={{ fontSize: '1.2rem', fontWeight: 700, color: '#fff' }}>Conexão de WhatsApp (Evolution API)</h3>
                        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                          Conecte o número de WhatsApp da empresa <strong>{currentOrg.name}</strong> ({evoStatus?.instanceName || `agillex-${currentOrg.slug}`}) lendo o QR Code abaixo com seu celular.
                        </p>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          background: evoStatus?.state === 'open' ? 'rgba(16, 185, 129, 0.15)' : evoStatus?.state === 'connecting' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                          color: evoStatus?.state === 'open' ? '#34D399' : evoStatus?.state === 'connecting' ? '#FBBF24' : '#F87171',
                          padding: '4px 10px',
                          borderRadius: '99px',
                          fontSize: '0.75rem',
                          fontWeight: 600,
                        }}
                      >
                        <span
                          style={{
                            width: '8px',
                            height: '8px',
                            borderRadius: '50%',
                            backgroundColor: evoStatus?.state === 'open' ? '#10B981' : evoStatus?.state === 'connecting' ? '#F59E0B' : '#EF4444',
                          }}
                        />
                        {evoStatus?.state === 'open'
                          ? 'Instância Conectada'
                          : evoStatus?.state === 'connecting'
                            ? 'Aguardando Leitura do QR Code'
                            : 'Desconectada'}
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '28px', alignItems: 'center' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
                        <div
                          style={{
                            width: '220px',
                            height: '220px',
                            backgroundColor: '#fff',
                            borderRadius: '12px',
                            padding: '12px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            position: 'relative',
                            boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                          }}
                        >
                          {qrCodeRefreshing ? (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', color: '#090D16' }}>
                              <RefreshCw size={24} className="live-indicator" />
                              <span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Consultando Evolution API...</span>
                            </div>
                          ) : evoStatus?.state === 'open' ? (
                            <div style={{ textAlign: 'center', color: '#065F46', padding: '12px' }}>
                              <CheckCircle2 size={48} color="#10B981" style={{ margin: '0 auto 8px' }} />
                              <div style={{ fontSize: '0.85rem', fontWeight: 700 }}>WhatsApp Conectado</div>
                              <div style={{ fontSize: '0.72rem', color: '#047857', marginTop: '4px' }}>{evoStatus.instanceName}</div>
                            </div>
                          ) : evoStatus?.qrCodeBase64 ? (
                            <div style={{ textAlign: 'center' }}>
                              <img
                                src={evoStatus.qrCodeBase64}
                                alt="QR Code WhatsApp Evolution API"
                                style={{ width: '185px', height: '185px', objectFit: 'contain' }}
                              />
                              {evoStatus.pairingCode && (
                                <div style={{ fontSize: '0.68rem', color: '#0F172A', fontWeight: 700, marginTop: '2px' }}>
                                  Código: {evoStatus.pairingCode}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div style={{ textAlign: 'center', color: '#334155', padding: '12px' }}>
                              <QrCode size={44} color="#64748B" style={{ margin: '0 auto 8px' }} />
                              <div style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                                {evoStatus?.lastError || 'Clique abaixo para gerar o QR Code oficial desta empresa.'}
                              </div>
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                          <button
                            onClick={handleRefreshQr}
                            disabled={qrCodeRefreshing}
                            style={{
                              fontSize: '0.78rem',
                              color: '#34D399',
                              fontWeight: 700,
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              background: 'transparent',
                              border: 'none',
                              cursor: 'pointer',
                            }}
                          >
                            <RefreshCw size={14} /> {evoStatus?.state === 'open' ? 'Verificar Conexão' : 'Gerar Novo QR Code'}
                          </button>
                          {evoStatus?.state === 'open' && (
                            <button
                              onClick={handleDisconnectWhatsapp}
                              style={{
                                fontSize: '0.75rem',
                                color: '#F87171',
                                fontWeight: 600,
                                background: 'transparent',
                                border: 'none',
                                cursor: 'pointer',
                              }}
                            >
                              Desconectar
                            </button>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                        <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Número Conectado</div>
                          <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#fff' }}>{currentOrg.whatsappPhone}</div>
                        </div>

                        <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Provedor de Conexão</div>
                          <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#38BDF8' }}>Evolution API (Self-Hosted / Custo R$ 0 de API)</div>
                        </div>

                        <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Status dos Webhooks</div>
                          <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#34D399', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <CheckCircle2 size={14} /> Ativo e recebendo mensagens em tempo real
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
            <div className={`livechat-grid ${mobileChatView === 'chat' ? 'livechat-chat-active' : 'livechat-list-active'}`}>
              {/* Coluna Esquerda: Lista de Conversas do WhatsApp */}
              <div className="livechat-sidebar" style={{ borderRight: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, overflow: 'hidden' }}>
                <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)', flexShrink: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontWeight: 700, fontSize: '0.95rem', color: '#fff' }}>Conversas Ativas</span>
                      <span style={{ fontSize: '0.72rem', color: '#A7F3D0', backgroundColor: 'rgba(16, 185, 129, 0.15)', padding: '1px 7px', borderRadius: '10px', fontWeight: 600 }}>
                        {activeChatLeads.length}
                      </span>
                    </div>
                    <span style={{ fontSize: '0.7rem', color: '#10B981', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10B981' }} />
                      Online
                    </span>
                  </div>
                  <div style={{ position: 'relative' }}>
                    <Search size={14} color="var(--text-muted)" style={{ position: 'absolute', left: '10px', top: '10px' }} />
                    <input
                      type="text"
                      value={chatSearch}
                      onChange={(e) => setChatSearch(e.target.value)}
                      placeholder="Buscar por nome ou telefone..."
                      style={{
                        width: '100%',
                        padding: '8px 10px 8px 32px',
                        borderRadius: '6px',
                        backgroundColor: 'var(--bg-main)',
                        border: '1px solid var(--border-subtle)',
                        color: '#fff',
                        fontSize: '0.8rem',
                      }}
                    />
                  </div>
                </div>

                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
                  {(() => {
                    const filteredChatLeads = activeChatLeads.filter((lead) => {
                      if (!chatSearch.trim()) return true;
                      const q = chatSearch.toLowerCase();
                      const leadMsgs = messages[lead.id] || [];
                      const lastChatMsg = leadMsgs[leadMsgs.length - 1];
                      const lastContent = lastChatMsg ? lastChatMsg.content : (lead.lastMessage || '');
                      return (
                        (lead.name && lead.name.toLowerCase().includes(q)) ||
                        (lead.phone && lead.phone.includes(q)) ||
                        lastContent.toLowerCase().includes(q)
                      );
                    });

                    if (filteredChatLeads.length === 0) {
                      return (
                        <div style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
                          <MessageSquare size={32} style={{ margin: '0 auto 12px', opacity: 0.35, display: 'block' }} />
                          <div style={{ fontSize: '0.85rem', fontWeight: 600, color: '#fff', marginBottom: '6px' }}>
                            {chatSearch.trim() ? 'Nenhuma conversa encontrada' : 'Nenhuma conversa ativa no WhatsApp'}
                          </div>
                          <div style={{ fontSize: '0.74rem', lineHeight: 1.45, maxWidth: '240px', margin: '0 auto' }}>
                            {chatSearch.trim()
                              ? `Nenhum resultado para "${chatSearch}". Tente buscar por outro termo.`
                              : 'As conversas iniciadas ou recebidas via WhatsApp aparecerão aqui. Você também pode iniciar um atendimento selecionando um lead no Funil CRM.'}
                          </div>
                        </div>
                      );
                    }

                    return filteredChatLeads.map((lead) => {
                      const leadMsgs = messages[lead.id] || [];
                      const lastChatMsg = leadMsgs[leadMsgs.length - 1];
                      const displayMsg = lastChatMsg ? lastChatMsg.content : (lead.lastMessage || 'Conversa iniciada');
                      const displayTime = lastChatMsg ? lastChatMsg.timestamp : (lead.lastMessageTime || '');
                      const isUnread = Boolean(lead.unreadCount && lead.unreadCount > 0);
                      const isSelected = selectedLead && lead.id === selectedLead.id;

                      return (
                        <div
                          key={lead.id}
                          onClick={() => {
                            setSelectedLeadId(lead.id);
                            setMobileChatView('chat');
                          }}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '12px',
                            padding: '12px 16px',
                            borderBottom: '1px solid var(--border-subtle)',
                            backgroundColor: isSelected ? 'rgba(16, 185, 129, 0.08)' : 'transparent',
                            borderLeft: isSelected ? '3px solid #10B981' : '3px solid transparent',
                            cursor: 'pointer',
                            transition: 'background-color 0.15s ease',
                          }}
                        >
                          <div style={{ width: '40px', height: '40px', borderRadius: '50%', backgroundColor: '#10B981', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: '#fff', flexShrink: 0 }}>
                            {lead.name.charAt(0)}
                          </div>
                          <div style={{ flex: 1, overflow: 'hidden' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <span style={{ fontWeight: 600, fontSize: '0.86rem', color: '#fff' }}>{lead.name}</span>
                              <span style={{ fontSize: '0.68rem', color: isUnread ? '#10B981' : 'var(--text-muted)', fontWeight: isUnread ? 700 : 400 }}>{displayTime}</span>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px' }}>
                              <div style={{ fontSize: '0.74rem', color: isUnread ? '#fff' : 'var(--text-muted)', fontWeight: isUnread ? 600 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1, marginRight: '8px' }}>
                                {displayMsg}
                              </div>
                              {isUnread && (
                                <span style={{ backgroundColor: '#10B981', color: '#fff', fontSize: '0.65rem', fontWeight: 700, borderRadius: '99px', padding: '1px 6px', minWidth: '18px', textAlign: 'center' }}>
                                  {lead.unreadCount}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>

              {/* Coluna Direita: Janela do Chat Ao Vivo */}
              {selectedLead ? (
                <div
                  className="livechat-main"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    height: '100%',
                    minHeight: 0,
                    overflow: 'hidden',
                    backgroundColor: '#0B141A',
                  }}
                >
                  {/* Header do Chat com o Lead & BOTÃO HUMAN HANDOFF */}
                  <div
                    style={{
                      padding: '10px 18px',
                      backgroundColor: '#202C33',
                      borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexShrink: 0,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <button
                        className="mobile-only"
                        onClick={() => setMobileChatView('list')}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          color: '#fff',
                          fontSize: '0.8rem',
                          padding: '6px 10px',
                          borderRadius: '6px',
                          backgroundColor: 'rgba(255, 255, 255, 0.1)',
                          cursor: 'pointer',
                        }}
                      >
                        <ArrowLeft size={16} /> Voltar
                      </button>
                      <div style={{ width: '38px', height: '38px', borderRadius: '50%', backgroundColor: '#10B981', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: '#fff' }}>
                        {selectedLead.name.charAt(0)}
                      </div>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: '0.92rem', color: '#fff' }}>{selectedLead.name}</div>
                        <div style={{ fontSize: '0.72rem', color: 'rgba(255, 255, 255, 0.6)' }}>
                          {selectedLead.whatsapp && selectedLead.whatsapp !== selectedLead.phone
                            ? `${selectedLead.phone} · WA: ${selectedLead.whatsapp}`
                            : selectedLead.phone} · <span style={{ color: '#34D399' }}>{selectedLead.serviceInterest}</span>
                        </div>
                      </div>
                    </div>

                    {/* BOTÃO DE CONTROLE: HUMAN HANDOFF & WHATSAPP DIRETO */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <a
                        href={getWhatsAppWebUrl(selectedLead.whatsapp || selectedLead.phone, selectedLead.lastMessage)}
                        target="whatsapp_web"
                        rel="noopener"
                        onClick={() => handleInitiateWhatsAppContact(selectedLead)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '7px 12px',
                          borderRadius: '8px',
                          backgroundColor: '#25D366',
                          color: '#fff',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          textDecoration: 'none',
                        }}
                        title="Abrir WhatsApp Web para envio oficial"
                      >
                        <Phone size={13} /> Abrir no WhatsApp
                      </a>

                      <button
                        onClick={() => toggleAiForLead(selectedLead.id)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          padding: '7px 14px',
                          borderRadius: '8px',
                          backgroundColor: selectedLead.aiPaused ? 'rgba(244, 63, 94, 0.2)' : 'rgba(16, 185, 129, 0.2)',
                          border: selectedLead.aiPaused ? '1px solid #F43F5E' : '1px solid #10B981',
                          color: selectedLead.aiPaused ? '#FDA4AF' : '#6EE7B7',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                        }}
                      >
                        {selectedLead.aiPaused ? (
                          <>
                            <Play size={14} /> Atendente Humano no Controle (IA Pausada)
                          </>
                        ) : (
                          <>
                            <Pause size={14} /> IA Atendendo Automaticamente
                          </>
                        )}
                      </button>

                      <button
                        onClick={() => setSelectedLeadDetails(selectedLead)}
                        style={{ padding: '6px', borderRadius: '6px', color: 'rgba(255, 255, 255, 0.6)' }}
                        title="Ver detalhes do lead"
                      >
                        <Sliders size={18} />
                      </button>
                    </div>
                  </div>

                  {/* Área das Mensagens (Estilo WhatsApp) */}
                  <div
                    className="livechat-messages-container"
                    style={{
                      flex: 1,
                      minHeight: 0,
                      padding: '20px 24px',
                      overflowY: 'auto',
                      overflowX: 'hidden',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                      backgroundImage: `radial-gradient(circle at 50% 50%, rgba(255,255,255,0.02) 1px, transparent 1px)`,
                      backgroundSize: '24px 24px',
                    }}
                  >
                    <div style={{ alignSelf: 'center', padding: '4px 12px', borderRadius: '6px', backgroundColor: '#182229', color: 'rgba(255, 255, 255, 0.5)', fontSize: '0.68rem', marginBottom: '8px', flexShrink: 0 }}>
                      Criptografia de ponta a ponta · Conectado via Evolution API
                    </div>

                    {currentLeadMessages.map((m) => {
                      const isMe = m.sender === 'ai' || m.sender === 'human';
                      return (
                        <div
                          key={m.id}
                          style={{
                            maxWidth: '70%',
                            alignSelf: isMe ? 'flex-end' : 'flex-start',
                            backgroundColor: isMe ? '#005C4B' : '#202C33',
                            color: '#fff',
                            padding: '8px 12px 6px',
                            borderRadius: '8px',
                            borderTopRightRadius: isMe ? '0px' : '8px',
                            borderTopLeftRadius: !isMe ? '0px' : '8px',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.3)',
                          }}
                        >
                          {/* Identificação de quem respondeu */}
                          {isMe && (
                            <div style={{ fontSize: '0.65rem', color: m.sender === 'ai' ? '#34D399' : '#93C5FD', fontWeight: 600, marginBottom: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                              {m.sender === 'ai' ? <Sparkles size={11} /> : <UserCheck size={11} />}
                              {m.sender === 'ai' ? 'Agente de IA' : 'Atendente Humano'}
                            </div>
                          )}

                          <div style={{ fontSize: '0.86rem', lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>{m.content}</div>

                          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '4px', marginTop: '4px', fontSize: '0.62rem', color: 'rgba(255, 255, 255, 0.6)' }}>
                            <span>{m.timestamp}</span>
                            {isMe && <Check size={12} color="#34D399" />}
                          </div>
                        </div>
                      );
                    })}

                    {/* Indicador de IA Digitando */}
                    {isAiThinking && (
                      <div style={{ alignSelf: 'flex-end', backgroundColor: '#005C4B', padding: '8px 14px', borderRadius: '8px', color: '#6EE7B7', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        <Sparkles size={14} className="live-indicator" /> IA processando resposta contextual...
                      </div>
                    )}

                    {/* Âncora invisível para auto-scroll suave até o final */}
                    <div ref={chatMessagesEndRef} style={{ height: '1px', flexShrink: 0 }} />
                  </div>

                  {/* Input de Envio de Mensagem */}
                  <form
                    onSubmit={handleSendMessage}
                    style={{
                      padding: '12px 18px',
                      backgroundColor: '#202C33',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      flexShrink: 0,
                    }}
                  >
                    <input
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Digite uma mensagem como atendente humano..."
                      style={{
                        flex: 1,
                        padding: '10px 14px',
                        borderRadius: '8px',
                        backgroundColor: '#2A3942',
                        border: 'none',
                        color: '#fff',
                        fontSize: '0.88rem',
                      }}
                    />
                    <button
                      type="submit"
                      style={{
                        width: '40px',
                        height: '40px',
                        borderRadius: '50%',
                        backgroundColor: '#00A884',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Send size={18} />
                    </button>
                  </form>
                </div>
              ) : (
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', backgroundColor: '#0B141A' }}>
                  <div style={{ textAlign: 'center', padding: '40px 20px', maxWidth: '320px' }}>
                    <MessageSquare size={48} style={{ margin: '0 auto 16px', opacity: 0.3, display: 'block' }} />
                    <div style={{ fontSize: '1rem', fontWeight: 600, color: '#fff', marginBottom: '8px' }}>Nenhuma conversa selecionada</div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                      Selecione uma conversa na barra lateral para visualizar e interagir no WhatsApp.
                    </div>
                  </div>
                </div>
              )}
            </div>
              )}
            </div>
          )}

          {/* ======================================================== */}
          {/* ABA 4: AGENDAMENTOS & SINCRONIZAÇÃO GOOGLE CALENDAR      */}
          {/* ======================================================== */}
          {/* ======================================================== */}
          {/* ABA 4: AGILLEX AGENDA & CATÁLOGO DE SERVIÇOS            */}
          {/* ======================================================== */}
          {activeTab === 'agenda' && (
            <AgendaModule
              currentOrg={currentOrg}
              services={orgServices}
              onRefreshServices={loadServices}
              appointments={orgAppointments}
              onRefreshAppointments={() => {
                loadAppointments(activeOrgId);
                loadServices(activeOrgId);
              }}
              onOpenNewService={handleOpenNewService}
              onOpenEditService={handleOpenEditService}
              onDeleteService={handleDeleteService}
            />
          )}

          {/* ======================================================== */}
          {/* ABA 5: CÉREBRO DA IA & RAG (BASE DE CONHECIMENTO)        */}
          {/* ======================================================== */}
          {activeTab === 'ai_brain' && (
            <div className="split-grid-2col">
              {/* Lado Esquerdo: Configuração do Agente */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ padding: '20px', borderRadius: '14px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#fff', marginBottom: '4px' }}>
                    Personalidade & Tom de Voz ({currentOrg.name})
                  </h3>
                  <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
                    Instruções primárias para o modelo de IA responder aos clientes da sua empresa ou de clientes da sua agência.
                  </p>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                        <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600 }}>
                          Prompt de Sistema (System Prompt & Diretrizes Oficiais)
                        </label>
                        <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          {agentLoading ? 'Carregando do banco...' : `${systemPrompt.length} caracteres`}
                        </span>
                      </div>
                      <textarea
                        rows={14}
                        value={systemPrompt}
                        onChange={(e) => setSystemPrompt(e.target.value)}
                        placeholder="Carregando diretrizes oficiais do n8n / banco de dados..."
                        disabled={agentLoading}
                        style={{
                          width: '100%',
                          padding: '12px 14px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          color: '#fff',
                          fontSize: '0.82rem',
                          fontFamily: 'monospace, inherit',
                          lineHeight: 1.5,
                          resize: 'vertical',
                          opacity: agentLoading ? 0.6 : 1,
                        }}
                      />
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                      <div>
                        <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600, display: 'block', marginBottom: '6px' }}>
                          Tom de Voz
                        </label>
                        <select
                          value={toneOfVoice}
                          onChange={(e) => setToneOfVoice(e.target.value)}
                          disabled={agentLoading}
                          style={{
                            width: '100%',
                            padding: '9px 12px',
                            borderRadius: '8px',
                            backgroundColor: 'var(--bg-surface-elevated)',
                            border: '1px solid var(--border-subtle)',
                            color: '#fff',
                            fontSize: '0.82rem',
                          }}
                        >
                          <option value="amigavel">Amigável & Humanizado (Fran)</option>
                          <option value="formal">Formal & Executivo</option>
                          <option value="vendedor">Comercial & Focado em Fechamento</option>
                        </select>
                      </div>

                      <div>
                        <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: 600, display: 'block', marginBottom: '6px' }}>
                          Tempo de Follow-up se o lead sumir
                        </label>
                        <select
                          value={followupDelay}
                          onChange={(e) => setFollowupDelay(e.target.value)}
                          disabled={agentLoading}
                          style={{
                            width: '100%',
                            padding: '9px 12px',
                            borderRadius: '8px',
                            backgroundColor: 'var(--bg-surface-elevated)',
                            border: '1px solid var(--border-subtle)',
                            color: '#fff',
                            fontSize: '0.82rem',
                          }}
                        >
                          <option value="30">Após 30 minutos</option>
                          <option value="120">Após 2 horas (Recomendado)</option>
                          <option value="1440">Após 24 horas</option>
                        </select>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginTop: '4px', flexWrap: 'wrap' }}>
                      <button
                        onClick={handleSaveAgentConfig}
                        disabled={agentSaving || agentLoading}
                        style={{
                          padding: '10px 18px',
                          borderRadius: '8px',
                          backgroundColor: agentSaving ? '#059669' : '#10B981',
                          color: '#fff',
                          fontWeight: 600,
                          fontSize: '0.82rem',
                          cursor: agentSaving || agentLoading ? 'not-allowed' : 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                          border: 'none',
                          transition: 'background-color 0.2s',
                        }}
                      >
                        {agentSaving ? (
                          <>
                            <RefreshCw size={14} className="animate-spin" />
                            <span>Gravando no Banco...</span>
                          </>
                        ) : (
                          <>
                            <Save size={14} />
                            <span>Salvar Instruções da IA</span>
                          </>
                        )}
                      </button>

                      {agentFeedback && (
                        <div
                          style={{
                            padding: '8px 12px',
                            borderRadius: '6px',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            backgroundColor: agentFeedback.type === 'success' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                            color: agentFeedback.type === 'success' ? '#34D399' : '#F87171',
                            border: `1px solid ${agentFeedback.type === 'success' ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                          }}
                        >
                          {agentFeedback.type === 'success' ? <Check size={14} /> : <AlertTriangle size={14} />}
                          <span>{agentFeedback.message}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Catálogo de Serviços Cadastrados */}
                <div style={{ padding: '20px', borderRadius: '14px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>Serviços & Preços Cadastrados</h3>
                    <button
                      onClick={handleOpenNewService}
                      style={{ fontSize: '0.78rem', color: '#10B981', fontWeight: 600, background: 'transparent', border: 'none', cursor: 'pointer' }}
                    >
                      + Novo Serviço
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {orgServices.map((srv) => (
                      <div
                        key={srv.id}
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <div>
                          <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)' }}>{srv.name}</div>
                          {srv.description && (
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '2px', maxWidth: '600px' }}>
                              {srv.description.length > 95 ? `${srv.description.slice(0, 95)}...` : srv.description}
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{ fontWeight: 700, color: '#34D399', fontSize: '0.9rem' }}>
                            R$ {srv.price.toFixed(2).replace('.', ',')}
                          </div>
                          <button
                            onClick={() => handleOpenEditService(srv)}
                            style={{ padding: '4px 6px', background: 'transparent', border: 'none', color: '#60A5FA', cursor: 'pointer' }}
                            title="Editar serviço"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            onClick={() => handleDeleteService(srv.id, srv.name)}
                            style={{ padding: '4px 6px', background: 'transparent', border: 'none', color: '#F87171', cursor: 'pointer' }}
                            title="Excluir serviço"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Lado Direito: Base de Conhecimento RAG (Upload de Documentos) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ padding: '20px', borderRadius: '14px', backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                    <FileText size={18} color="#38BDF8" />
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>Base de Conhecimento (RAG)</h3>
                  </div>
                  <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
                    Envie PDFs, tabelas de preço, cardápios ou políticas da empresa. A IA consulta esses arquivos em tempo real e não inventa informações.
                  </p>

                  {/* Dropzone Upload Real RAG */}
                  <label
                    style={{
                      display: 'block',
                      border: '2px dashed var(--border-subtle)',
                      borderRadius: '12px',
                      padding: '24px',
                      textAlign: 'center',
                      cursor: ragUploading ? 'wait' : 'pointer',
                      marginBottom: '16px',
                      backgroundColor: 'rgba(15, 23, 42, 0.03)',
                    }}
                  >
                    <input
                      type="file"
                      accept=".txt,.md,.csv,.json,.pdf,.docx"
                      disabled={ragUploading}
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setRagUploading(true);
                        try {
                          const fd = new FormData();
                          fd.append('orgId', activeOrgId);
                          fd.append('title', file.name);
                          fd.append('file', file);
                          const res = await fetch('/api/knowledge-docs', { method: 'POST', body: fd });
                          const data = await res.json();
                          if (res.ok && data?.doc) {
                            setKnowledgeDocs((prev) => [data.doc, ...prev]);
                          } else {
                            alert(data?.error || 'Não foi possível indexar o arquivo.');
                          }
                        } finally {
                          setRagUploading(false);
                        }
                      }}
                    />
                    <UploadCloud size={32} color="#10B981" style={{ margin: '0 auto 8px' }} />
                    <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                      {ragUploading ? 'Enviando e indexando...' : 'Clique para enviar arquivo (TXT, MD, CSV, JSON, PDF)'}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Salvo no banco de dados e consultado pela IA</div>
                  </label>

                  {/* Lista de Documentos Indexados */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {orgDocs.length === 0 && (
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', textAlign: 'center', padding: '12px' }}>
                        Nenhum documento enviado para esta empresa ainda.
                      </div>
                    )}
                    {orgDocs.map((doc) => (
                      <div
                        key={doc.id}
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                          <FileText size={16} color="#60A5FA" style={{ flexShrink: 0 }} />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{doc.title}</div>
                            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{doc.fileSize} · {doc.chunks} fragmentos semânticos</div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                          <span style={{ fontSize: '0.68rem', background: 'rgba(16, 185, 129, 0.15)', color: '#059669', padding: '2px 8px', borderRadius: '99px', fontWeight: 600 }}>
                            Indexado
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              const r = await fetch(`/api/knowledge-docs?id=${encodeURIComponent(doc.id)}&orgId=${encodeURIComponent(activeOrgId)}`, { method: 'DELETE' });
                              if (r.ok) setKnowledgeDocs((prev) => prev.filter((d) => d.id !== doc.id));
                            }}
                            style={{ padding: '4px', background: 'transparent', border: 'none', color: '#EF4444', cursor: 'pointer' }}
                            title="Remover documento"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ======================================================== */}
          {/* ABA 7: GESTÃO SAAS & AGÊNCIA (SUPER ADMIN)               */}
          {/* ======================================================== */}
          {activeTab === 'saas' && isPartnerOrSuperAdmin && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <div
                style={{
                  padding: '24px',
                  borderRadius: '16px',
                  background: 'linear-gradient(135deg, rgba(139, 92, 246, 0.15) 0%, rgba(15, 23, 42, 0.9) 100%)',
                  border: '1px solid rgba(139, 92, 246, 0.3)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '16px',
                }}
              >
                <div>
                  <span style={{ fontSize: '0.75rem', color: '#A78BFA', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Painel do Dono do SaaS & Agência
                  </span>
                  <h2 style={{ fontSize: '1.45rem', fontWeight: 700, color: '#fff', margin: '4px 0 6px' }}>
                    Faturamento Recorrente Mensal (MRR)
                  </h2>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                    Aqui você gerencia todos os clientes da sua agência e assinantes da plataforma, planos e faturamento integrado.
                  </p>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>MRR Total Ativo</div>
                  <div style={{ fontSize: '2.2rem', fontWeight: 800, color: '#34D399', letterSpacing: '-0.03em' }}>
                    R$ {totalMrr.toLocaleString('pt-BR')}
                    <span style={{ fontSize: '0.9rem', color: 'var(--text-muted)', fontWeight: 400 }}>/mês</span>
                  </div>
                </div>
              </div>

              {/* Tabela de Assinantes SaaS e Clientes de Agência */}
              <div className="table-wrapper" style={{ backgroundColor: 'var(--bg-surface)', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#fff' }}>Empresas Cadastradas na Plataforma</h3>
                  <button
                    onClick={() => {
                      setSubClientName('');
                      setSubClientEmail('');
                      setSubClientPlan('Agillex Hub Pro');
                      setSubClientPrice('249.90');
                      setSubClientError('');
                      setSubClientCreds(null);
                      setSubClientModalOpen(true);
                    }}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '8px',
                      backgroundColor: '#8B5CF6',
                      color: '#fff',
                      fontSize: '0.8rem',
                      fontWeight: 600,
                    }}
                  >
                    + Adicionar Assinante
                  </button>
                </div>

                {subClientModalOpen && (
                  <div style={{ padding: '20px', borderBottom: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface-elevated)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                      <strong style={{ fontSize: '0.95rem', color: 'var(--text-primary)' }}>Cadastrar Novo Cliente na Carteira</strong>
                      <button type="button" onClick={() => setSubClientModalOpen(false)} style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Fechar</button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '12px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Empresa do Cliente *</label>
                        <input
                          type="text"
                          value={subClientName}
                          onChange={(e) => setSubClientName(e.target.value)}
                          placeholder="Ex: Clínica Sorriso"
                          style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#fff', color: '#0F172A', fontSize: '0.84rem' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>E-mail de Acesso do Cliente *</label>
                        <input
                          type="email"
                          value={subClientEmail}
                          onChange={(e) => setSubClientEmail(e.target.value)}
                          placeholder="contato@cliente.com.br"
                          style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#fff', color: '#0F172A', fontSize: '0.84rem' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Plano Contratado *</label>
                        <select
                          value={subClientPlan}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSubClientPlan(val);
                            const map: Record<string, string> = {
                              'Agillex Hub Pro': '249.90',
                              'Agillex Destrava': '249.90',
                              'Agillex Agenda Starter': '49.90',
                              'Agillex Agenda Pro': '99.90',
                              'Agillex Agenda Enterprise': '169.90',
                              'Agillex Atende Starter': '99.90',
                              'Agillex Atende Pro': '179.90',
                              'Agillex Atende Combo': '249.90',
                              'Agillex Cobrança Start': '49.90',
                              'Agillex Cobrança Pro': '89.90',
                              'Agillex Cobrança Escala': '149.90',
                              'Agillex Reputação Start': '49.90',
                              'Agillex Reputação Pro': '89.90',
                              'Agillex Reputação Escala': '149.90',
                              'Agillex GED Start': '49.90',
                              'Agillex GED Pro': '89.90',
                              'Agillex GED Escala': '149.90',
                            };
                            if (map[val]) setSubClientPrice(map[val]);
                          }}
                          style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#fff', color: '#0F172A', fontSize: '0.84rem' }}
                        >
                          <option value="Agillex Hub Pro">Agillex Hub Pro (R$ 249,90)</option>
                          <option value="Agillex Destrava">Agillex Destrava Combo (R$ 249,90)</option>
                          <option value="Agillex Agenda Starter">Agillex Agenda Starter (R$ 49,90)</option>
                          <option value="Agillex Agenda Pro">Agillex Agenda Pro (R$ 99,90)</option>
                          <option value="Agillex Agenda Enterprise">Agillex Agenda Enterprise (R$ 169,90)</option>
                          <option value="Agillex Atende Starter">Agillex Atende Starter (R$ 99,90)</option>
                          <option value="Agillex Atende Pro">Agillex Atende Pro (R$ 179,90)</option>
                          <option value="Agillex Atende Combo">Agillex Atende Combo (R$ 249,90)</option>
                          <option value="Agillex Cobrança Start">Agillex Cobrança Start (R$ 49,90)</option>
                          <option value="Agillex Cobrança Pro">Agillex Cobrança Pro (R$ 89,90)</option>
                          <option value="Agillex Cobrança Escala">Agillex Cobrança Escala (R$ 149,90)</option>
                          <option value="Agillex Reputação Start">Agillex Reputação Start (R$ 49,90)</option>
                          <option value="Agillex Reputação Pro">Agillex Reputação Pro (R$ 89,90)</option>
                          <option value="Agillex Reputação Escala">Agillex Reputação Escala (R$ 149,90)</option>
                          <option value="Agillex GED Start">Agillex GED Start (R$ 49,90)</option>
                          <option value="Agillex GED Pro">Agillex GED Pro (R$ 89,90)</option>
                          <option value="Agillex GED Escala">Agillex GED Escala (R$ 149,90)</option>
                        </select>
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Valor Tabela (R$) *</label>
                        <input
                          type="number"
                          step="0.01"
                          value={subClientPrice}
                          onChange={(e) => setSubClientPrice(e.target.value)}
                          style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#fff', color: '#0F172A', fontSize: '0.84rem' }}
                        />
                      </div>
                    </div>

                    {subClientError && (
                      <div style={{ fontSize: '0.8rem', color: '#DC2626', fontWeight: 600, marginBottom: '10px' }}>{subClientError}</div>
                    )}

                    {subClientCreds && (
                      <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', fontSize: '0.82rem', marginBottom: '10px' }}>
                        <strong>Cliente criado com sucesso!</strong> Repasse os dados abaixo para o acesso inicial (troca de senha obrigatória no 1º login):<br />
                        <strong>URL:</strong> {subClientCreds.loginUrl} · <strong>Login:</strong> {subClientCreds.email} · <strong>Senha provisória:</strong> <code>{subClientCreds.temporaryPassword}</code>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={subClientSaving}
                      onClick={async () => {
                        setSubClientError('');
                        setSubClientCreds(null);
                        if (!subClientName.trim() || !subClientEmail.trim()) {
                          setSubClientError('Informe a empresa e o e-mail de acesso do cliente.');
                          return;
                        }
                        setSubClientSaving(true);
                        try {
                          const res = await fetch('/api/organizations', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              name: subClientName.trim(),
                              clientEmail: subClientEmail.trim(),
                              plan: subClientPlan,
                              category: 'Combo',
                              monthlyPrice: Number(subClientPrice) || 0,
                            }),
                          });
                          const data = await res.json();
                          if (!res.ok || !data?.organization) {
                            setSubClientError(data?.error || 'Erro ao cadastrar cliente.');
                            return;
                          }
                          setOrganizations((prev) => [...prev, data.organization]);
                          if (data.clientCredentials) setSubClientCreds(data.clientCredentials);
                        } catch {
                          setSubClientError('Erro de rede ao cadastrar cliente.');
                        } finally {
                          setSubClientSaving(false);
                        }
                      }}
                      style={{ padding: '8px 16px', borderRadius: '8px', backgroundColor: '#2563EB', color: '#fff', fontSize: '0.82rem', fontWeight: 600 }}
                    >
                      {subClientSaving ? 'Criando Cliente...' : 'Criar Workspace e Acesso do Cliente'}
                    </button>
                  </div>
                )}

                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem' }}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: '0.75rem', textTransform: 'uppercase' }}>
                      <th style={{ padding: '12px 16px' }}>Empresa / Cliente</th>
                      <th style={{ padding: '12px 16px' }}>Plano</th>
                      <th style={{ padding: '12px 16px' }}>WhatsApp</th>
                      <th style={{ padding: '12px 16px' }}>Leads Totais</th>
                      <th style={{ padding: '12px 16px' }}>Mensalidade (MRR)</th>
                      <th style={{ padding: '12px 16px' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {managedOrgs.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
                          Nenhum cliente cadastrado ainda nesta carteira. Clique em <strong>+ Adicionar Assinante</strong> para criar o primeiro workspace.
                        </td>
                      </tr>
                    ) : (
                      managedOrgs.map((client) => (
                        <tr key={client.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '14px 16px' }}>
                            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{client.name}</div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>/{client.slug}</div>
                          </td>
                          <td style={{ padding: '14px 16px' }}>
                            <span
                              style={{
                                fontSize: '0.75rem',
                                padding: '2px 8px',
                                borderRadius: '4px',
                                fontWeight: 600,
                                backgroundColor: 'rgba(59, 130, 246, 0.15)',
                                color: '#2563EB',
                              }}
                            >
                              {client.plan}
                            </span>
                          </td>
                          <td style={{ padding: '14px 16px', color: 'var(--text-secondary)' }}>
                            {client.whatsappPhone || 'Não conectado'}
                          </td>
                          <td style={{ padding: '14px 16px', color: 'var(--text-primary)', fontWeight: 600 }}>{client.totalLeads}</td>
                          <td style={{ padding: '14px 16px', color: '#059669', fontWeight: 700 }}>
                            R$ {((client.monthlyPriceCents || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}/mês
                          </td>
                          <td style={{ padding: '14px 16px' }}>
                            <span style={{ fontSize: '0.72rem', background: 'rgba(16, 185, 129, 0.15)', color: '#059669', padding: '2px 8px', borderRadius: '99px', fontWeight: 600 }}>
                              {client.isTrial ? 'Trial 14d' : 'Ativo'}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Faturamento Atacado do Parceiro (Asaas · 20% / 25% / 30% OFF) */}
              {(() => {
                const count = managedOrgs.length;
                const discountPct = count >= 20 ? 30 : count >= 10 ? 25 : 20;
                const grossCents = managedOrgs.reduce((acc, o) => acc + (o.monthlyPriceCents || 0), 0);
                const discountCents = Math.round(grossCents * (discountPct / 100));
                const netCents = Math.max(0, grossCents - discountCents);
                return (
                  <div style={{ backgroundColor: 'var(--bg-surface)', borderRadius: '12px', border: '1px solid var(--border-subtle)', padding: '20px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
                      <div>
                        <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                          Faturamento Atacado do Parceiro (Asaas)
                        </h3>
                        <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                          Desconto automático aplicado conforme sua carteira: <strong>20% OFF</strong> (1–9 clientes), <strong>25% OFF</strong> (10–19 clientes) ou <strong>30% OFF</strong> (20+ clientes).
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={partnerBillingLoading}
                        onClick={async () => {
                          setPartnerBillingLoading(true);
                          setPartnerBillingMsg('');
                          try {
                            const res = await fetch('/api/partner/billing', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ orgId: currentOrg.id }),
                            });
                            const data = await res.json();
                            if (res.ok && data?.invoice) {
                              setPartnerInvoices((prev) => [data.invoice, ...prev]);
                              setPartnerBillingMsg('Fatura gerada no Asaas com sucesso!');
                            } else {
                              setPartnerBillingMsg(data?.error || 'Não foi possível gerar a fatura.');
                            }
                          } catch {
                            setPartnerBillingMsg('Erro de rede ao gerar fatura no Asaas.');
                          } finally {
                            setPartnerBillingLoading(false);
                          }
                        }}
                        style={{ padding: '9px 16px', borderRadius: '8px', backgroundColor: '#059669', color: '#fff', fontSize: '0.82rem', fontWeight: 600 }}
                      >
                        {partnerBillingLoading ? 'Gerando Fatura...' : 'Gerar Fatura Atacado (Asaas)'}
                      </button>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', marginBottom: '14px' }}>
                      <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Desconto Atual</div>
                        <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#2563EB' }}>{discountPct}% OFF ({count} cliente{count === 1 ? '' : 's'})</div>
                      </div>
                      <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Valor Tabela</div>
                        <div style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-primary)' }}>R$ {(grossCents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div>
                      </div>
                      <div style={{ padding: '12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)' }}>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Total Atacado a Pagar</div>
                        <div style={{ fontSize: '1.15rem', fontWeight: 800, color: '#059669' }}>R$ {(netCents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div>
                      </div>
                    </div>

                    {partnerBillingMsg && (
                      <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#059669', marginBottom: '12px' }}>
                        {partnerBillingMsg}
                      </div>
                    )}

                    {partnerInvoices.length > 0 && (
                      <div className="table-wrapper" style={{ borderRadius: '8px' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.82rem' }}>
                          <thead>
                            <tr style={{ backgroundColor: 'var(--bg-surface-elevated)', borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)', fontSize: '0.72rem', textTransform: 'uppercase' }}>
                              <th style={{ padding: '10px 12px' }}>Mês Ref.</th>
                              <th style={{ padding: '10px 12px' }}>Clientes</th>
                              <th style={{ padding: '10px 12px' }}>Desconto</th>
                              <th style={{ padding: '10px 12px' }}>Total Líquido</th>
                              <th style={{ padding: '10px 12px' }}>Status</th>
                              <th style={{ padding: '10px 12px' }}>Pagamento</th>
                            </tr>
                          </thead>
                          <tbody>
                            {partnerInvoices.map((inv) => (
                              <tr key={inv.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                                <td style={{ padding: '10px 12px', fontWeight: 600 }}>{inv.reference_month}</td>
                                <td style={{ padding: '10px 12px' }}>{inv.active_clients_count}</td>
                                <td style={{ padding: '10px 12px', color: '#2563EB', fontWeight: 600 }}>{inv.discount_percent}%</td>
                                <td style={{ padding: '10px 12px', color: '#059669', fontWeight: 700 }}>
                                  R$ {(inv.net_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                </td>
                                <td style={{ padding: '10px 12px' }}>{inv.status}</td>
                                <td style={{ padding: '10px 12px' }}>
                                  {inv.invoice_url ? (
                                    <a href={inv.invoice_url} target="_blank" rel="noopener noreferrer" style={{ color: '#2563EB', fontWeight: 600 }}>
                                      Pagar / Ver Fatura
                                    </a>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Identidade Visual White Label (Marca & Domínio do Parceiro) */}
              <div style={{ backgroundColor: 'var(--bg-surface)', borderRadius: '12px', border: '1px solid var(--border-subtle)', padding: '20px' }}>
                <div style={{ marginBottom: '16px' }}>
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                    Identidade Visual White Label (Marca & Domínio)
                  </h3>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                    Personalize o nome da plataforma, logotipo e cor principal exibidos para você e para os seus clientes.
                  </p>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', marginBottom: '14px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Nome da Marca</label>
                    <input
                      type="text"
                      value={wlBrandName}
                      onChange={(e) => setWlBrandName(e.target.value)}
                      placeholder="Ex: Minha Agência Hub"
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#fff', color: '#0F172A', fontSize: '0.84rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Subtítulo</label>
                    <input
                      type="text"
                      value={wlBrandSubtitle}
                      onChange={(e) => setWlBrandSubtitle(e.target.value)}
                      placeholder="Ex: Automação & CRM"
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#fff', color: '#0F172A', fontSize: '0.84rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>URL da Logo (opcional)</label>
                    <input
                      type="url"
                      value={wlLogoUrl}
                      onChange={(e) => setWlLogoUrl(e.target.value)}
                      placeholder="https://..."
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#fff', color: '#0F172A', fontSize: '0.84rem' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Cor Principal</label>
                    <input
                      type="color"
                      value={wlPrimaryColor}
                      onChange={(e) => setWlPrimaryColor(e.target.value)}
                      style={{ width: '100%', height: '38px', padding: '2px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#fff', cursor: 'pointer' }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '4px' }}>Domínio Customizado (CNAME)</label>
                    <input
                      type="text"
                      value={wlCustomDomain}
                      onChange={(e) => setWlCustomDomain(e.target.value)}
                      placeholder="app.suamarca.com.br"
                      style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#fff', color: '#0F172A', fontSize: '0.84rem' }}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <button
                    type="button"
                    disabled={wlSaving}
                    onClick={async () => {
                      setWlSaving(true);
                      setWlSavedMsg('');
                      try {
                        const res = await fetch('/api/partner/branding', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            orgId: currentOrg.id,
                            brandName: wlBrandName,
                            brandSubtitle: wlBrandSubtitle,
                            logoUrl: wlLogoUrl,
                            primaryColor: wlPrimaryColor,
                            customDomain: wlCustomDomain,
                          }),
                        });
                        const data = await res.json();
                        if (res.ok && data?.branding) {
                          setOrganizations((prev) =>
                            prev.map((o) =>
                              o.id === currentOrg.id || o.parentPartnerId === currentOrg.id
                                ? { ...o, branding: data.branding, logoColor: data.branding.primaryColor }
                                : o
                            )
                          );
                          setWlSavedMsg('Identidade visual salva e aplicada!');
                        } else {
                          setWlSavedMsg(data?.error || 'Erro ao salvar identidade visual.');
                        }
                      } catch {
                        setWlSavedMsg('Erro de rede ao salvar identidade visual.');
                      } finally {
                        setWlSaving(false);
                      }
                    }}
                    style={{ padding: '9px 16px', borderRadius: '8px', backgroundColor: '#2563EB', color: '#fff', fontSize: '0.82rem', fontWeight: 600 }}
                  >
                    {wlSaving ? 'Salvando...' : 'Salvar Identidade Visual'}
                  </button>
                  {wlSavedMsg && <span style={{ fontSize: '0.8rem', color: '#059669', fontWeight: 600 }}>{wlSavedMsg}</span>}
                </div>
              </div>
            </div>
          )}

          {/* MÓDULO 4: AGILLEX COBRANÇA */}
          {activeTab === 'cobranca' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              {/* Header do Módulo */}
              <div
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderRadius: '12px',
                  border: '1px solid var(--border-subtle)',
                  padding: '24px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '20px',
                  flexWrap: 'wrap',
                  background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.08) 0%, rgba(20, 24, 33, 0.95) 100%)',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                    <div
                      style={{
                        width: '40px',
                        height: '40px',
                        borderRadius: '10px',
                        backgroundColor: 'rgba(16, 185, 129, 0.15)',
                        border: '1px solid rgba(16, 185, 129, 0.3)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#34D399',
                      }}
                    >
                      <Receipt size={22} />
                    </div>
                    <div>
                      <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#064E3B', margin: 0 }}>
                        Agillex Cobrança Inteligente
                      </h2>
                      <p style={{ fontSize: '0.8rem', color: '#047857', margin: 0, fontWeight: 700 }}>
                        Régua Ativa WhatsApp Oficial + Pix Copia e Cola via Asaas API (Taxa Fixa R$ 1,99)
                      </p>
                    </div>
                  </div>
                  <p style={{ fontSize: '0.84rem', color: '#334155', maxWidth: '720px', lineHeight: '1.5', margin: 0, fontWeight: 500 }}>
                    Automatize 100% da sua régua de cobrança: lembretes preventivos antes do vencimento, alertas no dia da fatura e recuperação cordial de inadimplência direto no WhatsApp com o código Pix pronto para pagar.
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      backgroundColor: '#D1FAE5',
                      border: '1px solid #6EE7B7',
                      fontSize: '0.78rem',
                      color: '#065F46',
                      fontWeight: 700,
                    }}
                  >
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#059669', boxShadow: '0 0 8px #059669' }} />
                    Webhook Asaas Conectado
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      backgroundColor: '#EFF6FF',
                      border: '1px solid #BFDBFE',
                      fontSize: '0.78rem',
                      color: '#1D4ED8',
                      fontWeight: 700,
                    }}
                  >
                    <Zap size={14} />
                    Pix Copia e Cola Instantâneo
                  </div>
                </div>
              </div>

              {/* Cards de Métricas e KPIs */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                <div
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '12px',
                    border: '1px solid #CBD5E1',
                    padding: '18px 20px',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '0.8rem', color: '#475569', fontWeight: 600 }}>Faturas Monitoradas</span>
                    <Receipt size={18} style={{ color: '#2563EB' }} />
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#0F172A', letterSpacing: '-0.02em' }}>
                    {cobrancaMetrics.monitoredCount}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#1D4ED8', marginTop: '6px', fontWeight: 700 }}>
                    {cobrancaMetrics.monitoredCount > 0 ? `${cobrancaMetrics.monitoredCount} cobranças/logs ativos` : 'Nenhuma fatura pendente'}
                  </div>
                </div>

                <div
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '12px',
                    border: '1px solid #CBD5E1',
                    padding: '18px 20px',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '0.8rem', color: '#475569', fontWeight: 600 }}>Taxa de Liquidação Pix</span>
                    <BadgePercent size={18} style={{ color: '#059669' }} />
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#059669', letterSpacing: '-0.02em' }}>
                    {cobrancaMetrics.liquidationRatePct}%
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#047857', marginTop: '6px', fontWeight: 700 }}>
                    {cobrancaMetrics.liquidationRatePct > 0 ? 'Liquidação via Asaas' : 'Aguardando liquidações'}
                  </div>
                </div>

                <div
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '12px',
                    border: '1px solid #CBD5E1',
                    padding: '18px 20px',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '0.8rem', color: '#475569', fontWeight: 600 }}>Recebido / Recuperado</span>
                    <TrendingUp size={18} style={{ color: '#059669' }} />
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#0F172A', letterSpacing: '-0.02em' }}>
                    R$ {cobrancaMetrics.recoveredMonthAmount.toFixed(2).replace('.', ',')}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#047857', marginTop: '6px', fontWeight: 700 }}>
                    Sem protesto ou desgaste
                  </div>
                </div>

                <div
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '12px',
                    border: '1px solid #CBD5E1',
                    padding: '18px 20px',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '0.8rem', color: '#475569', fontWeight: 600 }}>Taxa de Atraso</span>
                    <ShieldCheck size={18} style={{ color: '#D97706' }} />
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#D97706', letterSpacing: '-0.02em' }}>
                    {cobrancaMetrics.overdueRatePct}%
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#B45309', marginTop: '6px', fontWeight: 700 }}>
                    Monitoramento automático D-2/D0/D+2
                  </div>
                </div>
              </div>

              {/* Subconta Asaas & Emissão Real de Cobranças Pix */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '20px' }}>
                <div style={{ backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #CBD5E1', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#0F172A', margin: 0 }}>
                      1. Subconta Asaas da Empresa (Recebimentos)
                    </h3>
                    <span style={{ fontSize: '0.72rem', padding: '3px 10px', borderRadius: '99px', fontWeight: 700, backgroundColor: cobrancaSubaccount.connected ? '#D1FAE5' : '#FEF3C7', color: cobrancaSubaccount.connected ? '#065F46' : '#92400E' }}>
                      {cobrancaSubaccount.connected ? 'Subconta Ativa' : 'Pendente Ativação'}
                    </span>
                  </div>
                  {cobrancaSubaccount.connected ? (
                    <div style={{ fontSize: '0.82rem', color: '#334155', lineHeight: '1.6', backgroundColor: '#F8FAFC', padding: '12px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                      <div><strong>Account ID:</strong> {cobrancaSubaccount.asaasAccountId || 'Integrado'}</div>
                      <div><strong>Wallet ID:</strong> {cobrancaSubaccount.walletId || 'Configurada'}</div>
                      <div><strong>Taxa por Pix liquidado:</strong> R$ 1,99 (Split AllLogic Pay)</div>
                    </div>
                  ) : (
                    <form onSubmit={handleCreateAsaasSubaccount} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <p style={{ fontSize: '0.78rem', color: '#475569', margin: 0 }}>
                        Crie sua subconta Asaas automática (`/v3/accounts`) para gerar faturas Pix reais e receber diretamente.
                      </p>
                      <input required value={subAccName} onChange={(e) => setSubAccName(e.target.value)} placeholder={`Razão Social / Nome (${currentOrg.name})`} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                        <input required type="email" value={subAccEmail} onChange={(e) => setSubAccEmail(e.target.value)} placeholder="E-mail financeiro" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                        <input required value={subAccDoc} onChange={(e) => setSubAccDoc(e.target.value)} placeholder="CPF ou CNPJ" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                      </div>
                      <input required value={subAccPhone} onChange={(e) => setSubAccPhone(e.target.value)} placeholder="Celular com DDD" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                      <button type="submit" disabled={subAccLoading} style={{ padding: '9px 14px', borderRadius: '8px', backgroundColor: '#059669', color: '#fff', border: 'none', fontWeight: 700, cursor: 'pointer', fontSize: '0.82rem' }}>
                        {subAccLoading ? 'Criando Subconta Asaas...' : 'Ativar Subconta Asaas'}
                      </button>
                    </form>
                  )}
                </div>

                <div style={{ backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #CBD5E1', padding: '20px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#0F172A', margin: 0 }}>
                    2. Emitir Cobrança Pix Real + Envio WhatsApp
                  </h3>
                  <form onSubmit={handleCreateCobrancaInvoice} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      <input required value={invCustomerName} onChange={(e) => setInvCustomerName(e.target.value)} placeholder="Nome do Cliente" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                      <input required value={invCustomerDoc} onChange={(e) => setInvCustomerDoc(e.target.value)} placeholder="CPF/CNPJ do Cliente" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                      <input required value={invCustomerPhone} onChange={(e) => setInvCustomerPhone(e.target.value)} placeholder="WhatsApp DDD" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                      <input required value={invAmount} onChange={(e) => setInvAmount(e.target.value)} placeholder="Valor (ex: 150.00)" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                      <input required type="date" value={invDueDate} onChange={(e) => setInvDueDate(e.target.value)} style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                    </div>
                    <input required value={invDescription} onChange={(e) => setInvDescription(e.target.value)} placeholder="Descrição da cobrança" style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', color: '#0F172A', fontSize: '0.82rem' }} />
                    <button type="submit" disabled={invCreating} style={{ padding: '9px 14px', borderRadius: '8px', backgroundColor: '#2563EB', color: '#fff', border: 'none', fontWeight: 700, cursor: 'pointer', fontSize: '0.82rem' }}>
                      {invCreating ? 'Gerando Pix Asaas...' : 'Gerar Pix Real & Enviar no WhatsApp'}
                    </button>
                  </form>
                  {cobrancaInvoices.length > 0 && (
                    <div style={{ marginTop: '4px', maxHeight: '150px', overflowY: 'auto', fontSize: '0.78rem', borderTop: '1px solid #E2E8F0', paddingTop: '8px' }}>
                      {cobrancaInvoices.slice(0, 5).map((inv) => (
                        <div key={inv.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', borderBottom: '1px dashed #E2E8F0', color: '#1E293B' }}>
                          <span>{inv.customerName} — R$ {Number(inv.amount).toFixed(2).replace('.', ',')} ({inv.dueDate})</span>
                          <span style={{ fontWeight: 700, color: inv.status === 'paid' ? '#059669' : '#D97706' }}>{inv.status.toUpperCase()}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Grid Principal: Régua Ativa (Esquerda) vs Simulador de Disparo (Direita) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '20px' }}>
                {/* Coluna 1: Etapas da Régua */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#0F172A', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Clock size={18} style={{ color: '#059669' }} />
                      Etapas da Régua Inteligente
                    </h3>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      Total de 4 gatilhos automáticos
                    </span>
                  </div>

                  {cobrancaRules.map((rule) => (
                    <div
                      key={rule.id}
                      style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: '10px',
                        border: rule.active ? '1px solid #A7F3D0' : '1px solid #CBD5E1',
                        boxShadow: '0 2px 6px rgba(15, 23, 42, 0.04)',
                        padding: '16px',
                        opacity: rule.active ? 1 : 0.6,
                        transition: 'all 0.2s ease',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '0.9rem', fontWeight: 700, color: '#0F172A' }}>
                              {rule.title}
                            </span>
                            <span
                              style={{
                                fontSize: '0.68rem',
                                padding: '2px 8px',
                                borderRadius: '99px',
                                fontWeight: 700,
                                backgroundColor:
                                  rule.stage === 'preventivo' ? '#EFF6FF' :
                                  rule.stage === 'vencimento' ? '#FEF3C7' :
                                  rule.stage === 'recuperacao' ? '#FEE2E2' : '#ECFDF5',
                                color:
                                  rule.stage === 'preventivo' ? '#1D4ED8' :
                                  rule.stage === 'vencimento' ? '#B45309' :
                                  rule.stage === 'recuperacao' ? '#B91C1C' : '#047857',
                              }}
                            >
                              {rule.timingLabel}
                            </span>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <button
                            type="button"
                            onClick={() => {
                              setSimStage(rule.stage);
                            }}
                            style={{
                              fontSize: '0.72rem',
                              padding: '4px 10px',
                              borderRadius: '6px',
                              backgroundColor: '#EFF6FF',
                              color: '#1D4ED8',
                              border: '1px solid #BFDBFE',
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            Carregar no Teste
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleCobrancaRule(rule.id)}
                            style={{
                              fontSize: '0.72rem',
                              padding: '4px 10px',
                              borderRadius: '6px',
                              backgroundColor: rule.active ? '#ECFDF5' : '#F1F5F9',
                              color: rule.active ? '#059669' : '#64748B',
                              border: rule.active ? '1px solid #A7F3D0' : '1px solid #CBD5E1',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            {rule.active ? 'Ativa' : 'Pausada'}
                          </button>
                        </div>
                      </div>

                      <div
                        style={{
                          backgroundColor: '#F8FAFC',
                          borderRadius: '8px',
                          padding: '12px',
                          border: '1px solid #E2E8F0',
                          fontSize: '0.82rem',
                          color: '#1E293B',
                          lineHeight: '1.5',
                          whiteSpace: 'pre-wrap',
                          fontFamily: 'system-ui, sans-serif',
                        }}
                      >
                        {rule.template}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Coluna 2: Simulador de Disparo e Live Preview */}
                <div
                  style={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '12px',
                    border: '1px solid #CBD5E1',
                    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)',
                    padding: '20px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '16px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#0F172A', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Sparkles size={18} style={{ color: '#D97706' }} />
                      Simulador de Disparo WhatsApp
                    </h3>
                    <span style={{ fontSize: '0.75rem', color: '#059669', fontWeight: 700 }}>
                      Teste Instantâneo
                    </span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                        Nome do Titular
                      </label>
                      <input
                        value={simName}
                        onChange={(e) => setSimName(e.target.value)}
                        placeholder="Ex: João Silva"
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #CBD5E1',
                          color: '#0F172A',
                          fontSize: '0.82rem',
                          fontWeight: 500,
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                        WhatsApp com DDD
                      </label>
                      <input
                        value={simPhone}
                        onChange={(e) => setSimPhone(e.target.value)}
                        placeholder="Ex: 11999998888"
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #CBD5E1',
                          color: '#0F172A',
                          fontSize: '0.82rem',
                          fontWeight: 500,
                        }}
                      />
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                        Valor da Fatura (R$)
                      </label>
                      <input
                        value={simValue}
                        onChange={(e) => setSimValue(e.target.value)}
                        placeholder="Ex: 149.90"
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #CBD5E1',
                          color: '#0F172A',
                          fontSize: '0.82rem',
                          fontWeight: 500,
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                        Etapa da Régua
                      </label>
                      <select
                        value={simStage}
                        onChange={(e) => setSimStage(e.target.value as CobrancaStage)}
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #CBD5E1',
                          color: '#0F172A',
                          fontSize: '0.82rem',
                          fontWeight: 500,
                        }}
                      >
                        <option value="preventivo">Aviso Preventivo (D-2)</option>
                        <option value="vencimento">Dia do Vencimento (D0)</option>
                        <option value="recuperacao">Recuperação Amigável (D+2)</option>
                        <option value="confirmado">Confirmação Instantânea (D0)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: '0.75rem', color: '#334155', fontWeight: 600, display: 'block', marginBottom: '4px' }}>
                      Descrição do Serviço / Fatura
                    </label>
                    <input
                      value={simDesc}
                      onChange={(e) => setSimDesc(e.target.value)}
                      placeholder="Ex: Agillex Atende Pro (Mensalidade)"
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #CBD5E1',
                        color: '#0F172A',
                        fontSize: '0.82rem',
                        fontWeight: 500,
                      }}
                    />
                  </div>

                  {/* Prévia do WhatsApp (Balão de Conversa) */}
                  <div>
                    <label style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 700, display: 'block', marginBottom: '6px', letterSpacing: '0.05em' }}>
                      Prévia Visual no WhatsApp do Cliente
                    </label>
                    <div
                      style={{
                        backgroundColor: '#0b141a',
                        borderRadius: '10px',
                        padding: '16px',
                        border: '1px solid rgba(255, 255, 255, 0.08)',
                        minHeight: '140px',
                      }}
                    >
                      <div
                        style={{
                          backgroundColor: '#005c4b',
                          color: '#e9edef',
                          borderRadius: '8px 8px 0px 8px',
                          padding: '12px 14px',
                          fontSize: '0.82rem',
                          lineHeight: '1.45',
                          maxWidth: '92%',
                          marginLeft: 'auto',
                          boxShadow: '0 1px 2px rgba(0,0,0,0.3)',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                        }}
                      >
                        {(() => {
                          const activeRule = cobrancaRules.find((r) => r.stage === simStage);
                          const template = activeRule?.template || '';
                          return template
                            .replace(/{nome}/g, simName.trim() || 'Nome do Cliente')
                            .replace(/{valor}/g, simValue.trim() || '0,00')
                            .replace(/{vencimento}/g, 'Hoje')
                            .replace(/{descricao}/g, simDesc.trim() || 'Serviço')
                            .replace(/{pixCopiaECola}/g, '[Chave Pix Copia e Cola]');
                        })()}
                        <div style={{ textAlign: 'right', fontSize: '0.65rem', color: 'rgba(255, 255, 255, 0.6)', marginTop: '6px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px' }}>
                          <span>Agora</span>
                          <CheckCheck size={14} style={{ color: '#53bdeb' }} />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Feedback do Envio */}
                  {simResult && (
                    <div
                      style={{
                        padding: '10px 14px',
                        borderRadius: '8px',
                        backgroundColor: simResult.success ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                        border: simResult.success ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(239, 68, 68, 0.3)',
                        fontSize: '0.8rem',
                        color: simResult.success ? '#34D399' : '#F87171',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      {simResult.success ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                      <span>{simResult.text}</span>
                    </div>
                  )}

                  {/* Botão de Disparo */}
                  <button
                    type="button"
                    onClick={handleSendCobrancaTest}
                    disabled={simLoading || !simPhone}
                    style={{
                      width: '100%',
                      padding: '11px',
                      borderRadius: '8px',
                      backgroundColor: '#10B981',
                      color: '#fff',
                      fontSize: '0.86rem',
                      fontWeight: 700,
                      border: 'none',
                      cursor: simLoading ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      opacity: simLoading ? 0.7 : 1,
                      boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)',
                    }}
                  >
                    {simLoading ? (
                      <>
                        <Loader2 size={18} className="animate-spin" />
                        Disparando WhatsApp...
                      </>
                    ) : (
                      <>
                        <Send size={18} />
                        Disparar Mensagem via WhatsApp
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Tabela de Histórico e Atividades Recentes da Régua */}
              <div
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderRadius: '12px',
                  border: '1px solid var(--border-subtle)',
                  padding: '20px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <div>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#fff', margin: 0 }}>
                      Registro de Notificações Recentes
                    </h3>
                    <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '4px 0 0 0' }}>
                      Logs em tempo real dos disparos realizados via Webhook Asaas e Régua Automática
                    </p>
                  </div>
                  <span style={{ fontSize: '0.75rem', background: 'rgba(255, 255, 255, 0.05)', color: 'var(--text-muted)', padding: '4px 10px', borderRadius: '99px' }}>
                    {cobrancaLogs.length} eventos registrados
                  </span>
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.82rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Cliente</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>WhatsApp</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Descrição / Fatura</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Valor</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Etapa</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Status</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Data / Hora</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cobrancaLogs.length === 0 ? (
                        <tr>
                          <td colSpan={7} style={{ padding: '36px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
                            Nenhuma notificação registrada ainda. As notificações automáticas via webhook Asaas e simulações aparecerão aqui.
                          </td>
                        </tr>
                      ) : (
                        cobrancaLogs.map((log) => (
                          <tr key={log.id} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.04)' }}>
                            <td style={{ padding: '12px 14px', color: '#fff', fontWeight: 600 }}>
                              {log.customerName}
                            </td>
                            <td style={{ padding: '12px 14px', color: 'var(--text-secondary)' }}>
                              {log.customerPhone}
                            </td>
                            <td style={{ padding: '12px 14px', color: 'var(--text-secondary)' }}>
                              {log.description || 'Assinatura AllLogic'}
                            </td>
                            <td style={{ padding: '12px 14px', color: '#34D399', fontWeight: 700 }}>
                              R$ {log.value.toFixed(2).replace('.', ',')}
                            </td>
                            <td style={{ padding: '12px 14px' }}>
                              <span
                                style={{
                                  fontSize: '0.72rem',
                                  padding: '2px 8px',
                                  borderRadius: '99px',
                                  fontWeight: 600,
                                  backgroundColor:
                                    log.stage === 'preventivo' ? 'rgba(59, 130, 246, 0.15)' :
                                    log.stage === 'vencimento' ? 'rgba(245, 158, 11, 0.15)' :
                                    log.stage === 'recuperacao' ? 'rgba(239, 68, 68, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                                  color:
                                    log.stage === 'preventivo' ? '#60A5FA' :
                                    log.stage === 'vencimento' ? '#FBBF24' :
                                    log.stage === 'recuperacao' ? '#F87171' : '#34D399',
                                }}
                              >
                                {log.stage === 'preventivo' ? 'Aviso Preventivo' :
                                 log.stage === 'vencimento' ? 'Vencimento Hoje' :
                                 log.stage === 'recuperacao' ? 'Recuperação' : 'Confirmado'}
                              </span>
                            </td>
                            <td style={{ padding: '12px 14px' }}>
                              <span
                                style={{
                                  fontSize: '0.72rem',
                                  padding: '2px 8px',
                                  borderRadius: '99px',
                                  fontWeight: 600,
                                  backgroundColor: log.status === 'sent' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(59, 130, 246, 0.15)',
                                  color: log.status === 'sent' ? '#34D399' : '#60A5FA',
                                }}
                              >
                                {log.status === 'sent' ? 'Entregue' : 'Simulado'}
                              </span>
                            </td>
                            <td style={{ padding: '12px 14px', color: 'var(--text-muted)' }}>
                              {log.sentAt}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* MÓDULO 5: AGILLEX REPUTAÇÃO */}
          {activeTab === 'reputacao' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              {/* Header do Módulo */}
              <div
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderRadius: '12px',
                  border: '1px solid var(--border-subtle)',
                  padding: '24px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '20px',
                  flexWrap: 'wrap',
                  background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.08) 0%, rgba(20, 24, 33, 0.95) 100%)',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                    <div
                      style={{
                        width: '40px',
                        height: '40px',
                        borderRadius: '10px',
                        backgroundColor: 'rgba(245, 158, 11, 0.15)',
                        border: '1px solid rgba(245, 158, 11, 0.3)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#FBBF24',
                      }}
                    >
                      <Star size={22} />
                    </div>
                    <div>
                      <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff', margin: 0 }}>
                        Agillex Reputação — Acelerador Google 5★
                      </h2>
                      <p style={{ fontSize: '0.8rem', color: '#FBBF24', margin: 0, fontWeight: 600 }}>
                        Filtro Protetor de Reputação (NPS Inteligente) + Respostas com IA para SEO Local
                      </p>
                    </div>
                  </div>
                  <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', maxWidth: '720px', lineHeight: '1.5', margin: 0 }}>
                    Transforme clientes satisfeitos em promotores no Google Maps. Quem dá 4 ou 5 estrelas é direcionado para avaliar publicamente; notas de 1 a 3 são acolhidas internamente pela gerência no WhatsApp, blindando a reputação pública do seu negócio.
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(16, 185, 129, 0.12)',
                      border: '1px solid rgba(16, 185, 129, 0.3)',
                      fontSize: '0.78rem',
                      color: '#34D399',
                      fontWeight: 600,
                    }}
                  >
                    <Shield size={14} />
                    Blindagem Ativa (Anti-Detrator)
                  </div>
                  <a
                    href={reputacaoConfig.googleReviewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '8px 14px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(245, 158, 11, 0.12)',
                      border: '1px solid rgba(245, 158, 11, 0.3)',
                      fontSize: '0.78rem',
                      color: '#FBBF24',
                      fontWeight: 600,
                      textDecoration: 'none',
                    }}
                  >
                    <ExternalLink size={14} />
                    Link Google Maps
                  </a>
                </div>
              </div>

              {/* Cards de Métricas e KPIs */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                <div
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderRadius: '12px',
                    border: '1px solid var(--border-subtle)',
                    padding: '18px 20px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 500 }}>Nota Média no Google</span>
                    <Star size={18} style={{ color: '#FBBF24' }} />
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#FBBF24', letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {reputacaoMetrics.answeredTotal > 0 ? reputacaoMetrics.averageRating.toFixed(1) : '—'} <span style={{ fontSize: '1.1rem', color: '#F59E0B' }}>★★★★★</span>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#10B981', marginTop: '6px', fontWeight: 600 }}>
                    {reputacaoMetrics.answeredTotal > 0 ? `${reputacaoMetrics.answeredTotal} avaliações coletadas` : 'Aguardando primeiras respostas NPS'}
                  </div>
                </div>

                <div
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderRadius: '12px',
                    border: '1px solid var(--border-subtle)',
                    padding: '18px 20px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 500 }}>Avaliações 5★ Coletadas</span>
                    <Award size={18} style={{ color: '#10B981' }} />
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#fff', letterSpacing: '-0.02em' }}>
                    {reputacaoMetrics.fiveStarCount}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#10B981', marginTop: '6px', fontWeight: 600 }}>
                    ↑ +{reputacaoMetrics.answeredThisMonth} respondidas neste mês
                  </div>
                </div>

                <div
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderRadius: '12px',
                    border: '1px solid var(--border-subtle)',
                    padding: '18px 20px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 500 }}>Taxa de Promotores</span>
                    <TrendingUp size={18} style={{ color: '#60A5FA' }} />
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#60A5FA', letterSpacing: '-0.02em' }}>
                    {reputacaoMetrics.promotersPct}%
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#60A5FA', marginTop: '6px', fontWeight: 600 }}>
                    Respostas via WhatsApp e Link NPS
                  </div>
                </div>

                <div
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderRadius: '12px',
                    border: '1px solid var(--border-subtle)',
                    padding: '18px 20px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 500 }}>Detratores Blindados</span>
                    <Shield size={18} style={{ color: '#A78BFA' }} />
                  </div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 800, color: '#C4B5FD', letterSpacing: '-0.02em' }}>
                    {reputacaoMetrics.detractorsCount}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#A78BFA', marginTop: '6px', fontWeight: 600 }}>
                    Tratamento sigiloso interno (notas 1–3)
                  </div>
                </div>
              </div>

              {/* Grid Principal: Simulador da Blindagem (Esquerda) vs Gerador IA para Google (Direita) */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: '20px' }}>
                {/* Coluna 1: O Filtro Protetor de Reputação (NPS Inteligente) */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderRadius: '12px',
                    border: '1px solid var(--border-subtle)',
                    padding: '20px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '16px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#fff', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Shield size={18} style={{ color: '#FBBF24' }} />
                      Simulador do Filtro de Blindagem
                    </h3>
                    <span style={{ fontSize: '0.72rem', color: '#FBBF24', fontWeight: 600 }}>
                      NPS Inteligente
                    </span>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                        Nome do Cliente
                      </label>
                      <input
                        value={repSimName}
                        onChange={(e) => setRepSimName(e.target.value)}
                        placeholder="Ex: João da Silva"
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          color: '#fff',
                          fontSize: '0.82rem',
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                        WhatsApp com DDD
                      </label>
                      <input
                        value={repSimPhone}
                        onChange={(e) => setRepSimPhone(e.target.value)}
                        placeholder="Ex: 11999998888"
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          color: '#fff',
                          fontSize: '0.82rem',
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                      Serviço Concluído
                    </label>
                    <input
                      value={repSimService}
                      onChange={(e) => setRepSimService(e.target.value)}
                      placeholder="Ex: Agillex Atende Pro"
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--bg-surface-elevated)',
                        border: '1px solid var(--border-subtle)',
                        color: '#fff',
                        fontSize: '0.82rem',
                      }}
                    />
                  </div>

                  {/* Seletor Interativo de Nota de 1 a 5 estrelas */}
                  <div>
                    <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>
                      Selecione a Nota que o cliente respondeu no WhatsApp:
                    </label>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={() => setRepSimRating(star)}
                          style={{
                            flex: 1,
                            padding: '10px 4px',
                            borderRadius: '8px',
                            border: repSimRating === star ? '2px solid #F59E0B' : '1px solid var(--border-subtle)',
                            backgroundColor: repSimRating === star ? 'rgba(245, 158, 11, 0.2)' : 'var(--bg-surface-elevated)',
                            color: repSimRating === star ? '#FBBF24' : 'var(--text-muted)',
                            fontWeight: 700,
                            fontSize: '0.9rem',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: '2px',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          <Star size={18} fill={repSimRating >= star ? '#F59E0B' : 'none'} color="#F59E0B" />
                          <span>{star}★</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Card Explicativo da Bifurcação do Filtro */}
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      backgroundColor: repSimRating >= 4 ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                      border: repSimRating >= 4 ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(239, 68, 68, 0.3)',
                      fontSize: '0.78rem',
                      lineHeight: '1.45',
                    }}
                  >
                    {repSimRating >= 4 ? (
                      <div style={{ color: '#34D399', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                        <span style={{ fontSize: '1rem' }}>🎉</span>
                        <div>
                          <strong>PROMOTOR DETECTADO ({repSimRating} Estrelas):</strong>
                          <br />
                          O cliente recebe uma mensagem de comemoração e o <strong>link direto para avaliar com 5 estrelas no Google Meu Negócio</strong>.
                        </div>
                      </div>
                    ) : (
                      <div style={{ color: '#F87171', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                        <span style={{ fontSize: '1rem' }}>🛡️</span>
                        <div>
                          <strong>BLINDAGEM ATIVADA ({repSimRating} Estrelas - Atenção):</strong>
                          <br />
                          O link público do Google <strong>NUNCA</strong> é enviado. O cliente recebe acolhimento privado da gerência para resolver a insatisfação internamente, preservando sua nota 5★ no Google Maps!
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Prévia do Balão do WhatsApp */}
                  <div>
                    <label style={{ fontSize: '0.72rem', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 700, display: 'block', marginBottom: '6px', letterSpacing: '0.05em' }}>
                      Resposta Automática Entregue no WhatsApp:
                    </label>
                    <div
                      style={{
                        backgroundColor: '#0b141a',
                        borderRadius: '10px',
                        padding: '16px',
                        border: '1px solid rgba(255, 255, 255, 0.08)',
                      }}
                    >
                      <div
                        style={{
                          backgroundColor: '#005c4b',
                          color: '#e9edef',
                          borderRadius: '8px 8px 0px 8px',
                          padding: '12px 14px',
                          fontSize: '0.82rem',
                          lineHeight: '1.45',
                          maxWidth: '92%',
                          marginLeft: 'auto',
                          boxShadow: '0 1px 2px rgba(0,0,0,0.3)',
                          whiteSpace: 'pre-wrap',
                          wordBreak: 'break-word',
                        }}
                      >
                        {repSimRating >= 4 ? (
                          <>
                            Uau, que alegria! Ficamos honrados com a sua avaliação de *{repSimRating} estrelas* ({'⭐'.repeat(repSimRating)}), *{repSimName}*! 🌟🥰
                            {'\n\n'}
                            Você poderia nos fazer um grande favor? Dedique apenas 30 segundos para deixar essas {repSimRating} estrelas no nosso *Google Meu Negócio*! Isso ajuda pessoas como você a encontrarem nossos serviços:
                            {'\n\n'}
                            👉 *Toque aqui para avaliar no Google:*
                            {'\n'}
                            {reputacaoConfig.googleReviewUrl}
                            {'\n\n'}
                            Muito obrigado pela parceria e conte sempre conosco! 🚀
                          </>
                        ) : (
                          <>
                            Olá, *{repSimName}*. Sentimos muito por não termos superado suas expectativas hoje. 😔
                            {'\n\n'}
                            Para nós da *{reputacaoConfig.businessName}*, a sua satisfação é prioridade absoluta.
                            {'\n\n'}
                            Poderia nos contar brevemente o que aconteceu ou o que podemos melhorar? Nossa gerência já foi notificada e vai acompanhar seu caso pessoalmente para solucionar qualquer detalhe.
                            {'\n\n'}
                            Estamos 100% à sua disposição aqui pelo WhatsApp.
                          </>
                        )}
                        <div style={{ textAlign: 'right', fontSize: '0.65rem', color: 'rgba(255, 255, 255, 0.6)', marginTop: '6px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '4px' }}>
                          <span>14:45</span>
                          <CheckCheck size={14} style={{ color: '#53bdeb' }} />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Feedback do Envio */}
                  {repSimResult && (
                    <div
                      style={{
                        padding: '10px 14px',
                        borderRadius: '8px',
                        backgroundColor: repSimResult.success ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                        border: repSimResult.success ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid rgba(239, 68, 68, 0.3)',
                        fontSize: '0.8rem',
                        color: repSimResult.success ? '#34D399' : '#F87171',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      {repSimResult.success ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                      <span>{repSimResult.text}</span>
                    </div>
                  )}

                  {/* Botão de Disparo */}
                  <button
                    type="button"
                    onClick={handleSendReputacaoSurvey}
                    disabled={repSimLoading || !repSimPhone}
                    style={{
                      width: '100%',
                      padding: '11px',
                      borderRadius: '8px',
                      backgroundColor: '#F59E0B',
                      color: '#000',
                      fontSize: '0.86rem',
                      fontWeight: 700,
                      border: 'none',
                      cursor: repSimLoading ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      opacity: repSimLoading ? 0.7 : 1,
                      boxShadow: '0 4px 12px rgba(245, 158, 11, 0.25)',
                    }}
                  >
                    {repSimLoading ? (
                      <>
                        <Loader2 size={18} className="animate-spin" />
                        Disparando Pesquisa...
                      </>
                    ) : (
                      <>
                        <Send size={18} />
                        Disparar Pesquisa no WhatsApp
                      </>
                    )}
                  </button>
                </div>

                {/* Coluna 2: Gerador de Respostas com IA para Google Maps (SEO Local) */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderRadius: '12px',
                    border: '1px solid var(--border-subtle)',
                    padding: '20px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '16px',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#fff', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Bot size={18} style={{ color: '#60A5FA' }} />
                      Respostas com IA para Google Maps
                    </h3>
                    <span style={{ fontSize: '0.72rem', color: '#60A5FA', fontWeight: 600 }}>
                      SEO Local
                    </span>
                  </div>

                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>
                    Responder às avaliações no Google Meu Negócio incluindo termos de busca e localização eleva o perfil da empresa para o Top 3 do Google Maps.
                  </p>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                        Autor da Avaliação no Google
                      </label>
                      <input
                        value={reviewAuthor}
                        onChange={(e) => setReviewAuthor(e.target.value)}
                        placeholder="Ex: Gabriel Siqueira"
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          color: '#fff',
                          fontSize: '0.82rem',
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                        Nota Concedida
                      </label>
                      <select
                        value={reviewRating}
                        onChange={(e) => setReviewRating(Number(e.target.value))}
                        style={{
                          width: '100%',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          backgroundColor: 'var(--bg-surface-elevated)',
                          border: '1px solid var(--border-subtle)',
                          color: '#fff',
                          fontSize: '0.82rem',
                        }}
                      >
                        <option value={5}>5 Estrelas (Excelente)</option>
                        <option value={4}>4 Estrelas (Muito Bom)</option>
                        <option value={3}>3 Estrelas (Regular)</option>
                        <option value={2}>2 Estrelas (Ruim)</option>
                        <option value={1}>1 Estrela (Péssimo)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                      Comentário Deixado pelo Cliente
                    </label>
                    <textarea
                      rows={3}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder="Cole aqui o texto da avaliação recebida no Google Maps..."
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--bg-surface-elevated)',
                        border: '1px solid var(--border-subtle)',
                        color: '#fff',
                        fontSize: '0.82rem',
                        resize: 'vertical',
                      }}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleGenerateAiReply}
                    disabled={aiReplyLoading || !reviewAuthor}
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(59, 130, 246, 0.15)',
                      border: '1px solid rgba(59, 130, 246, 0.35)',
                      color: '#60A5FA',
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      cursor: aiReplyLoading ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                    }}
                  >
                    {aiReplyLoading ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        Escrevendo Resposta com IA...
                      </>
                    ) : (
                      <>
                        <Sparkles size={16} />
                        Gerar Resposta com IA (SEO Local)
                      </>
                    )}
                  </button>

                  {/* Resposta Gerada pela IA */}
                  {aiGeneratedReply && (
                    <div
                      style={{
                        backgroundColor: 'rgba(0, 0, 0, 0.4)',
                        borderRadius: '10px',
                        padding: '16px',
                        border: '1px solid rgba(59, 130, 246, 0.25)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.74rem', color: '#60A5FA', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                          Resposta Sugerida para Colar no Google:
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof navigator !== 'undefined' && navigator.clipboard) {
                              navigator.clipboard.writeText(aiGeneratedReply);
                              setReplyCopied(true);
                              setTimeout(() => setReplyCopied(false), 2500);
                            }
                          }}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '6px',
                            backgroundColor: replyCopied ? 'rgba(16, 185, 129, 0.2)' : 'rgba(255, 255, 255, 0.08)',
                            color: replyCopied ? '#34D399' : '#fff',
                            border: replyCopied ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid var(--border-subtle)',
                            fontSize: '0.72rem',
                            fontWeight: 600,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            cursor: 'pointer',
                          }}
                        >
                          {replyCopied ? <Check size={14} /> : <Copy size={14} />}
                          {replyCopied ? 'Copiado!' : 'Copiar Resposta'}
                        </button>
                      </div>

                      <p style={{ fontSize: '0.82rem', color: '#E2E8F0', lineHeight: '1.5', margin: 0, fontStyle: 'italic' }}>
                        &ldquo;{aiGeneratedReply}&rdquo;
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Tabela de Feedbacks Recebidos */}
              <div
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderRadius: '12px',
                  border: '1px solid var(--border-subtle)',
                  padding: '20px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <div>
                    <h3 style={{ fontSize: '1rem', fontWeight: 700, color: '#fff', margin: 0 }}>
                      Mural de Feedbacks & Reputação
                    </h3>
                    <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '4px 0 0 0' }}>
                      Respostas dos clientes pós-atendimento e status do encaminhamento ao Google Maps
                    </p>
                  </div>
                  <span style={{ fontSize: '0.75rem', background: 'rgba(255, 255, 255, 0.05)', color: 'var(--text-muted)', padding: '4px 10px', borderRadius: '99px' }}>
                    {reputacaoFeedbacks.length} avaliações registradas
                  </span>
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.82rem' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Cliente</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Serviço</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Nota</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Classificação</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Comentário</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Destino</th>
                        <th style={{ padding: '10px 14px', fontWeight: 600 }}>Data / Hora</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reputacaoFeedbacks.length === 0 && (
                        <tr>
                          <td colSpan={7} style={{ padding: '24px 14px', color: 'var(--text-muted)', textAlign: 'center' }}>
                            Nenhum feedback recebido ainda.
                          </td>
                        </tr>
                      )}
                      {reputacaoFeedbacks.map((item) => (
                        <tr key={item.id} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.04)' }}>
                          <td style={{ padding: '12px 14px', color: '#fff', fontWeight: 600 }}>
                            {item.customerName}
                          </td>
                          <td style={{ padding: '12px 14px', color: 'var(--text-secondary)' }}>
                            {item.serviceName || 'Geral'}
                          </td>
                          <td style={{ padding: '12px 14px', color: '#FBBF24', fontWeight: 700 }}>
                            {'⭐'.repeat(item.rating)} ({item.rating}/5)
                          </td>
                          <td style={{ padding: '12px 14px' }}>
                            <span
                              style={{
                                fontSize: '0.72rem',
                                padding: '2px 8px',
                                borderRadius: '99px',
                                fontWeight: 600,
                                backgroundColor:
                                  item.category === 'promotor' ? 'rgba(16, 185, 129, 0.15)' :
                                  item.category === 'neutro' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                                color:
                                  item.category === 'promotor' ? '#34D399' :
                                  item.category === 'neutro' ? '#FBBF24' : '#F87171',
                              }}
                            >
                              {item.category === 'promotor' ? 'Promotor 5★' :
                               item.category === 'neutro' ? 'Neutro' : 'Detrator (Blindado)'}
                            </span>
                          </td>
                          <td style={{ padding: '12px 14px', color: '#E2E8F0', maxWidth: '280px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.comment}>
                            {item.comment || 'Sem comentário adicional.'}
                          </td>
                          <td style={{ padding: '12px 14px' }}>
                            <span
                              style={{
                                fontSize: '0.72rem',
                                padding: '2px 8px',
                                borderRadius: '99px',
                                fontWeight: 600,
                                backgroundColor: item.googleReviewClicked ? 'rgba(59, 130, 246, 0.15)' : 'rgba(167, 139, 250, 0.15)',
                                color: item.googleReviewClicked ? '#60A5FA' : '#C4B5FD',
                              }}
                            >
                              {item.googleReviewClicked ? 'Google Maps' : 'Atendimento Privado'}
                            </span>
                          </td>
                          <td style={{ padding: '12px 14px', color: 'var(--text-muted)' }}>
                            {item.createdAt}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* MÓDULO 6: AGILLEX GED (GESTÃO ELETRÔNICA DE DOCUMENTOS COM IA) */}
          {activeTab === 'ged' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              {/* Header do Módulo */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '16px',
                  backgroundColor: 'var(--bg-surface)',
                  padding: '20px 24px',
                  borderRadius: '12px',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
                    <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: 'rgba(56, 189, 248, 0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#38BDF8' }}>
                      <FolderOpen size={18} />
                    </div>
                    <h2 style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff', margin: 0 }}>
                      Agillex GED — Gestão Eletrônica de Documentos & OCR
                    </h2>
                    <span style={{ fontSize: '0.72rem', backgroundColor: '#0284C7', color: '#fff', padding: '2px 8px', borderRadius: '99px', fontWeight: 700 }}>
                      IA ATIVA
                    </span>
                  </div>
                  <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', margin: 0 }}>
                    Centralize contratos, certidões e laudos em nuvem segura com leitura automática de textos por IA e alertas ativos de vencimento no WhatsApp.
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <select
                    value={gedCategoryUpload}
                    onChange={(e) => setGedCategoryUpload(e.target.value as any)}
                    style={{
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      color: 'var(--text-primary)',
                      fontSize: '0.8rem',
                    }}
                  >
                    <option value="contrato">Contrato</option>
                    <option value="certidao">Certidão</option>
                    <option value="nota_fiscal">Nota Fiscal</option>
                    <option value="laudo">Laudo</option>
                    <option value="outro">Outro</option>
                  </select>
                  <input
                    type="date"
                    value={gedExpiresUpload}
                    onChange={(e) => setGedExpiresUpload(e.target.value)}
                    title="Data de vencimento (opcional)"
                    style={{
                      padding: '7px 10px',
                      borderRadius: '8px',
                      border: '1px solid var(--border-subtle)',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      color: 'var(--text-primary)',
                      fontSize: '0.8rem',
                    }}
                  />
                  <label
                    style={{
                      padding: '9px 16px',
                      borderRadius: '8px',
                      backgroundColor: '#0284C7',
                      color: '#fff',
                      fontSize: '0.84rem',
                      fontWeight: 600,
                      border: 'none',
                      cursor: gedUploading ? 'wait' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      boxShadow: '0 4px 12px rgba(2, 132, 199, 0.3)',
                    }}
                  >
                    <input
                      type="file"
                      disabled={gedUploading}
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setGedUploading(true);
                        try {
                          const fd = new FormData();
                          fd.append('orgId', activeOrgId);
                          fd.append('title', file.name);
                          fd.append('category', gedCategoryUpload);
                          if (gedExpiresUpload) fd.append('expiresAt', gedExpiresUpload);
                          fd.append('file', file);
                          const res = await fetch('/api/ged', { method: 'POST', body: fd });
                          const data = await res.json();
                          if (res.ok && data?.document) {
                            setGedDocuments((prev) => [data.document, ...prev]);
                            setGedStorageUsedBytes((prev) => prev + Number(data.document.sizeBytes || file.size));
                            setGedExpiresUpload('');
                          } else {
                            alert(data?.error || 'Falha ao enviar documento.');
                          }
                        } finally {
                          setGedUploading(false);
                        }
                      }}
                    />
                    <UploadCloud size={16} />
                    {gedUploading ? 'Enviando...' : 'Fazer Upload & Arquivar'}
                  </label>
                </div>
              </div>

              {/* Cards de Métricas do GED */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                <div style={{ backgroundColor: 'var(--bg-surface)', padding: '16px 20px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Armazenamento em Nuvem</span>
                  <div style={{ fontSize: '1.35rem', fontWeight: 800, color: 'var(--text-primary)', marginTop: '4px' }}>
                    {(gedStorageUsedBytes / (1024 * 1024)).toFixed(2)} MB{' '}
                    <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 400 }}>
                      / {Math.round(gedStorageLimitBytes / (1024 * 1024 * 1024))} GB
                    </span>
                  </div>
                  <div style={{ width: '100%', height: '6px', backgroundColor: 'rgba(255, 255, 255, 0.08)', borderRadius: '99px', marginTop: '10px', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${Math.min(100, Math.max(2, (gedStorageUsedBytes / Math.max(1, gedStorageLimitBytes)) * 100))}%`,
                        height: '100%',
                        backgroundColor: '#38BDF8',
                      }}
                    />
                  </div>
                </div>

                <div style={{ backgroundColor: 'var(--bg-surface)', padding: '16px 20px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Documentos Catalogados</span>
                  <div style={{ fontSize: '1.6rem', fontWeight: 800, color: '#38BDF8', marginTop: '4px' }}>
                    {gedDocuments.length}
                  </div>
                  <span style={{ fontSize: '0.75rem', color: '#34D399', fontWeight: 500 }}>100% indexados com OCR</span>
                </div>

                <div style={{ backgroundColor: 'var(--bg-surface)', padding: '16px 20px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Certidões & Contratos Válidos</span>
                  <div style={{ fontSize: '1.6rem', fontWeight: 800, color: '#34D399', marginTop: '4px' }}>
                    {gedDocuments.filter((d) => d.status === 'valido').length}
                  </div>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Conformidade jurídica ativa</span>
                </div>

                <div style={{ backgroundColor: 'var(--bg-surface)', padding: '16px 20px', borderRadius: '12px', border: '1px solid var(--border-subtle)' }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: 600 }}>Alertas de Vencimento Próximo</span>
                  <div style={{ fontSize: '1.6rem', fontWeight: 800, color: '#FBBF24', marginTop: '4px' }}>
                    {gedDocuments.filter((d) => d.status === 'alerta_vencimento').length}
                  </div>
                  <span style={{ fontSize: '0.75rem', color: '#FBBF24', fontWeight: 500 }}>Notificação ativa WhatsApp</span>
                </div>
              </div>

              {/* Tabela de Documentos do GED */}
              <div style={{ backgroundColor: 'var(--bg-surface)', borderRadius: '12px', border: '1px solid var(--border-subtle)', overflow: 'hidden' }}>
                <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: '240px' }}>
                    <Search size={16} style={{ color: 'var(--text-muted)' }} />
                    <input
                      type="text"
                      placeholder="Pesquisar por nome, palavra-chave no texto ou CPF/CNPJ via OCR..."
                      value={gedSearch}
                      onChange={(e) => setGedSearch(e.target.value)}
                      style={{
                        width: '100%',
                        backgroundColor: 'transparent',
                        border: 'none',
                        color: 'var(--text-primary)',
                        fontSize: '0.84rem',
                        outline: 'none',
                      }}
                    />
                  </div>

                  <div style={{ display: 'flex', gap: '6px' }}>
                    {(['todos', 'contrato', 'certidao', 'laudo'] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setGedCategoryFilter(cat)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '6px',
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          border: 'none',
                          cursor: 'pointer',
                          backgroundColor: gedCategoryFilter === cat ? '#0284C7' : 'rgba(255, 255, 255, 0.05)',
                          color: gedCategoryFilter === cat ? '#fff' : 'var(--text-secondary)',
                          textTransform: 'capitalize',
                        }}
                      >
                        {cat === 'todos' ? 'Todos os Arquivos' : cat === 'certidao' ? 'Certidões CND' : cat + 's'}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                        <th style={{ padding: '12px 16px', fontWeight: 600 }}>Documento & Arquivo</th>
                        <th style={{ padding: '12px 16px', fontWeight: 600 }}>Categoria</th>
                        <th style={{ padding: '12px 16px', fontWeight: 600 }}>Extração OCR com IA</th>
                        <th style={{ padding: '12px 16px', fontWeight: 600 }}>Validade / Vencimento</th>
                        <th style={{ padding: '12px 16px', fontWeight: 600 }}>Status</th>
                        <th style={{ padding: '12px 16px', fontWeight: 600 }}>WhatsApp</th>
                        <th style={{ padding: '12px 16px', fontWeight: 600, textAlign: 'right' }}>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {gedDocuments
                        .filter((d) => {
                          if (gedCategoryFilter !== 'todos' && d.category !== gedCategoryFilter) return false;
                          if (!gedSearch.trim()) return true;
                          const q = gedSearch.toLowerCase();
                          return d.title.toLowerCase().includes(q) || (d.ocrExtractedText && d.ocrExtractedText.toLowerCase().includes(q));
                        })
                        .map((doc) => (
                          <tr key={doc.id} style={{ borderBottom: '1px solid rgba(255, 255, 255, 0.04)' }}>
                            <td style={{ padding: '14px 16px' }}>
                              <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{doc.title}</div>
                              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                                {doc.fileName} • {doc.fileSize} • Enviado {doc.uploadedAt}
                              </div>
                            </td>
                            <td style={{ padding: '14px 16px' }}>
                              <span
                                style={{
                                  fontSize: '0.72rem',
                                  padding: '2px 8px',
                                  borderRadius: '6px',
                                  backgroundColor: 'rgba(255, 255, 255, 0.06)',
                                  color: 'var(--text-secondary)',
                                  textTransform: 'uppercase',
                                  fontWeight: 600,
                                }}
                              >
                                {doc.category}
                              </span>
                            </td>
                            <td style={{ padding: '14px 16px', maxWidth: '300px' }}>
                              <div
                                style={{
                                  fontSize: '0.75rem',
                                  color: 'var(--text-secondary)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                                title={doc.ocrExtractedText}
                              >
                                <Sparkles size={12} style={{ display: 'inline', marginRight: '4px', color: '#38BDF8' }} />
                                {doc.ocrExtractedText || 'Processando OCR...'}
                              </div>
                            </td>
                            <td style={{ padding: '14px 16px', color: doc.expiresAt ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                              {doc.expiresAt ? new Date(doc.expiresAt + 'T00:00:00').toLocaleDateString('pt-BR') : 'Sem expiração'}
                            </td>
                            <td style={{ padding: '14px 16px' }}>
                              <span
                                style={{
                                  fontSize: '0.72rem',
                                  padding: '3px 10px',
                                  borderRadius: '99px',
                                  fontWeight: 600,
                                  backgroundColor:
                                    doc.status === 'valido' ? 'rgba(16, 185, 129, 0.15)' :
                                    doc.status === 'alerta_vencimento' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                                  color:
                                    doc.status === 'valido' ? '#34D399' :
                                    doc.status === 'alerta_vencimento' ? '#FBBF24' : '#F87171',
                                }}
                              >
                                {doc.status === 'valido' ? 'Válido' :
                                 doc.status === 'alerta_vencimento' ? 'Vence em Breve' : 'Expirado'}
                              </span>
                            </td>
                            <td style={{ padding: '14px 16px' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                <span style={{ fontSize: '0.75rem', color: doc.whatsappSynced ? '#34D399' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                  <CheckCircle2 size={13} style={{ color: doc.whatsappSynced ? '#34D399' : 'var(--text-muted)' }} />
                                  {doc.whatsappSynced ? 'Recebido WhatsApp' : 'Painel Web'}
                                </span>
                                {doc.signatureStatus === 'signed' ? (
                                  <span style={{ fontSize: '0.68rem', color: '#10B981', fontWeight: 700 }}>
                                    ✓ Assinado ({doc.signerName || 'Digital'})
                                  </span>
                                ) : doc.signatureStatus === 'pending' ? (
                                  <span style={{ fontSize: '0.68rem', color: '#FBBF24', fontWeight: 600 }}>
                                    ⏳ Aguardando assinatura
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td style={{ padding: '14px 16px', textAlign: 'right', display: 'flex', justifyContent: 'flex-end', gap: '6px', flexWrap: 'wrap' }}>
                              <a
                                href={`/api/ged/${encodeURIComponent(doc.id)}/download?orgId=${encodeURIComponent(activeOrgId)}`}
                                target="_blank"
                                rel="noreferrer"
                                style={{
                                  padding: '5px 10px',
                                  borderRadius: '6px',
                                  backgroundColor: 'rgba(16, 185, 129, 0.15)',
                                  border: '1px solid rgba(16, 185, 129, 0.3)',
                                  color: '#34D399',
                                  fontSize: '0.72rem',
                                  fontWeight: 600,
                                  textDecoration: 'none',
                                }}
                              >
                                Baixar
                              </a>
                              <button
                                type="button"
                                onClick={() => alert(`Documento: ${doc.title}\nSHA-256: ${doc.sha256Hash || 'N/D'}\n\nTexto Extraído:\n${doc.ocrExtractedText || 'Sem texto extraído.'}`)}
                                style={{
                                  padding: '5px 10px',
                                  borderRadius: '6px',
                                  backgroundColor: 'rgba(56, 189, 248, 0.15)',
                                  border: '1px solid rgba(56, 189, 248, 0.3)',
                                  color: '#38BDF8',
                                  fontSize: '0.72rem',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                Ver OCR
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const signerName = prompt('Nome completo do signatário:') || '';
                                  if (!signerName.trim()) return;
                                  const signerPhone = prompt('WhatsApp do signatário (com DDD):') || '';
                                  if (!signerPhone.trim()) return;
                                  const res = await fetch('/api/ged/sign', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ orgId: activeOrgId, documentId: doc.id, signerName: signerName.trim(), signerPhone: signerPhone.trim() }),
                                  });
                                  const d = await res.json();
                                  if (res.ok && d?.signUrl) {
                                    setGedDocuments((prev) => prev.map((x) => (x.id === doc.id ? { ...x, signatureStatus: 'pending', signatureToken: d.token } : x)));
                                    alert(`${d.delivered ? 'Link enviado via WhatsApp!' : 'Link gerado com sucesso!'}\n\n${d.signUrl}`);
                                  } else {
                                    alert(d?.error || 'Erro ao enviar assinatura.');
                                  }
                                }}
                                style={{
                                  padding: '5px 10px',
                                  borderRadius: '6px',
                                  backgroundColor: 'rgba(139, 92, 246, 0.15)',
                                  border: '1px solid rgba(139, 92, 246, 0.3)',
                                  color: '#A78BFA',
                                  fontSize: '0.72rem',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                Assinar
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  const r = await fetch(`/api/ged?id=${encodeURIComponent(doc.id)}&orgId=${encodeURIComponent(activeOrgId)}`, { method: 'DELETE' });
                                  if (r.ok) {
                                    setGedDocuments((prev) => prev.filter((d) => d.id !== doc.id));
                                    setGedStorageUsedBytes((prev) => Math.max(0, prev - Number(doc.sizeBytes || 0)));
                                  }
                                }}
                                style={{
                                  padding: '5px 8px',
                                  borderRadius: '6px',
                                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                                  border: '1px solid rgba(239, 68, 68, 0.3)',
                                  color: '#EF4444',
                                  fontSize: '0.72rem',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                                title="Excluir documento"
                              >
                                <Trash2 size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* MODAL DE TUTORIAL CONTEXTUAL POR MÓDULO */}
      <ProductTutorialModal
        activeTab={activeTab}
        isOpen={tutorialModalOpen}
        onClose={() => setTutorialModalOpen(false)}
      />

      {/* BARRA INFERIOR DE NAVEGAÇÃO RÁPIDA NO MOBILE */}
      <nav className="mobile-bottom-nav" aria-label="Navegação rápida mobile">
        {currentOrg.modules?.agenda && (
          <button
            type="button"
            onClick={() => handleTabChange('agenda')}
            className={`mobile-bottom-nav-btn ${activeTab === 'agenda' ? 'active' : ''}`}
          >
            <Calendar size={18} />
            <span>Agenda</span>
          </button>
        )}
        {currentOrg.modules?.atendimento && (
          <button
            type="button"
            onClick={() => handleTabChange('livechat')}
            className={`mobile-bottom-nav-btn ${activeTab === 'livechat' ? 'active' : ''}`}
          >
            <MessageSquare size={18} />
            <span>Chat</span>
          </button>
        )}
        {currentOrg.modules?.crm ? (
          <button
            type="button"
            onClick={() => handleTabChange('kanban')}
            className={`mobile-bottom-nav-btn ${activeTab === 'kanban' ? 'active' : ''}`}
          >
            <Kanban size={18} />
            <span>CRM</span>
          </button>
        ) : currentOrg.modules?.cobranca ? (
          <button
            type="button"
            onClick={() => handleTabChange('cobranca')}
            className={`mobile-bottom-nav-btn ${activeTab === 'cobranca' ? 'active' : ''}`}
          >
            <Receipt size={18} />
            <span>Cobrança</span>
          </button>
        ) : currentOrg.modules?.reputacao ? (
          <button
            type="button"
            onClick={() => handleTabChange('reputacao')}
            className={`mobile-bottom-nav-btn ${activeTab === 'reputacao' ? 'active' : ''}`}
          >
            <Star size={18} />
            <span>Reputação</span>
          </button>
        ) : currentOrg.modules?.ged ? (
          <button
            type="button"
            onClick={() => handleTabChange('ged')}
            className={`mobile-bottom-nav-btn ${activeTab === 'ged' ? 'active' : ''}`}
          >
            <FolderOpen size={18} />
            <span>Docs</span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setMobileSidebarOpen(true)}
          className="mobile-bottom-nav-btn"
        >
          <Menu size={18} />
          <span>Menu</span>
        </button>
      </nav>

      {/* MODAL ADICIONAR NOVO LEAD */}
      {newLeadModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100,
          }}
        >
          <div
            style={{
              width: '420px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hover)',
              borderRadius: '14px',
              padding: '24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '16px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#fff' }}>Adicionar Novo Lead</h3>
              <button onClick={() => setNewLeadModalOpen(false)} style={{ color: 'var(--text-muted)', fontSize: '1.2rem' }}>&times;</button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const formData = new FormData(e.currentTarget);
                const name = formData.get('name') as string;
                const phone = formData.get('phone') as string;
                const whatsapp = (formData.get('whatsapp') as string)?.trim() || undefined;
                const service = formData.get('service') as string;

                if (name && phone) {
                  const newLead: Lead = {
                    id: 'lead-' + Date.now(),
                    orgId: activeOrgId,
                    name,
                    phone,
                    whatsapp,
                    avatar: '',
                    status: 'novo',
                    tags: ['Manual', 'WhatsApp'],
                    serviceInterest: service || 'Interesse Geral',
                    lastMessage: 'Lead cadastrado manualmente no CRM.',
                    lastMessageTime: 'Agora',
                    aiPaused: false,
                    unreadCount: 0,
                    createdAt: new Date().toISOString(),
                  };
                  setLeads((prev) => [...prev, newLead]);
                  setSelectedLeadId(newLead.id);
                  setNewLeadModalOpen(false);
                }
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
            >
              <div>
                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Nome Completo</label>
                <input required name="name" placeholder="Ex: Rodrigo Tavares" style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', color: '#fff', fontSize: '0.85rem' }} />
              </div>
              <div>
                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Telefone Principal (Fixo / Geral)</label>
                <input required name="phone" placeholder="Ex: (11) 4782-2686" style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', color: '#fff', fontSize: '0.85rem' }} />
              </div>
              <div>
                <label style={{ fontSize: '0.78rem', color: '#34D399', fontWeight: 600, display: 'block', marginBottom: '4px' }}>WhatsApp Direto (Opcional se diferente)</label>
                <input name="whatsapp" placeholder="Ex: (11) 99999-8888" style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid rgba(16, 185, 129, 0.3)', color: '#fff', fontSize: '0.85rem' }} />
              </div>
              <div>
                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>Serviço de Interesse</label>
                <input name="service" placeholder="Ex: Consulta ou Consultoria" style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-subtle)', color: '#fff', fontSize: '0.85rem' }} />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
                <button type="button" onClick={() => setNewLeadModalOpen(false)} style={{ padding: '8px 14px', borderRadius: '8px', backgroundColor: 'transparent', color: 'var(--text-secondary)', fontSize: '0.82rem' }}>Cancelar</button>
                <button type="submit" style={{ padding: '8px 16px', borderRadius: '8px', backgroundColor: '#10B981', color: '#fff', fontSize: '0.82rem', fontWeight: 600 }}>Salvar Lead</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PROSPECTAR LEADS GOOGLE MAPS */}
      {prospectorModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 115,
            padding: '16px',
          }}
          onClick={() => {
            if (!isProspecting) setProspectorModalOpen(false);
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '500px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid rgba(99, 102, 241, 0.35)',
              borderRadius: '16px',
              padding: '24px',
              display: 'flex',
              flexDirection: 'column',
              gap: '18px',
              boxShadow: '0 25px 60px rgba(0, 0, 0, 0.7), 0 0 30px rgba(99, 102, 241, 0.2)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '10px',
                    background: 'linear-gradient(135deg, #6366F1, #8B5CF6)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 4px 12px rgba(99, 102, 241, 0.4)',
                  }}
                >
                  <MapPin size={20} color="#FBBF24" />
                </div>
                <div>
                  <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#fff', margin: 0 }}>
                    Prospectar no Google Maps
                  </h3>
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', margin: '2px 0 0 0' }}>
                    Minere empresas reais com WhatsApp e copy pronta para o CRM
                  </p>
                </div>
              </div>
              {!isProspecting && (
                <button
                  onClick={() => setProspectorModalOpen(false)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    fontSize: '1.2rem',
                    padding: '2px',
                  }}
                >
                  <X size={20} />
                </button>
              )}
            </div>

            {/* Alertas de Erro / Sucesso */}
            {prospectorError && (
              <div
                style={{
                  backgroundColor: 'rgba(239, 68, 68, 0.15)',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  borderRadius: '8px',
                  padding: '10px 14px',
                  fontSize: '0.78rem',
                  color: '#FCA5A5',
                }}
              >
                ⚠️ {prospectorError}
              </div>
            )}

            {prospectorSuccessMsg && (
              <div
                style={{
                  backgroundColor: 'rgba(16, 185, 129, 0.15)',
                  border: '1px solid rgba(16, 185, 129, 0.35)',
                  borderRadius: '8px',
                  padding: '10px 14px',
                  fontSize: '0.8rem',
                  color: '#6EE7B7',
                  fontWeight: 600,
                }}
              >
                {prospectorSuccessMsg}
              </div>
            )}

            {/* Estado de Carregamento Ativo (Radar / Mineração) */}
            {isProspecting ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '28px 16px',
                  gap: '16px',
                  textAlign: 'center',
                }}
              >
                <div style={{ position: 'relative', width: '56px', height: '56px' }}>
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: '50%',
                      border: '3px solid rgba(99, 102, 241, 0.2)',
                      borderTopColor: '#6366F1',
                      animation: 'spin 1s linear infinite',
                    }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      inset: '8px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Sparkles size={22} color="#FBBF24" />
                  </div>
                </div>

                <div>
                  <h4 style={{ fontSize: '0.95rem', fontWeight: 700, color: '#fff', marginBottom: '4px' }}>
                    Minerando Empresas no Google Maps...
                  </h4>
                  <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', maxWidth: '340px', margin: 0, lineHeight: '1.4' }}>
                    Extraindo contatos, checando presença de site e gerando diagnósticos para <strong>{prospectorNiche}</strong> em <strong>{prospectorCity}</strong>.
                  </p>
                </div>

                <div
                  style={{
                    fontSize: '0.72rem',
                    color: '#818CF8',
                    backgroundColor: 'rgba(99, 102, 241, 0.1)',
                    padding: '6px 14px',
                    borderRadius: '99px',
                    border: '1px solid rgba(99, 102, 241, 0.25)',
                  }}
                >
                  ⏳ Aguarde alguns instantes (executando em segundo plano)
                </div>
              </div>
            ) : (
              <form onSubmit={handleRunProspector} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>
                    1. Nicho ou Perfil de Empresa
                  </label>
                  <input
                    required
                    value={prospectorNiche}
                    onChange={(e) => setProspectorNiche(e.target.value)}
                    placeholder="Ex: Clínicas Odontológicas, Salões de Beleza, Contabilidade..."
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      color: '#fff',
                      fontSize: '0.85rem',
                      outline: 'none',
                    }}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>
                    2. Cidade e Estado
                  </label>
                  <input
                    required
                    value={prospectorCity}
                    onChange={(e) => setProspectorCity(e.target.value)}
                    placeholder="Ex: Campinas SP, Sorocaba SP, São Paulo SP..."
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      color: '#fff',
                      fontSize: '0.85rem',
                      outline: 'none',
                    }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>
                      Quantidade de Leads
                    </label>
                    <select
                      value={prospectorLimit}
                      onChange={(e) => setProspectorLimit(Number(e.target.value))}
                      style={{
                        width: '100%',
                        padding: '10px 12px',
                        borderRadius: '8px',
                        backgroundColor: 'var(--bg-surface-elevated)',
                        border: '1px solid var(--border-subtle)',
                        color: '#fff',
                        fontSize: '0.85rem',
                        outline: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      <option value={10}>10 empresas</option>
                      <option value={15}>15 empresas (Recomendado)</option>
                      <option value={20}>20 empresas</option>
                      <option value={30}>30 empresas</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>
                      Destino dos Leads
                    </label>
                    <div
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        backgroundColor: 'rgba(255, 255, 255, 0.03)',
                        border: '1px solid var(--border-subtle)',
                        color: '#34D399',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                      }}
                    >
                      Kanban ({currentOrg.name})
                    </div>
                  </div>
                </div>

                {/* Filtro Sem Site */}
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: prospectorOnlyNoSite ? 'rgba(245, 158, 11, 0.1)' : 'rgba(255, 255, 255, 0.02)',
                    border: prospectorOnlyNoSite ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid var(--border-subtle)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={prospectorOnlyNoSite}
                    onChange={(e) => setProspectorOnlyNoSite(e.target.checked)}
                    style={{ cursor: 'pointer', width: '16px', height: '16px', accentColor: '#F59E0B' }}
                  />
                  <div>
                    <div style={{ fontSize: '0.82rem', fontWeight: 600, color: '#fff' }}>
                      Apenas empresas SEM site próprio
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      Ideal para ofertar Hospedagem cPanel + Registro de Domínio
                    </div>
                  </div>
                </label>

                {/* Badge Informativo de Proteção Anti-Duplicidade */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(56, 189, 248, 0.08)',
                    border: '1px solid rgba(56, 189, 248, 0.2)',
                    fontSize: '0.74rem',
                    color: '#93C5FD',
                  }}
                >
                  <ShieldCheck size={14} style={{ color: '#38BDF8', flexShrink: 0 }} />
                  <span>
                    <strong>Anti-Duplicidade Ativo:</strong> Empresas e contatos já minerados ou cadastrados no CRM serão identificados e ignorados automaticamente.
                  </span>
                </div>

                {/* Ações */}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                  <button
                    type="button"
                    onClick={() => setProspectorModalOpen(false)}
                    style={{
                      padding: '9px 16px',
                      borderRadius: '8px',
                      backgroundColor: 'transparent',
                      color: 'var(--text-secondary)',
                      fontSize: '0.82rem',
                      cursor: 'pointer',
                      border: 'none',
                    }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '9px 18px',
                      borderRadius: '8px',
                      background: 'linear-gradient(135deg, #6366F1, #8B5CF6)',
                      color: '#fff',
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      border: 'none',
                      boxShadow: '0 2px 10px rgba(99, 102, 241, 0.4)',
                    }}
                  >
                    <Sparkles size={15} color="#FBBF24" /> Iniciar Mineração no Maps
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL GERENCIAMENTO DE MÓDULOS DO WORKSPACE */}
      {moduleModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: '16px',
          }}
          onClick={() => setModuleModalOpen(false)}
        >
          <div
            style={{
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-hover)',
              borderRadius: '16px',
              padding: '24px',
              width: '100%',
              maxWidth: '520px',
              boxShadow: 'var(--shadow-xl)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div>
                <h3 style={{ fontSize: '1.15rem', fontWeight: 700, color: '#fff' }}>
                  Módulos Contratados · {currentOrg.name}
                </h3>
                <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  Ative ou desative módulos individuais para simular assinaturas customizadas.
                </p>
              </div>
              <button
                onClick={() => setModuleModalOpen(false)}
                style={{ color: 'var(--text-muted)', cursor: 'pointer', padding: '4px', background: 'transparent', border: 'none' }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {/* Módulo Agillex Agenda */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  backgroundColor: currentOrg.modules?.agenda ? 'rgba(59, 130, 246, 0.1)' : 'rgba(255, 255, 255, 0.03)',
                  border: currentOrg.modules?.agenda ? '1px solid rgba(59, 130, 246, 0.3)' : '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(59, 130, 246, 0.15)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#60A5FA',
                    }}
                  >
                    <Calendar size={20} />
                  </div>
                  <div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#fff' }}>Agillex Agenda</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      Página pública, catálogo de serviços e Google Calendar (R$ 89/mês)
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => handleToggleModule('agenda')}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    backgroundColor: currentOrg.modules?.agenda ? '#2563EB' : 'rgba(255, 255, 255, 0.1)',
                    color: '#fff',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  {currentOrg.modules?.agenda ? 'Ativo' : 'Ativar'}
                </button>
              </div>

              {/* Módulo Agillex Atende */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  backgroundColor: currentOrg.modules?.atendimento ? 'rgba(16, 185, 129, 0.1)' : 'rgba(255, 255, 255, 0.03)',
                  border: currentOrg.modules?.atendimento ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(16, 185, 129, 0.15)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#34D399',
                    }}
                  >
                    <MessageSquare size={20} />
                  </div>
                  <div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#fff' }}>Agillex Atende (IA)</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      WhatsApp 24/7 com IA generativa, RAG e Live Chat (R$ 149/mês)
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => handleToggleModule('atendimento')}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    backgroundColor: currentOrg.modules?.atendimento ? '#10B981' : 'rgba(255, 255, 255, 0.1)',
                    color: '#fff',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  {currentOrg.modules?.atendimento ? 'Ativo' : 'Ativar'}
                </button>
              </div>

              {/* Módulo Agillex CRM */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  backgroundColor: currentOrg.modules?.crm ? 'rgba(245, 158, 11, 0.1)' : 'rgba(255, 255, 255, 0.03)',
                  border: currentOrg.modules?.crm ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(245, 158, 11, 0.15)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#FBBF24',
                    }}
                  >
                    <Kanban size={20} />
                  </div>
                  <div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#fff' }}>Agillex CRM</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      Pipeline Kanban, qualificação de leads e métricas (R$ 99/mês)
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => handleToggleModule('crm')}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    backgroundColor: currentOrg.modules?.crm ? '#F59E0B' : 'rgba(255, 255, 255, 0.1)',
                    color: '#fff',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  {currentOrg.modules?.crm ? 'Ativo' : 'Ativar'}
                </button>
              </div>

              {/* Módulo Agillex Cobrança */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  backgroundColor: currentOrg.modules?.cobranca ? 'rgba(16, 185, 129, 0.1)' : 'rgba(255, 255, 255, 0.03)',
                  border: currentOrg.modules?.cobranca ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(16, 185, 129, 0.15)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#10B981',
                    }}
                  >
                    <Receipt size={20} />
                  </div>
                  <div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#fff' }}>Agillex Cobrança</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      Régua ativa no WhatsApp e Pix Asaas com taxa de R$ 1,99
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => handleToggleModule('cobranca')}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    backgroundColor: currentOrg.modules?.cobranca ? '#10B981' : 'rgba(255, 255, 255, 0.1)',
                    color: '#fff',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  {currentOrg.modules?.cobranca ? 'Ativo' : 'Ativar'}
                </button>
              </div>

              {/* Módulo Agillex Reputação */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  backgroundColor: currentOrg.modules?.reputacao ? 'rgba(245, 158, 11, 0.1)' : 'rgba(255, 255, 255, 0.03)',
                  border: currentOrg.modules?.reputacao ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(245, 158, 11, 0.15)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#F59E0B',
                    }}
                  >
                    <Star size={20} />
                  </div>
                  <div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#fff' }}>Agillex Reputação</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      Acelerador 5 estrelas no Google Maps e proteção de marca
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => handleToggleModule('reputacao')}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    backgroundColor: currentOrg.modules?.reputacao ? '#F59E0B' : 'rgba(255, 255, 255, 0.1)',
                    color: '#fff',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  {currentOrg.modules?.reputacao ? 'Ativo' : 'Ativar'}
                </button>
              </div>

              {/* Módulo Agillex GED */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '14px 16px',
                  borderRadius: '10px',
                  backgroundColor: currentOrg.modules?.ged ? 'rgba(139, 92, 246, 0.1)' : 'rgba(255, 255, 255, 0.03)',
                  border: currentOrg.modules?.ged ? '1px solid rgba(139, 92, 246, 0.3)' : '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '38px',
                      height: '38px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(139, 92, 246, 0.15)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#8B5CF6',
                    }}
                  >
                    <FolderOpen size={20} />
                  </div>
                  <div>
                    <div style={{ fontSize: '0.9rem', fontWeight: 600, color: '#fff' }}>Agillex GED</div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      Gestão de Documentos com OCR e alertas automáticos
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => handleToggleModule('ged')}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                    backgroundColor: currentOrg.modules?.ged ? '#8B5CF6' : 'rgba(255, 255, 255, 0.1)',
                    color: '#fff',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  {currentOrg.modules?.ged ? 'Ativo' : 'Ativar'}
                </button>
              </div>
            </div>

            <div style={{ marginTop: '20px', paddingTop: '16px', borderTop: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'flex-end' }}>
              <button
                onClick={() => setModuleModalOpen(false)}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(255, 255, 255, 0.1)',
                  color: '#fff',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  border: 'none',
                }}
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DETALHES DO LEAD & CRM */}
      {selectedLeadDetails && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '24px 16px',
            overflowY: 'auto',
          }}
          onClick={() => setSelectedLeadDetails(null)}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '520px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hover)',
              borderRadius: '16px',
              padding: '24px',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
              maxHeight: 'calc(100vh - 48px)',
              overflowY: 'auto',
              margin: 'auto',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '40px',
                    height: '40px',
                    borderRadius: '50%',
                    backgroundColor: '#1F6FFF',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#fff',
                    fontWeight: 700,
                    fontSize: '1rem',
                  }}
                >
                  {selectedLeadDetails.name.charAt(0)}
                </div>
                <div>
                  <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: '#fff', margin: 0 }}>
                    {selectedLeadDetails.name}
                  </h3>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                    Cadastrado {selectedLeadDetails.createdAt}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  onClick={() => setIsEditingLead(!isEditingLead)}
                  style={{
                    background: isEditingLead ? 'rgba(239, 68, 68, 0.15)' : 'rgba(31, 111, 255, 0.15)',
                    border: isEditingLead ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid rgba(31, 111, 255, 0.3)',
                    color: isEditingLead ? '#F87171' : '#60A5FA',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: '4px 10px',
                    borderRadius: '6px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                >
                  <Pencil size={12} /> {isEditingLead ? 'Cancelar' : 'Editar'}
                </button>
                <button
                  onClick={() => setSelectedLeadDetails(null)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    padding: '4px',
                  }}
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Ações Diretas: WhatsApp */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '18px' }}>
              <a
                href={getWhatsAppWebUrl(selectedLeadDetails.whatsapp || selectedLeadDetails.phone, selectedLeadDetails.lastMessage)}
                target="whatsapp_web"
                rel="noopener"
                onClick={() => handleInitiateWhatsAppContact(selectedLeadDetails)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  padding: '10px 14px',
                  backgroundColor: '#25D366',
                  color: '#fff',
                  borderRadius: '8px',
                  textDecoration: 'none',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                }}
              >
                <Phone size={14} /> Abrir no WhatsApp
              </a>
              <button
                onClick={() => {
                  setActiveTab('livechat');
                  setSelectedLeadId(selectedLeadDetails.id);
                  setSelectedLeadDetails(null);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  padding: '10px 14px',
                  backgroundColor: 'rgba(31, 111, 255, 0.15)',
                  color: '#60A5FA',
                  border: '1px solid rgba(31, 111, 255, 0.3)',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                }}
              >
                <MessageSquare size={14} /> Abrir no Chat Interno
              </button>
            </div>

            {/* Informações de Contato / Modo de Edição */}
            {isEditingLead ? (
              <div
                style={{
                  backgroundColor: 'var(--bg-surface-elevated)',
                  borderRadius: '10px',
                  padding: '14px 16px',
                  marginBottom: '16px',
                  border: '1px solid var(--border-hover)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                }}
              >
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#60A5FA', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Editar Informações do Lead
                </div>
                <div>
                  <label style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>Nome / Razão Social:</label>
                  <input
                    type="text"
                    value={editLeadName}
                    onChange={(e) => setEditLeadName(e.target.value)}
                    style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', backgroundColor: 'rgba(0,0,0,0.3)', border: '1px solid var(--border-subtle)', color: '#fff', fontSize: '0.82rem' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>Telefone Principal (Fixo / Recepção):</label>
                  <input
                    type="text"
                    value={editLeadPhone}
                    onChange={(e) => setEditLeadPhone(e.target.value)}
                    placeholder="Ex: (11) 4782-2686"
                    style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', backgroundColor: 'rgba(0,0,0,0.3)', border: '1px solid var(--border-subtle)', color: '#fff', fontSize: '0.82rem' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.74rem', color: '#34D399', fontWeight: 600, display: 'block', marginBottom: '3px' }}>WhatsApp Direto (Celular do Contato):</label>
                  <input
                    type="text"
                    value={editLeadWhatsapp}
                    onChange={(e) => setEditLeadWhatsapp(e.target.value)}
                    placeholder="Ex: (11) 99999-8888 (se for diferente do telefone)"
                    style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', backgroundColor: 'rgba(0,0,0,0.3)', border: '1px solid rgba(16, 185, 129, 0.35)', color: '#fff', fontSize: '0.82rem' }}
                  />
                  <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Caso a clínica utilize um celular diferente do fixo para o WhatsApp.</span>
                </div>
                <div>
                  <label style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>E-mail (opcional):</label>
                  <input
                    type="email"
                    value={editLeadEmail}
                    onChange={(e) => setEditLeadEmail(e.target.value)}
                    style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', backgroundColor: 'rgba(0,0,0,0.3)', border: '1px solid var(--border-subtle)', color: '#fff', fontSize: '0.82rem' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>Serviço de Interesse:</label>
                  <input
                    type="text"
                    value={editLeadService}
                    onChange={(e) => setEditLeadService(e.target.value)}
                    style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', backgroundColor: 'rgba(0,0,0,0.3)', border: '1px solid var(--border-subtle)', color: '#fff', fontSize: '0.82rem' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>Valor Estimado (R$):</label>
                  <input
                    type="text"
                    value={editLeadValue}
                    onChange={(e) => setEditLeadValue(e.target.value)}
                    placeholder="Ex: 1500"
                    style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', backgroundColor: 'rgba(0,0,0,0.3)', border: '1px solid var(--border-subtle)', color: '#fff', fontSize: '0.82rem' }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'block', marginBottom: '3px' }}>Mensagem / Copy de Abordagem:</label>
                  <textarea
                    rows={4}
                    value={editLeadMessage}
                    onChange={(e) => setEditLeadMessage(e.target.value)}
                    placeholder="Mensagem personalizada de abordagem..."
                    style={{ width: '100%', padding: '7px 10px', borderRadius: '6px', backgroundColor: 'rgba(0,0,0,0.3)', border: '1px solid var(--border-subtle)', color: '#fff', fontSize: '0.78rem', lineHeight: '1.4', resize: 'vertical' }}
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                  <button
                    onClick={() => setIsEditingLead(false)}
                    style={{ padding: '6px 12px', borderRadius: '6px', backgroundColor: 'rgba(255,255,255,0.08)', color: 'var(--text-secondary)', fontSize: '0.78rem', cursor: 'pointer' }}
                  >
                    Cancelar
                  </button>
                  <button
                    onClick={handleSaveLeadEdit}
                    style={{ padding: '6px 14px', borderRadius: '6px', background: 'linear-gradient(135deg, #1F6FFF, #1754C7)', color: '#fff', fontSize: '0.78rem', fontWeight: 600, border: 'none', cursor: 'pointer' }}
                  >
                    Salvar Alterações
                  </button>
                </div>
              </div>
            ) : (
              <div
                style={{
                  backgroundColor: 'var(--bg-surface-elevated)',
                  borderRadius: '10px',
                  padding: '14px 16px',
                  marginBottom: '16px',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Telefone Principal:</span>
                  <span style={{ color: '#fff', fontWeight: 600 }}>{selectedLeadDetails.phone}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                  <span style={{ color: 'var(--text-muted)' }}>WhatsApp Direto:</span>
                  <span style={{ color: selectedLeadDetails.whatsapp ? '#25D366' : 'var(--text-muted)', fontWeight: selectedLeadDetails.whatsapp ? 600 : 400 }}>
                    {selectedLeadDetails.whatsapp ? `💬 ${selectedLeadDetails.whatsapp}` : 'Mesmo do telefone'}
                  </span>
                </div>
                {selectedLeadDetails.email && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                    <span style={{ color: 'var(--text-muted)' }}>E-mail:</span>
                    <span style={{ color: '#fff' }}>{selectedLeadDetails.email}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Serviço de Interesse:</span>
                  <span style={{ color: '#C9A227', fontWeight: 600 }}>{selectedLeadDetails.serviceInterest}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Valor Estimado:</span>
                  <span style={{ color: '#10B981', fontWeight: 600 }}>
                    {selectedLeadDetails.estimatedValue
                      ? `R$ ${selectedLeadDetails.estimatedValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
                      : 'A definir'}
                  </span>
                </div>
              </div>
            )}

            {/* Controle da IA para este Lead */}
            <div
              style={{
                backgroundColor: selectedLeadDetails.aiPaused ? 'rgba(239, 68, 68, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                border: selectedLeadDetails.aiPaused ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid rgba(16, 185, 129, 0.25)',
                borderRadius: '10px',
                padding: '12px 16px',
                marginBottom: '18px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#fff' }}>
                  {selectedLeadDetails.aiPaused ? 'Atendimento Manual (IA Pausada)' : 'Atendimento IA Ativo 24/7'}
                </div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                  {selectedLeadDetails.aiPaused ? 'O robô não responderá automaticamente este lead.' : 'O assistente responde em segundos no WhatsApp.'}
                </div>
              </div>
              <button
                onClick={() => {
                  const updatedAi = !selectedLeadDetails.aiPaused;
                  setLeads((prev) =>
                    prev.map((l) => (l.id === selectedLeadDetails.id ? { ...l, aiPaused: updatedAi } : l))
                  );
                  setSelectedLeadDetails((prev) => (prev ? { ...prev, aiPaused: updatedAi } : null));
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: '6px',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  backgroundColor: selectedLeadDetails.aiPaused ? '#10B981' : '#EF4444',
                  color: '#fff',
                  border: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                {selectedLeadDetails.aiPaused ? <Play size={12} /> : <Pause size={12} />}
                {selectedLeadDetails.aiPaused ? 'Reativar IA' : 'Pausar IA'}
              </button>
            </div>

            {/* Estágio do Funil (Pipeline CRM) */}
            <div style={{ marginBottom: '18px' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '8px' }}>
                Estágio no Funil CRM:
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                {(
                  [
                    { id: 'novo', label: 'Novo Lead' },
                    { id: 'em_atendimento', label: 'Em Atendimento' },
                    { id: 'aguardando_followup', label: 'Follow-up' },
                    { id: 'agendado', label: 'Agendado' },
                    { id: 'concluido', label: 'Concluído' },
                    { id: 'perdido', label: 'Perdido' },
                  ] as { id: LeadStatus; label: string }[]
                ).map((stage) => {
                  const isSelected = selectedLeadDetails.status === stage.id;
                  return (
                    <button
                      key={stage.id}
                      onClick={() => {
                        moveLeadStatus(selectedLeadDetails.id, stage.id);
                        setSelectedLeadDetails((prev) => (prev ? { ...prev, status: stage.id } : null));
                      }}
                      style={{
                        padding: '8px 6px',
                        borderRadius: '6px',
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        backgroundColor: isSelected ? '#2563EB' : 'var(--bg-surface-elevated)',
                        color: isSelected ? '#fff' : 'var(--text-muted)',
                        border: isSelected ? '1px solid #3B82F6' : '1px solid var(--border-subtle)',
                        cursor: 'pointer',
                        textAlign: 'center',
                      }}
                    >
                      {stage.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Copy / Mensagem de Abordagem Sugerida */}
            {selectedLeadDetails.lastMessage && (
              <div style={{ marginBottom: '18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                    Copy de Abordagem Sugerida:
                  </label>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(selectedLeadDetails.lastMessage);
                      setCopiedMessage(true);
                      setTimeout(() => setCopiedMessage(false), 2000);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: copiedMessage ? '#10B981' : '#38BDF8',
                      fontSize: '0.72rem',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: 0,
                    }}
                  >
                    {copiedMessage ? <CheckCheck size={13} /> : <Copy size={13} />}
                    {copiedMessage ? 'Copiado!' : 'Copiar Copy'}
                  </button>
                </div>
                <div
                  style={{
                    backgroundColor: 'rgba(0, 0, 0, 0.25)',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: '8px',
                    padding: '10px 12px',
                    fontSize: '0.78rem',
                    color: '#E2E8F0',
                    lineHeight: '1.45',
                    whiteSpace: 'pre-wrap',
                    maxHeight: '130px',
                    overflowY: 'auto',
                  }}
                >
                  {selectedLeadDetails.lastMessage}
                </div>
              </div>
            )}

            {/* Tags do Lead */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>
                Tags e Marcadores:
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {selectedLeadDetails.tags?.map((t, idx) => (
                  <span
                    key={idx}
                    style={{
                      fontSize: '0.72rem',
                      backgroundColor: 'rgba(255, 255, 255, 0.06)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-secondary)',
                      padding: '3px 8px',
                      borderRadius: '6px',
                    }}
                  >
                    #{t}
                  </span>
                ))}
              </div>
            </div>

            {/* Footer */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '14px', borderTop: '1px solid var(--border-subtle)' }}>
              <button
                onClick={() => handleDeleteLead(selectedLeadDetails.id, selectedLeadDetails.name)}
                style={{
                  padding: '8px 14px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.3)',
                  color: '#F87171',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <Trash2 size={14} /> Excluir Lead
              </button>
              <button
                onClick={() => setSelectedLeadDetails(null)}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(255, 255, 255, 0.1)',
                  color: '#fff',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  border: 'none',
                }}
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL CONFIGURAÇÕES DO WORKSPACE & EMPRESA */}
      {isSettingsOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '24px 16px',
            overflowY: 'auto',
          }}
          onClick={() => setIsSettingsOpen(false)}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '560px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hover)',
              borderRadius: '16px',
              padding: '24px',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
              maxHeight: 'calc(100vh - 48px)',
              overflowY: 'auto',
              margin: 'auto',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '38px',
                    height: '38px',
                    borderRadius: '10px',
                    backgroundColor: 'rgba(37, 99, 235, 0.15)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#3B82F6',
                  }}
                >
                  <Settings size={20} />
                </div>
                <div>
                  <h3 style={{ fontSize: '1.1rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                    Configurações do Workspace
                  </h3>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                    {currentOrg.name} · {isWhiteLabelAccount ? effectiveBrandName : 'AllLogic Online'}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setIsSettingsOpen(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: '4px',
                }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Informações da Empresa */}
            <div
              style={{
                backgroundColor: 'var(--bg-surface-elevated)',
                borderRadius: '12px',
                padding: '16px',
                border: '1px solid var(--border-subtle)',
                marginBottom: '16px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Nome da Empresa / Tenant:</span>
                <span style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-primary)' }}>{currentOrg.name}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Segmento:</span>
                <span style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>{currentOrg.category}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Plano Ativo:</span>
                <span
                  style={{
                    fontSize: '0.74rem',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '99px',
                    backgroundColor: '#DBEAFE',
                    color: '#1D4ED8',
                    border: '1px solid #93C5FD',
                  }}
                >
                  {currentOrg.plan}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>WhatsApp Conectado:</span>
                <span style={{ fontSize: '0.84rem', color: '#059669', fontWeight: 600 }}>{currentOrg.whatsappPhone}</span>
              </div>
            </div>

            {currentOrg.modules?.agenda && (
              <>
                {/* Acesso à Agenda Pública */}
                <div
                  style={{
                    backgroundColor: 'var(--bg-surface-elevated)',
                    borderRadius: '12px',
                    padding: '16px',
                    border: '1px solid var(--border-subtle)',
                    marginBottom: '16px',
                  }}
                >
                  <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '6px' }}>
                    Link da Agenda Pública dos Clientes:
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      backgroundColor: '#F8FAFC',
                      padding: '8px 12px',
                      borderRadius: '8px',
                      border: '1px solid #CBD5E1',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '0.78rem',
                        color: '#0284C7',
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        flex: 1,
                      }}
                    >
                      {`https://agenda.agillex.com.br/${currentOrg.slug}`}
                    </span>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(`https://agenda.agillex.com.br/${currentOrg.slug}`);
                        setCopiedLink(true);
                        setTimeout(() => setCopiedLink(false), 2000);
                      }}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        backgroundColor: copiedLink ? '#10B981' : '#E2E8F0',
                        color: copiedLink ? '#fff' : '#0F172A',
                        border: 'none',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      {copiedLink ? <Check size={12} /> : <Copy size={12} />}
                      {copiedLink ? 'Copiado!' : 'Copiar'}
                    </button>
                    <a
                      href={`https://agenda.agillex.com.br/${currentOrg.slug}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        padding: '4px 8px',
                        borderRadius: '6px',
                        fontSize: '0.72rem',
                        color: 'var(--text-muted)',
                        display: 'flex',
                        alignItems: 'center',
                      }}
                      title="Abrir em nova aba"
                    >
                      <ExternalLink size={14} />
                    </a>
                  </div>
                </div>
              </>
            )}
            {!isSubClient && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '20px' }}>
              <a
                href="https://hub.agillex.com.br/checkout?modulo=combo"
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 16px',
                  borderRadius: '10px',
                  backgroundColor: '#ECFDF5',
                  border: '1px solid #A7F3D0',
                  color: '#065F46',
                  textDecoration: 'none',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <DollarSign size={18} style={{ color: '#059669' }} />
                  <div>
                    <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#065F46' }}>Assinatura & Faturamento Asaas</div>
                    <div style={{ fontSize: '0.72rem', color: '#047857' }}>Gerenciar plano, faturas e métodos de pagamento</div>
                  </div>
                </div>
                <ExternalLink size={14} style={{ color: '#059669' }} />
              </a>
            </div>
            )}

            {/* Segurança & Alteração de Senha */}
            <div
              style={{
                backgroundColor: 'var(--bg-surface-elevated)',
                borderRadius: '12px',
                padding: '16px',
                border: '1px solid var(--border-subtle)',
                marginBottom: '20px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <ShieldCheck size={18} style={{ color: '#0284C7' }} />
                  <div>
                    <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                      Segurança da Conta & Alteração de Senha
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      Logado como: <strong style={{ color: '#0284C7' }}>{currentUser?.email || 'admin@alllogiconline.com.br'}</strong>
                    </div>
                  </div>
                </div>
              </div>

              <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <label style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                    Senha Atual
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      type={changePassShow ? 'text' : 'password'}
                      value={changePassCurrent}
                      onChange={(e) => setChangePassCurrent(e.target.value)}
                      placeholder="Sua senha atual"
                      required
                      style={{
                        width: '100%',
                        padding: '8px 36px 8px 12px',
                        borderRadius: '8px',
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #CBD5E1',
                        color: '#0F172A',
                        fontSize: '0.82rem',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setChangePassShow(!changePassShow)}
                      style={{
                        position: 'absolute',
                        right: '8px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        background: 'none',
                        border: 'none',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                      }}
                    >
                      {changePassShow ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div>
                    <label style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                      Nova Senha (mín. 8 dígitos)
                    </label>
                    <input
                      type={changePassShow ? 'text' : 'password'}
                      value={changePassNew}
                      onChange={(e) => setChangePassNew(e.target.value)}
                      placeholder="Nova senha"
                      required
                      minLength={8}
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #CBD5E1',
                        color: '#0F172A',
                        fontSize: '0.82rem',
                      }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                      Confirmar Nova Senha
                    </label>
                    <input
                      type={changePassShow ? 'text' : 'password'}
                      value={changePassConfirm}
                      onChange={(e) => setChangePassConfirm(e.target.value)}
                      placeholder="Repita a nova senha"
                      required
                      minLength={8}
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        borderRadius: '8px',
                        backgroundColor: '#FFFFFF',
                        border: '1px solid #CBD5E1',
                        color: '#0F172A',
                        fontSize: '0.82rem',
                      }}
                    />
                  </div>
                </div>

                {changePassError && (
                  <div style={{ fontSize: '0.75rem', color: '#EF4444', backgroundColor: 'rgba(239, 68, 68, 0.1)', padding: '6px 10px', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.25)' }}>
                    {changePassError}
                  </div>
                )}

                {changePassSuccess && (
                  <div style={{ fontSize: '0.75rem', color: '#10B981', backgroundColor: 'rgba(16, 185, 129, 0.1)', padding: '6px 10px', borderRadius: '6px', border: '1px solid rgba(16, 185, 129, 0.25)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Check size={14} />
                    {changePassSuccess}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '4px' }}>
                  <button
                    type="submit"
                    disabled={changePassLoading}
                    style={{
                      padding: '8px 16px',
                      borderRadius: '8px',
                      background: 'linear-gradient(135deg, #2563EB, #1D4ED8)',
                      border: 'none',
                      color: '#fff',
                      fontSize: '0.8rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      opacity: changePassLoading ? 0.7 : 1,
                    }}
                  >
                    {changePassLoading ? <Loader2 size={14} className="spin-slow" /> : <Lock size={14} />}
                    {changePassLoading ? 'Atualizando...' : 'Atualizar Senha'}
                  </button>
                </div>
              </form>
            </div>

            {/* Footer */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '14px', borderTop: '1px solid var(--border-subtle)' }}>
              <button
                onClick={() => setIsSettingsOpen(false)}
                style={{
                  padding: '8px 18px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(255, 255, 255, 0.1)',
                  color: '#fff',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  border: 'none',
                }}
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL OBRIGATÓRIO DE TROCA DE SENHA NO PRIMEIRO ACESSO */}
      {currentUser?.mustChangePassword && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(3, 7, 18, 0.88)',
            backdropFilter: 'blur(8px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: '24px 16px',
            overflowY: 'auto',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              backgroundColor: '#0F172A',
              borderRadius: '16px',
              border: '1px solid rgba(56, 189, 248, 0.35)',
              padding: '24px',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.65)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
              <ShieldCheck size={22} style={{ color: '#00F5D4', flexShrink: 0 }} />
              <div>
                <h2 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#fff', margin: 0 }}>
                  Troca Obrigatória de Senha
                </h2>
                <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                  Primeiro acesso de <strong style={{ color: '#38BDF8' }}>{currentUser.email}</strong>. Defina uma nova senha para liberar o painel.
                </p>
              </div>
            </div>

            <form onSubmit={handleChangePassword} style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '14px' }}>
              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                  Senha Provisória / Atual
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={changePassShow ? 'text' : 'password'}
                    value={changePassCurrent}
                    onChange={(e) => setChangePassCurrent(e.target.value)}
                    placeholder="Digite a senha provisória"
                    required
                    style={{
                      width: '100%',
                      padding: '9px 36px 9px 12px',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(0, 0, 0, 0.35)',
                      border: '1px solid var(--border-subtle)',
                      color: '#fff',
                      fontSize: '0.84rem',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setChangePassShow(!changePassShow)}
                    style={{
                      position: 'absolute',
                      right: '8px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    {changePassShow ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                  Nova Senha (mín. 8 caracteres)
                </label>
                <input
                  type={changePassShow ? 'text' : 'password'}
                  value={changePassNew}
                  onChange={(e) => setChangePassNew(e.target.value)}
                  placeholder="Crie uma nova senha"
                  required
                  minLength={8}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(0, 0, 0, 0.35)',
                    border: '1px solid var(--border-subtle)',
                    color: '#fff',
                    fontSize: '0.84rem',
                  }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                  Confirmar Nova Senha
                </label>
                <input
                  type={changePassShow ? 'text' : 'password'}
                  value={changePassConfirm}
                  onChange={(e) => setChangePassConfirm(e.target.value)}
                  placeholder="Repita a nova senha"
                  required
                  minLength={8}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(0, 0, 0, 0.35)',
                    border: '1px solid var(--border-subtle)',
                    color: '#fff',
                    fontSize: '0.84rem',
                  }}
                />
              </div>

              {changePassError && (
                <div style={{ fontSize: '0.76rem', color: '#EF4444', backgroundColor: 'rgba(239, 68, 68, 0.1)', padding: '8px 10px', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.25)' }}>
                  {changePassError}
                </div>
              )}

              <button
                type="submit"
                disabled={changePassLoading}
                style={{
                  marginTop: '4px',
                  padding: '10px 16px',
                  borderRadius: '8px',
                  background: 'linear-gradient(135deg, #2563EB, #1D4ED8)',
                  border: 'none',
                  color: '#fff',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  opacity: changePassLoading ? 0.7 : 1,
                }}
              >
                {changePassLoading ? <Loader2 size={15} className="spin-slow" /> : <Lock size={15} />}
                {changePassLoading ? 'Atualizando...' : 'Salvar Nova Senha e Acessar'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* MODAL REMARCAR AGENDAMENTO */}
      {rescheduleApt && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.75)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '24px 16px',
            overflowY: 'auto',
          }}
          onClick={() => setRescheduleApt(null)}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-hover)',
              borderRadius: '16px',
              padding: '24px',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
              maxHeight: 'calc(100vh - 48px)',
              overflowY: 'auto',
              margin: 'auto',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '18px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '8px',
                    backgroundColor: 'rgba(56, 189, 248, 0.15)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#38BDF8',
                  }}
                >
                  <CalendarCheck2 size={18} />
                </div>
                <div>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#fff', margin: 0 }}>
                    Remarcar Agendamento
                  </h3>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                    {rescheduleApt.leadName}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setRescheduleApt(null)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: '4px',
                }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Dados do Agendamento Atual */}
            <div
              style={{
                backgroundColor: 'var(--bg-surface-elevated)',
                borderRadius: '10px',
                padding: '12px 14px',
                marginBottom: '16px',
                border: '1px solid var(--border-subtle)',
                fontSize: '0.8rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Cliente:</span>
                <span style={{ color: '#fff', fontWeight: 600 }}>{rescheduleApt.leadName}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Serviço:</span>
                <span style={{ color: '#fff', fontWeight: 600 }}>{rescheduleApt.serviceName}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Local / Canal:</span>
                <span style={{ color: '#fff' }}>{rescheduleApt.location || 'Online / WhatsApp'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--text-muted)' }}>Horário Atual:</span>
                <span style={{ color: '#FBBF24', fontWeight: 600 }}>{rescheduleApt.date} às {rescheduleApt.time}</span>
              </div>
            </div>

            {rescheduleSuccess ? (
              <div
                style={{
                  padding: '16px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(16, 185, 129, 0.15)',
                  border: '1px solid rgba(16, 185, 129, 0.3)',
                  color: '#34D399',
                  textAlign: 'center',
                  marginBottom: '16px',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                }}
              >
                <CheckCircle2 size={24} style={{ margin: '0 auto 8px auto', display: 'block' }} />
                Agendamento remarcado com sucesso para {rescheduleDate} às {rescheduleTime}!
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (rescheduleDate && rescheduleTime) {
                    setAppointments((prev) =>
                      prev.map((a) =>
                        a.id === rescheduleApt.id
                          ? { ...a, date: rescheduleDate, time: rescheduleTime }
                          : a
                      )
                    );
                    setRescheduleSuccess(true);
                    setTimeout(() => {
                      setRescheduleApt(null);
                      setRescheduleSuccess(false);
                    }, 1800);
                  }
                }}
                style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '16px' }}
              >
                <div>
                  <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                    Nova Data
                  </label>
                  <input
                    type="date"
                    required
                    value={rescheduleDate}
                    onChange={(e) => setRescheduleDate(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      color: '#fff',
                      fontSize: '0.85rem',
                    }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                    Novo Horário
                  </label>
                  <input
                    type="time"
                    required
                    value={rescheduleTime}
                    onChange={(e) => setRescheduleTime(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      color: '#fff',
                      fontSize: '0.85rem',
                    }}
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '10px' }}>
                  <button
                    type="button"
                    onClick={() => setRescheduleApt(null)}
                    style={{
                      padding: '8px 14px',
                      borderRadius: '8px',
                      backgroundColor: 'transparent',
                      color: 'var(--text-secondary)',
                      fontSize: '0.82rem',
                    }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    style={{
                      padding: '8px 18px',
                      borderRadius: '8px',
                      backgroundColor: '#2563EB',
                      color: '#fff',
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      border: 'none',
                      cursor: 'pointer',
                    }}
                  >
                    Confirmar Remarcação
                  </button>
                </div>
              </form>
            )}

            <div style={{ paddingTop: '12px', borderTop: '1px solid var(--border-subtle)', textAlign: 'center' }}>
              <a
                href={`https://agenda.agillex.com.br/admin/login?slug=${currentOrg.slug}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  fontSize: '0.74rem',
                  color: '#38BDF8',
                  textDecoration: 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                Gerenciar disponibilidade avançada no painel da Agenda <ExternalLink size={12} />
              </a>
            </div>
          </div>
        </div>
      )}
      {/* MODAL GERENCIAR SERVIÇO */}
      {serviceModalOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            backdropFilter: 'blur(6px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 115,
            padding: '16px',
          }}
          onClick={() => {
            if (!serviceSaving) setServiceModalOpen(false);
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '480px',
              backgroundColor: 'var(--bg-surface)',
              borderRadius: '16px',
              border: '1px solid var(--border-subtle)',
              padding: '24px',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div style={{ padding: '8px', borderRadius: '8px', backgroundColor: 'rgba(31, 111, 255, 0.15)', color: '#60A5FA' }}>
                  <Calendar size={18} />
                </div>
                <div>
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {editingService ? 'Editar Serviço' : 'Novo Serviço'}
                  </h3>
                  <p style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                    Defina o nome, valor e detalhes do serviço da sua empresa.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setServiceModalOpen(false)}
                style={{ padding: '6px', color: 'var(--text-muted)', background: 'transparent', border: 'none', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveService} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>
                  Nome do Serviço *
                </label>
                <input
                  required
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  placeholder="Ex: Agillex Agenda & Agendamento Online"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-surface-elevated)',
                    border: '1px solid var(--border-subtle)',
                    color: '#fff',
                    fontSize: '0.85rem',
                  }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>
                  Preço (R$) *
                </label>
                <input
                  required
                  value={servicePrice}
                  onChange={(e) => setServicePrice(e.target.value)}
                  placeholder="Ex: 89,00"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-surface-elevated)',
                    border: '1px solid var(--border-subtle)',
                    color: '#fff',
                    fontSize: '0.85rem',
                  }}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '5px' }}>
                  Descrição Comercial (Usada pela IA para responder aos clientes)
                </label>
                <textarea
                  rows={3}
                  value={serviceDesc}
                  onChange={(e) => setServiceDesc(e.target.value)}
                  placeholder="Ex: Implantação completa do sistema de agendamento online integrado ao WhatsApp e Google Calendar..."
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    backgroundColor: 'var(--bg-surface-elevated)',
                    border: '1px solid var(--border-subtle)',
                    color: '#fff',
                    fontSize: '0.82rem',
                    lineHeight: 1.4,
                    resize: 'vertical',
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '12px' }}>
                <button
                  type="button"
                  disabled={serviceSaving}
                  onClick={() => setServiceModalOpen(false)}
                  style={{
                    padding: '9px 16px',
                    borderRadius: '8px',
                    backgroundColor: 'transparent',
                    border: '1px solid var(--border-subtle)',
                    color: 'var(--text-secondary)',
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={serviceSaving}
                  style={{
                    padding: '9px 20px',
                    borderRadius: '8px',
                    background: 'linear-gradient(135deg, #1F6FFF, #1754C7)',
                    border: 'none',
                    color: '#fff',
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  {serviceSaving ? <Loader2 size={14} className="spin-slow" /> : <Check size={14} />}
                  Salvar Serviço
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
