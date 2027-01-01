import crypto from 'crypto';
import https from 'https';
import net from 'node:net';
import { requireEnv } from '@/lib/env';

export interface WhmCreateAccountInput {
  domain: string;
  contactemail: string;
  planId: string;
  username?: string;
  password?: string;
  customerName?: string;
}

export interface WhmExistingAccount {
  username: string;
  domain: string;
  email: string;
  plan: string;
  suspended: boolean;
  ip?: string;
}

export interface WhmAccountResult {
  success: boolean;
  alreadyExists?: boolean;
  domain: string;
  username: string;
  password: string;
  cpanelUrl: string;
  serverIp: string;
  nameservers: string[];
  package: string;
  message: string;
  rawResponse?: any;
}

export interface WhmRemoveAccountInput {
  username: string;
}

export interface WhmRemoveAccountResult {
  success: boolean;
  username: string;
  message: string;
  rawResponse?: any;
}

const DEFAULT_WHM_TIMEOUT_MS = 30000;
const HOST_PLACEHOLDERS = new Set(['seu-servidor-whm.com', 'seu.servidor.whm.com', 'whm.example.com']);
const USER_PLACEHOLDERS = new Set(['usuario-whm', 'seu_usuario', 'seu-usuario']);

function isPlaceholderHost(host: string): boolean {
  return !host || HOST_PLACEHOLDERS.has(host.toLowerCase());
}

function isPlaceholderUser(user: string): boolean {
  return !user || USER_PLACEHOLDERS.has(user.toLowerCase());
}

function isPlaceholderToken(token: string): boolean {
  if (!token) return true;
  const normalized = token.toLowerCase();
  return (
    normalized === 'placeholder'
    || normalized.startsWith('seu-token-')
    || normalized.startsWith('seu_token')
    || normalized.startsWith('sua-chave-')
  );
}

export class WhmService {
  private host: string = '';
  private port: string = '';
  private user: string = '';
  private apiToken: string = '';
  private isConfigured: boolean = false;
  private timeoutMs: number;

  constructor(options?: { timeoutMs?: number }) {
    this.host = '';
    this.port = '';
    this.user = '';
    this.apiToken = '';
    this.isConfigured = false;
    this.timeoutMs = options?.timeoutMs && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_WHM_TIMEOUT_MS;
  }

  private ensureConfigured(): void {
    const host = requireEnv('WHM_HOST').trim();
    const port = requireEnv('WHM_PORT').trim();
    const user = requireEnv('WHM_USER').trim();
    const apiToken = requireEnv('WHM_API_TOKEN').trim();
    const parsedPort = Number.parseInt(port, 10);
    if (
      !Number.isFinite(parsedPort)
      || parsedPort <= 0
      || parsedPort > 65535
      || isPlaceholderHost(host)
      || isPlaceholderUser(user)
      || isPlaceholderToken(apiToken)
    ) {
      throw new Error('Credenciais ou host WHM inválidos (placeholder ou porta inválida).');
    }
    this.host = host;
    this.port = port;
    this.user = user;
    this.apiToken = apiToken;
    this.isConfigured = true;
  }

  hasCredentials(): boolean {
    const host = process.env.WHM_HOST?.trim() || '';
    const port = Number.parseInt(process.env.WHM_PORT || '', 10);
    const user = process.env.WHM_USER?.trim() || '';
    const token = process.env.WHM_API_TOKEN?.trim() || '';
    return Boolean(
      !isPlaceholderHost(host)
      && Number.isFinite(port)
      && port > 0
      && port <= 65535
      && !isPlaceholderUser(user)
      && !isPlaceholderToken(token)
    );
  }

  /**
   * Mapeia o ID do plano comercial para o identificador técnico do pacote WHM
   */
  private resolvePackage(planId: string): string {
    const cleanId = planId.toLowerCase().replace('hospedagem_', '');
    switch (cleanId) {
      case 'essencial':
        return 'top_essencial';
      case 'profissional':
        return 'top_profissional';
      case 'avancado':
      case 'avançado':
        return 'top_avancado';
      case 'empresarial':
        return 'top_empresarial';
      default:
        return 'top_profissional';
    }
  }

