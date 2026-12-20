import { enqueuePreviouslyReceivedAffiliateRefunds } from '../src/lib/asaas-partners-refund-recovery';
async function main() {
  const limit = Number(process.argv[2] || 500);
  if (!Number.isInteger(limit) || limit < 1 || limit > 2000) throw new Error('Informe limite inteiro entre 1 e 2000.');
  const result = await enqueuePreviouslyReceivedAffiliateRefunds(limit);
  process.stdout.write(JSON.stringify(result) + '\\n');
}
main().catch((error) => { process.stderr.write((error instanceof Error ? error.message : 'Falha na recuperação') + '\\n'); process.exitCode = 1; });
