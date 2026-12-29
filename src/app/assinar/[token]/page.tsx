'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { FileCheck, Download, ShieldCheck, CheckCircle2 } from 'lucide-react';

interface SignRequestInfo {
  signerName: string;
  signerCpfCnpj?: string | null;
  status: string;
  documentSha256: string;
  signatureHash?: string | null;
  signedAt?: string | null;
  documentTitle: string;
  fileName: string;
  fileSize: string;
  organizationName: string;
}

export default function AssinarDocumentoPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || '';
  const [info, setInfo] = useState<SignRequestInfo | null>(null);
  const [error, setError] = useState('');
  const [signerName, setSignerName] = useState('');
  const [signerCpfCnpj, setSignerCpfCnpj] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<{ signatureHash: string; signedAt: string } | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/public/ged-sign/${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && d.request) {
          setInfo(d.request);
          setSignerName(d.request.signerName || '');
        } else {
          setError(d?.error || 'Documento não localizado.');
        }
      })
      .catch(() => setError('Erro ao carregar solicitação de assinatura.'));
  }, [token]);

  const handleSign = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(`/api/public/ged-sign/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ signerName, signerCpfCnpj, accepted }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Não foi possível concluir a assinatura.');
      } else {
        setReceipt({ signatureHash: data.signatureHash, signedAt: data.signedAt });
      }
    } catch {
      setError('Falha de rede.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main style={{ minHeight: '100vh', background: '#070B14', color: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
      <div style={{ maxWidth: '540px', width: '100%', background: '#0F172A', borderRadius: '18px', border: '1px solid #1E293B', padding: '28px' }}>
        {error ? (
          <p style={{ color: '#F87171', fontWeight: 600, textAlign: 'center' }}>{error}</p>
        ) : !info ? (
          <p style={{ color: '#94A3B8', textAlign: 'center' }}>Carregando documento para assinatura...</p>
        ) : info.status === 'signed' || receipt ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', textAlign: 'center', alignItems: 'center' }}>
            <CheckCircle2 size={46} color="#10B981" />
            <h1 style={{ fontSize: '1.35rem', fontWeight: 800 }}>Documento Assinado Eletronicamente</h1>
            <p style={{ color: '#CBD5E1', fontSize: '0.9rem' }}>
              <strong>{info.documentTitle}</strong> ({info.fileName}) — {info.organizationName}
            </p>
            <div style={{ width: '100%', textAlign: 'left', background: '#020617', padding: '14px', borderRadius: '10px', border: '1px solid #1E293B', fontSize: '0.78rem', fontFamily: 'monospace', wordBreak: 'break-all' }}>
              <div>SHA-256 Documento: {info.documentSha256}</div>
              <div>Hash da Assinatura: {receipt?.signatureHash || info.signatureHash}</div>
              <div>Data/Hora UTC: {receipt?.signedAt || info.signedAt}</div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSign} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <FileCheck size={28} color="#38BDF8" />
              <div>
                <div style={{ fontSize: '0.75rem', color: '#38BDF8', fontWeight: 700, textTransform: 'uppercase' }}>
                  Agillex GED • Assinatura Eletrônica
                </div>
                <h1 style={{ fontSize: '1.2rem', fontWeight: 800 }}>{info.documentTitle}</h1>
              </div>
            </div>

            <div style={{ background: '#020617', borderRadius: '10px', padding: '12px', border: '1px solid #1E293B', fontSize: '0.82rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div><strong>Emissor:</strong> {info.organizationName}</div>
                <div style={{ color: '#94A3B8' }}>{info.fileName} • {info.fileSize}</div>
                <div style={{ color: '#64748B', fontSize: '0.72rem', fontFamily: 'monospace' }}>
                  SHA-256: {info.documentSha256.slice(0, 24)}...
                </div>
              </div>
              <a
                href={`/api/public/ged-sign/${encodeURIComponent(token)}?download=1`}
                target="_blank"
                rel="noreferrer"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: '#1E293B', color: '#38BDF8', padding: '8px 12px', borderRadius: '8px', textDecoration: 'none', fontWeight: 600 }}
              >
                <Download size={15} /> Visualizar / Baixar
              </a>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: '#CBD5E1', marginBottom: '4px' }}>Nome completo do signatário</label>
              <input
                type="text"
                required
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                style={{ width: '100%', background: '#020617', color: '#F8FAFC', border: '1px solid #334155', borderRadius: '8px', padding: '10px' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', color: '#CBD5E1', marginBottom: '4px' }}>CPF ou CNPJ</label>
              <input
                type="text"
                required
                placeholder="Somente números ou formatado"
                value={signerCpfCnpj}
                onChange={(e) => setSignerCpfCnpj(e.target.value)}
                style={{ width: '100%', background: '#020617', color: '#F8FAFC', border: '1px solid #334155', borderRadius: '8px', padding: '10px' }}
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '0.82rem', color: '#CBD5E1', cursor: 'pointer' }}>
              <input type="checkbox" required checked={accepted} onChange={(e) => setAccepted(e.target.checked)} style={{ marginTop: '3px' }} />
              <span>Confirmo que li integralmente o documento acima e concordo em assiná-lo eletronicamente com registro de IP, data/hora e hash SHA-256.</span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              style={{ background: '#10B981', color: '#052E16', fontWeight: 800, padding: '12px', borderRadius: '10px', border: 'none', cursor: 'pointer' }}
            >
              {submitting ? 'Registrando assinatura...' : 'Assinar Eletronicamente Agora'}
            </button>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '0.72rem', color: '#64748B' }}>
              <ShieldCheck size={13} /> Registro criptográfico SHA-256 • Agillex GED
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
