'use client';

import React from 'react';
import { BookOpen, CheckCircle2, Sparkles, X } from 'lucide-react';

export interface TutorialContent {
  title: string;
  subtitle: string;
  setupSteps: string[];
  dailyUse: string[];
  tips: string[];
}

export const MODULE_TUTORIALS: Record<string, TutorialContent> = {
  overview: {
    title: 'Visão Geral do Workspace',
    subtitle: 'Acompanhe os indicadores operacionais e o status dos módulos ativos.',
    setupSteps: [
      'Confira na barra lateral os módulos liberados para a sua empresa.',
      'Use o menu "Conta & Plano" no rodapé da barra lateral para testar novos módulos ou assinar um plano.',
    ],
    dailyUse: [
      'Monitore o total de leads, atendimentos ativos e agendamentos do dia.',
      'Clique em qualquer atalho para abrir diretamente o Live Chat, Agenda ou Funil CRM.',
    ],
    tips: [
      'No celular, utilize a barra inferior fixa para alternar em 1 toque entre Agenda, Chat e CRM.',
    ],
  },
  agenda: {
    title: 'Tutorial: Agillex Agenda',
    subtitle: 'Agendamento online 24/7 com sincronização Google Calendar e lembretes no WhatsApp.',
    setupSteps: [
      'Cadastre os serviços oferecidos (nome, duração e valor) na aba de Serviços/Catálogo.',
      'Cadastre os profissionais da equipe e defina os horários de atendimento de cada um.',
      'Configure o link público da sua página de agendamento e, se desejar, conecte o Google Calendar.',
    ],
    dailyUse: [
      'Compartilhe o link público da agenda nas redes sociais, WhatsApp e Google Meu Negócio.',
      'Acompanhe na agenda os horários confirmados, remarcações, pacotes e recebimentos.',
    ],
    tips: [
      'Ative lembretes automáticos via WhatsApp para reduzir faltas de clientes.',
      'Você pode exigir sinal via Pix na reserva para diminuir cancelamentos de última hora.',
    ],
  },
  livechat: {
    title: 'Tutorial: Agillex Atende (Live Chat)',
    subtitle: 'Atendimento humanizado com IA no WhatsApp e transbordo para sua equipe.',
    setupSteps: [
      'Conecte seu número na aba "WhatsApp" lendo o QR Code da instância.',
      'Configure a personalidade, horário comercial e documentos na aba "Cérebro IA & RAG".',
    ],
    dailyUse: [
      'Acompanhe as conversas em tempo real pela lista lateral esquerda.',
      'Quando quiser assumir um atendimento manualmente, envie sua resposta direto pelo chat (a IA pausa automaticamente para você atender).',
    ],
    tips: [
      'Contatos salvos na sua agenda do WhatsApp e grupos são ignorados automaticamente para não misturar conversas pessoais com leads.',
    ],
  },
  kanban: {
    title: 'Tutorial: Funil CRM Kanban',
    subtitle: 'Organize seus leads comerciais por etapa até o fechamento.',
    setupSteps: [
      'Cadastre leads manualmente pelo botão "+ Novo Lead" ou receba automaticamente do WhatsApp/site.',
      'Utilize tags para identificar a origem (Google Maps, Site, Indicação, WhatsApp).',
    ],
    dailyUse: [
      'Mova os cards entre as colunas (Novo Lead → Em Atendimento IA → Follow-up → Agendado/Fechado).',
      'Clique em qualquer card para abrir o histórico completo da conversa, editar dados ou ir direto ao chat.',
    ],
    tips: [
      'Use a busca no topo do funil para localizar rapidamente qualquer cliente por nome ou telefone.',
    ],
  },
  cobranca: {
    title: 'Tutorial: Agillex Cobrança',
    subtitle: 'Régua automática de cobranças no WhatsApp com Pix integrado.',
    setupSteps: [
      'Ative ou pause cada estágio da régua (Preventivo D-2, Vencimento D0 e Recuperação D+2).',
      'Verifique seus dados de recebimento Pix/Asaas para liquidação automática com taxa fixa de R$ 1,99.',
    ],
    dailyUse: [
      'Use o painel de envio para disparar cobranças imediatas com código Pix Copia e Cola no WhatsApp.',
      'Acompanhe na tabela de histórico o status de cada notificação enviada.',
    ],
    tips: [
      'Mensagens preventivas 2 dias antes do vencimento aumentam a taxa de pagamento em dia sem desgaste com o cliente.',
    ],
  },
  reputacao: {
    title: 'Tutorial: Agillex Reputação',
    subtitle: 'Multiplique avaliações 5 estrelas no Google com filtro protetor de satisfação.',
    setupSteps: [
      'Configure o link oficial de avaliação do seu perfil no Google Meu Negócio.',
      'Defina a nota mínima para direcionamento público (recomendado: 4 ou 5 estrelas).',
    ],
    dailyUse: [
      'Envie pesquisas rápidas pós-atendimento pelo WhatsApp do cliente.',
      'Clientes satisfeitos (4–5★) vão direto para o Google Maps; notas 1–3★ ficam em canal privado para resolução interna.',
      'Use o gerador de respostas com IA para responder avaliações no Google com SEO local.',
    ],
    tips: [
      'Enviar a pesquisa logo após a conclusão do serviço gera a maior taxa de resposta.',
    ],
  },
  ged: {
    title: 'Tutorial: Agillex GED (Documentos)',
    subtitle: 'Arquivo digital em nuvem com controle de vencimentos e busca por texto.',
    setupSteps: [
      'Selecione a categoria do documento (Contrato, Certidão, Nota Fiscal, Laudo ou Outro).',
      'Informe a data de vencimento (quando aplicável) para ativar os alertas automáticos.',
    ],
    dailyUse: [
      'Clique em "Fazer Upload & Arquivar" para enviar arquivos de até 5 MB com segurança.',
      'Use a barra de pesquisa e os filtros por categoria para encontrar documentos em segundos.',
      'Monitore os badges de status: Válido, Vence em Breve (30 dias) e Expirado.',
    ],
    tips: [
      'Mantenha certidões negativas e contratos recorrentes com data de validade preenchida para nunca perder prazos.',
    ],
  },
  ai_brain: {
    title: 'Tutorial: Cérebro IA & RAG',
    subtitle: 'Personalize as instruções da sua IA, cadastre serviços e suba documentos.',
    setupSteps: [
      'Escreva ou ajuste o Prompt de Sistema com as regras de atendimento, horários e postura da sua empresa.',
      'Cadastre seus Serviços & Preços no bloco inferior para referência rápida.',
      'Envie arquivos (.txt, .md, .csv, .json, .pdf) na Base de Conhecimento (RAG) e clique em "Salvar Instruções da IA".',
    ],
    dailyUse: [
      'Sempre que lançar um novo produto, alterar preços ou mudar regras comerciais, atualize o prompt ou suba o arquivo atualizado no RAG.',
    ],
    tips: [
      'Defina claramente o que a IA NÃO deve responder (ex.: assuntos pessoais, cobranças de bancos) e quando ela deve encaminhar para humano.',
    ],
  },
  whatsapp: {
    title: 'Tutorial: Conexão WhatsApp',
    subtitle: 'Conecte o WhatsApp da sua empresa à plataforma.',
    setupSteps: [
      'Gere o QR Code nesta tela e leia pelo WhatsApp do aparelho da empresa (Aparelhos Conectados).',
      'Aguarde o indicador mudar para "WhatsApp Conectado" no topo da tela.',
    ],
    dailyUse: [
      'Mantenha o aparelho com internet ativa e evite desconectar a sessão no celular.',
    ],
    tips: [
      'Se trocar de aparelho ou número, desconecte a instância anterior e leia um novo QR Code.',
    ],
  },
  saas: {
    title: 'Tutorial: Painel SaaS & MRR (Master)',
    subtitle: 'Visão administrativa da operação AllLogic Online & Família Agillex.',
    setupSteps: [
      'Use o seletor de Workspace na barra lateral para inspecionar qualquer empresa cliente.',
    ],
    dailyUse: [
      'Acompanhe empresas em trial, assinaturas ativas, MRR e status operacional dos workspaces.',
    ],
    tips: [
      'Alterações de prompt e RAG no workspace "AllLogic Online & Agillex" refletem em tempo real no atendimento oficial.',
    ],
  },
};