  private normalizeDomain(rawDomain: string): string {
    const cleaned = String(rawDomain || '')
      .toLowerCase()
      .trim()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/.*$/, '');
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cleaned)) {
      return '';
    }
    return cleaned;
  }

  private mapExistingAccount(raw: any): WhmExistingAccount {
    return {
      username: String(raw?.user || raw?.username || ''),
      domain: String(raw?.domain || '').toLowerCase(),
      email: String(raw?.email || ''),
      plan: String(raw?.plan || ''),
      suspended: raw?.suspended === 1 || raw?.suspended === '1' || raw?.suspended === true,
      ip: raw?.ip ? String(raw.ip) : undefined,
    };
  }

  /**
   * Executa chamadas autenticadas na WHM API v1 via módulo nativo https
   */
  private async executeWhmGet(functionName: string, params: Record<string, string>): Promise<any> {
    this.ensureConfigured();
    const query = new URLSearchParams(params).toString();
    const path = `/json-api/${functionName}?${query}`;

    return new Promise((resolve, reject) => {
      const options: https.RequestOptions = {
        hostname: this.host,
        port: parseInt(this.port, 10),
        path,
        method: 'GET',
        headers: {
          Authorization: `whm ${this.user}:${this.apiToken}`,
        },
        rejectUnauthorized: net.isIP(this.host) === 0 && process.env.WHM_TLS_INSECURE !== 'true',
      };

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              reject(new Error(`Resposta inesperada do WHM (status ${res.statusCode}): payload JSON inválido`));
              return;
            }
            if (res.statusCode && res.statusCode >= 400 && parsed?.metadata?.result !== 1) {
              const reason = parsed?.metadata?.reason || parsed?.cpanelresult?.error || parsed?.error || 'Acesso ou requisição rejeitada';
              reject(new Error(`Erro HTTP ${res.statusCode} do WHM: ${reason}`));
              return;
            }
            resolve(parsed);
          } catch {
            reject(new Error(`Resposta inválida do WHM (status ${res.statusCode}): ${data.slice(0, 200)}`));
          }
        });
      });

      req.on('error', (err) => {
        reject(new Error(`Falha de rede ao conectar no WHM: ${err.message}`));
      });

      req.setTimeout(this.timeoutMs, () => {
        req.destroy();
        reject(new Error('Timeout ao aguardar resposta do servidor WHM'));
      });

      req.end();
    });
  }

  /**
   * Gera um nome de usuário cPanel válido (máximo 14 caracteres alfanuméricos, iniciando por letra)
   */
  public generateUsername(domain: string, fallbackName?: string): string {
    let clean = domain
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('.')[0]
      .replace(/[^a-z0-9]/g, '');

    if (!clean && fallbackName) {
      clean = fallbackName.toLowerCase().replace(/[^a-z0-9]/g, '');
    }

    if (!clean || !/^[a-z]/.test(clean)) {
      clean = `al${clean || 'user'}`;
    }

    // Adiciona sufixo numérico criptográfico de 2 dígitos para evitar colisões
    const randomSuffix = crypto.randomInt(10, 100);
    const base = clean.slice(0, 11);
    return `${base}${randomSuffix}`.slice(0, 14);
  }

  /**
   * Gera uma senha temporária segura de alta entropia (CSPRNG)
   */
  public generateSecurePassword(): string {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnpqrstuvwxyz';
    const numbers = '23456789';
    const special = '!@#$%^&*()_+';
    const all = upper + lower + numbers + special;

    const chars: string[] = [
      upper[crypto.randomInt(0, upper.length)],
      lower[crypto.randomInt(0, lower.length)],
      numbers[crypto.randomInt(0, numbers.length)],
      special[crypto.randomInt(0, special.length)],
    ];

    for (let i = 0; i < 12; i++) {
      chars.push(all[crypto.randomInt(0, all.length)]);
    }

    // Fisher-Yates shuffle com CSPRNG
    for (let i = chars.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }

    return chars.join('');
  }

  /**
   * Lista contas cPanel cadastradas no WHM (WHM API v1: listaccts)
   */
  async listAccounts(): Promise<WhmExistingAccount[]> {
    this.ensureConfigured();
    const data = await this.executeWhmGet('listaccts', {
      'api.version': '1',
    });

    if (data?.metadata?.result !== 1) {
      throw new Error(data?.metadata?.reason || 'Falha ao consultar contas no WHM');
    }

    const accounts = Array.isArray(data?.data?.acct) ? data.data.acct : [];
    return accounts.map((acct: any) => this.mapExistingAccount(acct));
  }

  /**
   * Busca conta cPanel existente para o domínio informado (pré-checagem idempotente)
   */
  async getAccountByDomain(rawDomain: string): Promise<WhmExistingAccount | null> {
    this.ensureConfigured();
    const cleanDomain = this.normalizeDomain(rawDomain);
    if (!cleanDomain) {
      throw new Error('Domínio inválido para consulta no WHM.');
    }

    const data = await this.executeWhmGet('listaccts', {
      'api.version': '1',
      searchtype: 'domain',
      search: cleanDomain,
    });

    if (data?.metadata?.result !== 1) {
      throw new Error(data?.metadata?.reason || 'Falha ao consultar domínio no WHM');
    }

    const accounts = Array.isArray(data?.data?.acct) ? data.data.acct : [];
    const match = accounts.find(
      (acct: any) => String(acct?.domain || '').toLowerCase() === cleanDomain
    );
    return match ? this.mapExistingAccount(match) : null;
  }

  private buildExistingAccountResult(
    existing: WhmExistingAccount,
    fallbackPkg: string
  ): WhmAccountResult {
    return {
      success: true,
      alreadyExists: true,
      domain: existing.domain,
      username: existing.username,
      password: '',
      cpanelUrl: `https://${this.host}:2083`,
      serverIp: existing.ip || this.host,
      nameservers: ['ns1.alllogiconline.com.br', 'ns2.alllogiconline.com.br'],
      package: existing.plan || fallbackPkg,
      message: 'Conta cPanel já existente no WHM (provisionamento idempotente).',
    };
  }

  /**
   * Provisiona automaticamente a conta cPanel via WHM API v1 (com checagem prévia idempotente)
   */
  async createAccount(input: WhmCreateAccountInput): Promise<WhmAccountResult> {
    this.ensureConfigured();
    const domain = this.normalizeDomain(input.domain);
    if (!domain) {
      throw new Error('Falha no provisionamento da hospedagem: domínio não informado.');
    }

    const nameservers = ['ns1.alllogiconline.com.br', 'ns2.alllogiconline.com.br'];
    const serverIp = this.host;
    const cpanelUrl = `https://${this.host}:2083`;

    try {
      const existing = await this.getAccountByDomain(domain);
      if (existing) {
        console.log(`[WhmService] Conta cPanel já existente no WHM para ${domain}: ${existing.username} (retorno idempotente)`);
        return this.buildExistingAccountResult(existing, this.resolvePackage(input.planId));
      }

      const pkg = this.resolvePackage(input.planId);
      const username = input.username || this.generateUsername(domain, input.customerName);
      const password = input.password || this.generateSecurePassword();

      const data = await this.executeWhmGet('createacct', {
        'api.version': '1',
        username,
        domain,
        plan: pkg,
        contactemail: input.contactemail || `contato@${domain}`,
        password,
      });

      if (data?.metadata?.result !== 1) {
        const reason = String(data.metadata?.reason || 'Erro desconhecido ao criar conta no WHM');
        if (/already exists|já existe|domain.*exist/i.test(reason)) {
          const raceExisting = await this.getAccountByDomain(domain);
          if (raceExisting) {
            console.log(`[WhmService] Conta detectada após concorrência em ${domain}: ${raceExisting.username}`);
            return this.buildExistingAccountResult(raceExisting, pkg);
          }
        }
        throw new Error(reason);
      }

      console.log(`[WhmService] Conta cPanel criada com sucesso no WHM: ${username} (${domain})`);

      return {
        success: true,
        alreadyExists: false,
        domain,
        username,
        password,
        cpanelUrl,
        serverIp,
        nameservers,
        package: pkg,
        message: 'Conta cPanel provisionada com sucesso no servidor!',
        rawResponse: data,
      };
    } catch (error: any) {
      console.error('[WhmService] Erro ao provisionar conta no WHM:', error?.message || error);
      throw new Error(`Falha no provisionamento da hospedagem: ${error.message}`);
    }
  }

  /**
   * Remove uma conta cPanel existente via WHM API v1 (removeacct).
   * Operacao destrutiva autorizada unicamente para a conta especificada pelo fundador.
   */
  async removeAccount(input: WhmRemoveAccountInput): Promise<WhmRemoveAccountResult> {
    this.ensureConfigured();
    const username = String(input.username || '').trim();
    if (!username || !/^[a-z0-9][a-z0-9]*$/.test(username)) {
      throw new Error('Falha ao remover conta: username cPanel invalido.');
    }

    const data = await this.executeWhmGet('removeacct', {
      'api.version': '1',
      user: username,
    });

    if (data?.metadata?.result !== 1) {
      const reason = String(data?.metadata?.reason || 'Erro desconhecido ao remover conta no WHM');
      throw new Error(reason);
    }

    console.log(`[WhmService] Conta cPanel removida com sucesso no WHM: ${username}`);

    return {
      success: true,
      username,
      message: 'Conta cPanel removida do servidor com sucesso!',
      rawResponse: data,
    };
  }
}

export const whmService = new WhmService();
