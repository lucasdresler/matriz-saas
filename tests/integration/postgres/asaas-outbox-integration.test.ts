import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { connectionValidated } from '/tests/integration/postgres/setup.integration';
import { query } from '@/lib/db';
import {
  insertOutboxEntries,
  claimPendingOutboxRows,
  markOutboxDone,
  markOutboxFailure,
} from '@/lib/asaas-outbox';

describe('PostgreSQL Integration — Asaas Outbox e Concurrencia', () => {
  beforeAll(async () => {
    if (!connectionValidated) {
      throw new Error('Conexão não validada - DATABASE_URL inválida');
    }
  });

  afterAll(async () => {
    // As operacoes usam o pool de autocommit do modulo @/lib/db (o mesmo usado
    // pelas funcoes de outbox). O pool de transacao do setup e gerenciado por
    // setup.integration.ts; nao encerra-lo aqui para evitar 'end' duplicado.
  });

  beforeEach(async () => {
    // Limpar tabelas entre testes no pool de autocommit usado pelo modulo
    await query('DELETE FROM public.asaas_webhook_outbox');
    await query('DELETE FROM public.asaas_webhook_events');
    await query('DELETE FROM public.organizations');
  });

  describe('Insercao de Outbox', () => {
    const insertEvent = async (eventId: string, eventType: string) => {
      await query(
        `INSERT INTO public.asaas_webhook_events (id, event_id, event_type, status)
         VALUES (gen_random_uuid(), $1, $2, 'received')`,
        [eventId, eventType]
      );
    };

    it('deve inserir entradas com idempotency_key e status pending', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';

      await query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clinica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await insertEvent('evt-001', 'whatsapp_notification');

      await insertOutboxEntries(
        { query },
        [{
          asaas_event_id: 'evt-001',
          effect_type: 'whatsapp_notification',
          idempotency_key: 'asaas:outbox:evt-001:whatsapp:confirmado',
          payload: { stage: 'confirmado' },
        }]
      );

      const { rows } = await query(
        'SELECT idempotency_key, status FROM public.asaas_webhook_outbox WHERE idempotency_key = $1',
        ['asaas:outbox:evt-001:whatsapp:confirmado']
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('pending');
    });

    it('deve evitar duplicidade com ON CONFLICT idempotency_key DO NOTHING', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';

      await query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clinica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await insertEvent('evt-002', 'whatsapp_notification');

      await insertOutboxEntries(
        { query },
        [{
          asaas_event_id: 'evt-002',
          effect_type: 'whatsapp_notification',
          idempotency_key: 'asaas:outbox:evt-002:whatsapp:confirmado',
          payload: { stage: 'confirmado' },
        }]
      );

      await insertOutboxEntries(
        { query },
        [{
          asaas_event_id: 'evt-002',
          effect_type: 'whatsapp_notification',
          idempotency_key: 'asaas:outbox:evt-002:whatsapp:confirmado',
          payload: { stage: 'confirmado' },
        }]
      );

      const { rows } = await query(
        'SELECT count(*) AS count FROM public.asaas_webhook_outbox WHERE idempotency_key = $1',
        ['asaas:outbox:evt-002:whatsapp:confirmado']
      );
      // ON CONFLICT DO NOTHING garante que so ha 1 registro
      expect(Number(rows[0].count)).toBe(1);
    });
  });

  describe('Claim Pending com FOR UPDATE SKIP LOCKED', () => {
    const insertEvent = async (eventId: string, eventType: string) => {
      await query(
        `INSERT INTO public.asaas_webhook_events (id, event_id, event_type, status)
         VALUES (gen_random_uuid(), $1, $2, 'received')`,
        [eventId, eventType]
      );
    };

    it('deve reivindicar linhas pendentes de forma segura com FOR UPDATE SKIP LOCKED', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';

      await query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clinica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await insertEvent('evt-concorrente-1', 'whatsapp_notification');
      await insertEvent('evt-concorrente-2', 'whatsapp_notification');

      await query(
        `INSERT INTO public.asaas_webhook_outbox
         (asaas_event_id, effect_type, idempotency_key, payload, status)
         VALUES ('evt-concorrente-1', 'whatsapp_notification',
           'asaas:outbox:evt-concorrente:1', '{}', 'pending')`,
        []
      );

      await query(
        `INSERT INTO public.asaas_webhook_outbox
         (asaas_event_id, effect_type, idempotency_key, payload, status)
         VALUES ('evt-concorrente-2', 'whatsapp_notification',
           'asaas:outbox:evt-concorrente:2', '{}', 'pending')`,
        []
      );

      const claimed = await claimPendingOutboxRows(5);
      expect(claimed).toHaveLength(2);

      const { rows: claimedRows } = await query(
        'SELECT status, idempotency_key FROM public.asaas_webhook_outbox WHERE status = $1',
        ['processing']
      );
      expect(claimedRows).toHaveLength(2);
    });

    it('deve respeitar o limite de lote', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';

      await query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clinica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await insertEvent('evt-lote-1', 'whatsapp_notification');
      await insertEvent('evt-lote-2', 'whatsapp_notification');
      await insertEvent('evt-lote-3', 'whatsapp_notification');

      await query(
        `INSERT INTO public.asaas_webhook_outbox
         (asaas_event_id, effect_type, idempotency_key, payload, status)
         VALUES ('evt-lote-1', 'whatsapp_notification', 'key1', '{}', 'pending')`,
        []
      );
      await query(
        `INSERT INTO public.asaas_webhook_outbox
         (asaas_event_id, effect_type, idempotency_key, payload, status)
         VALUES ('evt-lote-2', 'whatsapp_notification', 'key2', '{}', 'pending')`,
        []
      );
      await query(
        `INSERT INTO public.asaas_webhook_outbox
         (asaas_event_id, effect_type, idempotency_key, payload, status)
         VALUES ('evt-lote-3', 'whatsapp_notification', 'key3', '{}', 'pending')`,
        []
      );

      const claimed = await claimPendingOutboxRows(2);
      expect(claimed).toHaveLength(2);

      const claimed2 = await claimPendingOutboxRows(10);
      // Restam as linhas nao reivindicadas no primeiro lote (3 inseridas - 2 reivindicadas = 1)
      expect(claimed2).toHaveLength(1);
      expect(claimed2[0].idempotency_key).toBe('key3');
    });
  });

  describe('Mark Outbox Done/Failure', () => {
    const insertEvent = async (eventId: string, eventType: string) => {
      await query(
        `INSERT INTO public.asaas_webhook_events (id, event_id, event_type, status)
         VALUES (gen_random_uuid(), $1, $2, 'received')`,
        [eventId, eventType]
      );
    };

    it('deve marcar outbox como done', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';

      await query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clinica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await insertEvent('evt-mark-done', 'whatsapp_notification');

      const { rows: inserted } = await query(
        `INSERT INTO public.asaas_webhook_outbox
         (asaas_event_id, effect_type, idempotency_key, payload, status)
         VALUES ('evt-mark-done', 'whatsapp_notification', 'key:done', '{}', 'processing')
         RETURNING id`,
        []
      );
      const outboxId = inserted[0].id;

      await markOutboxDone(outboxId);

      const { rows } = await query(
        'SELECT status, processed_at FROM public.asaas_webhook_outbox WHERE id = $1',
        [outboxId]
      );
      expect(rows[0].status).toBe('done');
      expect(rows[0].processed_at).not.toBeNull();
    });

    it('deve marcar como retry quando attempts abaixo de max_attempts', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';

      await query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clinica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await insertEvent('evt-retry', 'whatsapp_notification');

      // Insere com attempts=2 e status pending; a reclamacao (claim) incrementa para 3
      const { rows: inserted } = await query(
        `INSERT INTO public.asaas_webhook_outbox
         (asaas_event_id, effect_type, idempotency_key, payload, status, attempts, max_attempts)
         VALUES ('evt-retry', 'whatsapp_notification', 'key:retry', '{}', 'pending', 2, 5)
         RETURNING id`,
        []
      );
      const outboxId = inserted[0].id;

      const claimed = await claimPendingOutboxRows(5);
      expect(claimed).toHaveLength(1);

      const outcome = await markOutboxFailure(outboxId, new Error('timeout externa'), 5);
      expect(outcome).toBe('retry');

      const { rows } = await query(
        'SELECT status, attempts FROM public.asaas_webhook_outbox WHERE id = $1',
        [outboxId]
      );
      expect(rows[0].status).toBe('pending');
      expect(rows[0].attempts).toBe(3);
    });

    it('deve marcar como falha permanente quando attempts excede max_attempts', async () => {
      const orgId = '00000000-0000-0000-0000-000000000001';

      await query(
        `INSERT INTO public.organizations (id, name, slug, plan)
         VALUES ($1, 'Clinica Teste', 'clinica-teste', 'Starter')`,
        [orgId]
      );

      await insertEvent('evt-falha', 'whatsapp_notification');

      const { rows: inserted } = await query(
        `INSERT INTO public.asaas_webhook_outbox
         (asaas_event_id, effect_type, idempotency_key, payload, status, attempts, max_attempts)
         VALUES ('evt-falha', 'whatsapp_notification', 'key:falha', '{}', 'processing', 5, 5)
         RETURNING id`,
        []
      );
      const outboxId = inserted[0].id;

      const outcome = await markOutboxFailure(outboxId, new Error('falha do provedor externo'), 5);
      expect(outcome).toBe('permanent');

      const { rows } = await query(
        'SELECT status, last_error FROM public.asaas_webhook_outbox WHERE id = $1',
        [outboxId]
      );
      expect(rows[0].status).toBe('failed');
    });
  });
});