export default function ProductTutorialModal({
  activeTab,
  isOpen,
  onClose,
}: {
  activeTab: string;
  isOpen: boolean;
  onClose: () => void;
}) {
  if (!isOpen) return null;
  const content = MODULE_TUTORIALS[activeTab] || MODULE_TUTORIALS.overview;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(3, 7, 18, 0.78)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9990,
        padding: '20px 16px',
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '580px',
          maxHeight: '88vh',
          overflowY: 'auto',
          backgroundColor: '#0F172A',
          color: '#F8FAFC',
          borderRadius: '16px',
          border: '1px solid rgba(56, 189, 248, 0.3)',
          padding: '24px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', marginBottom: '18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ padding: '9px', borderRadius: '10px', backgroundColor: 'rgba(56, 189, 248, 0.14)', color: '#38BDF8' }}>
              <BookOpen size={20} />
            </div>
            <div>
              <h2 style={{ fontSize: '1.1rem', fontWeight: 700, margin: 0, color: '#FFFFFF' }}>{content.title}</h2>
              <p style={{ fontSize: '0.8rem', color: '#94A3B8', margin: '3px 0 0' }}>{content.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'rgba(255,255,255,0.08)', border: 'none', color: '#CBD5E1', borderRadius: '8px', padding: '6px', cursor: 'pointer' }}
            aria-label="Fechar tutorial"
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <section style={{ backgroundColor: 'rgba(255,255,255,0.03)', border: '1px solid #1E293B', borderRadius: '12px', padding: '14px 16px' }}>
            <h3 style={{ fontSize: '0.82rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#38BDF8', margin: '0 0 10px' }}>
              1. Configuração Inicial
            </h3>
            <ol style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '0.84rem', color: '#E2E8F0', lineHeight: 1.5 }}>
              {content.setupSteps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </section>

          <section style={{ backgroundColor: 'rgba(255,255,255,0.03)', border: '1px solid #1E293B', borderRadius: '12px', padding: '14px 16px' }}>
            <h3 style={{ fontSize: '0.82rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#34D399', margin: '0 0 10px' }}>
              2. Uso no Dia a Dia
            </h3>
            <ul style={{ margin: 0, paddingLeft: '0', listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '0.84rem', color: '#E2E8F0', lineHeight: 1.5 }}>
              {content.dailyUse.map((item, idx) => (
                <li key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <CheckCircle2 size={15} color="#34D399" style={{ flexShrink: 0, marginTop: '3px' }} />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>

          <section style={{ backgroundColor: 'rgba(245, 158, 11, 0.08)', border: '1px solid rgba(245, 158, 11, 0.25)', borderRadius: '12px', padding: '14px 16px' }}>
            <h3 style={{ fontSize: '0.82rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: '#FBBF24', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Sparkles size={14} /> Dicas Práticas
            </h3>
            <ul style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', color: '#FDE68A', lineHeight: 1.45 }}>
              {content.tips.map((tip, idx) => (
                <li key={idx}>{tip}</li>
              ))}
            </ul>
          </section>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '18px' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '9px 18px',
              borderRadius: '8px',
              background: 'linear-gradient(135deg, #2563EB, #1D4ED8)',
              border: 'none',
              color: '#fff',
              fontSize: '0.84rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Entendi
          </button>
        </div>
      </div>
    </div>
  );
}
