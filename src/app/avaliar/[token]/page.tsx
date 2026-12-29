'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Star, CheckCircle2, ExternalLink, ShieldCheck } from 'lucide-react';

interface SurveyInfo {
  customerName: string;
  serviceName: string | null;
  businessName: string;
  googleReviewUrl: string;
  minRatingForGoogle: number;
  status: string;
}

export default function AvaliarPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || '';
  const [survey, setSurvey] = useState<SurveyInfo | null>(null);
  const [error, setError] = useState('');
  const [rating, setRating] = useState<number>(5);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [doneResult, setDoneResult] = useState<{ isPromoter: boolean; googleReviewUrl: string | null } | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/public/avaliar/${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && d.survey) setSurvey(d.survey);
        else setError(d?.error || 'Link não encontrado.');
      })
      .catch(() => setError('Não foi possível carregar a pesquisa.'));
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`/api/public/avaliar/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, comment }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Erro ao registrar avaliação.');
      } else {
        setDoneResult({ isPromoter: Boolean(data.isPromoter), googleReviewUrl: data.googleReviewUrl || null });
      }
    } catch {
      setError('Erro de conexão.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main style={{ minHeight: '100vh', background: '#070B14', color: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
      <div style={{ maxWidth: '480px', width: '100%', background: '#0F172A', borderRadius: '18px', border: '1px solid #1E293B', padding: '28px' }}>
        {error ? (
          <p style={{ color: '#F87171', textAlign: 'center', fontWeight: 600 }}>{error}</p>
        ) : !survey ? (
          <p style={{ color: '#94A3B8', textAlign: 'center' }}>Carregando pesquisa...</p>
        ) : doneResult ? (
          <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '16px', alignItems: 'center' }}>
            <CheckCircle2 size={46} color="#10B981" />
            <h1 style={{ fontSize: '1.35rem', fontWeight: 800 }}>Obrigado pela sua avaliação!</h1>
            {doneResult.isPromoter && doneResult.googleReviewUrl ? (
              <>
                <p style={{ color: '#CBD5E1', fontSize: '0.92rem' }}>
                  Ficamos muito felizes com suas {rating} estrelas! Toque no botão abaixo para publicar seu elogio diretamente no nosso Google Maps:
                </p>
                <a
                  href={doneResult.googleReviewUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#10B981', color: '#052E16', fontWeight: 800, padding: '12px 20px', borderRadius: '10px', textDecoration: 'none' }}
                >
                  Avaliar no Google Maps <ExternalLink size={16} />
                </a>
              </>
            ) : (
              <p style={{ color: '#CBD5E1', fontSize: '0.92rem' }}>
                Seu retorno foi encaminhado em sigilo diretamente à gerência da <strong>{survey.businessName}</strong> para melhoria contínua do nosso atendimento.
              </p>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div style={{ textAlign: 'center' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#38BDF8', textTransform: 'uppercase' }}>
                Pesquisa de Satisfação
              </span>
              <h1 style={{ fontSize: '1.35rem', fontWeight: 800, marginTop: '6px' }}>{survey.businessName}</h1>
              <p style={{ color: '#94A3B8', fontSize: '0.88rem', marginTop: '6px' }}>
                Olá, <strong>{survey.customerName}</strong>! Como foi sua experiência{survey.serviceName ? ` em ${survey.serviceName}` : ''}?
              </p>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', padding: '10px 0' }}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(n)}
                  style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px' }}
                  aria-label={`${n} estrelas`}
                >
                  <Star
                    size={36}
                    color={n <= rating ? '#FBBF24' : '#475569'}
                    fill={n <= rating ? '#FBBF24' : 'transparent'}
                  />
                </button>
              ))}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: '#CBD5E1', marginBottom: '6px' }}>
                Comentário ou sugestão (opcional)
              </label>
              <textarea
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Conte rapidamente como foi o atendimento..."
                style={{ width: '100%', background: '#020617', color: '#F8FAFC', border: '1px solid #334155', borderRadius: '10px', padding: '10px' }}
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              style={{ background: '#2563EB', color: '#fff', fontWeight: 700, padding: '12px', borderRadius: '10px', border: 'none', cursor: 'pointer' }}
            >
              {submitting ? 'Enviando...' : 'Enviar Avaliação'}
            </button>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '0.72rem', color: '#64748B' }}>
              <ShieldCheck size={13} /> Ambiente protegido • Agillex Reputação
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
