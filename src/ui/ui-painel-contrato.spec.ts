import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'fs';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { join } from 'path';
import { AmbienteController } from '../ambiente/ambiente.controller';
import { AmbienteService } from '../ambiente/ambiente.service';
import { CreateAmbienteDto } from '../ambiente/dto/create-ambiente.dto';
import { UpdateAmbienteDto } from '../ambiente/dto/update-ambiente.dto';
import { ApiKeysController } from '../api-keys/api-keys.controller';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { CreateApiKeyDto } from '../api-keys/dto/create-api-key.dto';
import { AdminKeyGuard } from '../api-keys/guards/admin-key.guard';
import { AdminOrApiKeyGuard } from '../api-keys/guards/admin-or-api-key.guard';
import { ApiKeyGuard } from '../api-keys/guards/api-key.guard';
import { DeadLetterController } from '../dead-letter/dead-letter.controller';
import { DeadLetterService } from '../dead-letter/dead-letter.service';
import { CreateInboxDto } from '../inbox/dto/create-inbox.dto';
import { UpdateInboxDto } from '../inbox/dto/update-inbox.dto';
import { InboxController } from '../inbox/inbox.controller';
import { InboxService } from '../inbox/inbox.service';
import { MetaErrorLogsController } from '../meta-error-logs/meta-error-logs.controller';
import { MetaErrorLogsService } from '../meta-error-logs/meta-error-logs.service';
import { CreateRedirecionamentoWebhookDto } from '../redirecionamentos-webhooks/dto/create-redirecionamento-webhook.dto';
import { UpdateRedirecionamentoWebhookDto } from '../redirecionamentos-webhooks/dto/update-redirecionamento-webhook.dto';
import { RedirecionamentosWebhooksController } from '../redirecionamentos-webhooks/redirecionamentos-webhooks.controller';
import { RedirecionamentosWebhooksService } from '../redirecionamentos-webhooks/redirecionamentos-webhooks.service';
import { CreateFlowCallbackDto } from '../wpp-flow-callbacks/dto/create-flow-callback.dto';
import { UpdateFlowCallbackDto } from '../wpp-flow-callbacks/dto/update-flow-callback.dto';
import { WppFlowCallbacksController } from '../wpp-flow-callbacks/wpp-flow-callbacks.controller';
import { WppFlowCallbacksService } from '../wpp-flow-callbacks/wpp-flow-callbacks.service';

/**
 * Contrato do painel `/ui` com o backend. O script REAL de `index.html` fala por
 * HTTP com os controllers, guards de rota e DTOs REAIS (só os serviços são
 * dubles). Se um DTO mudar sem o painel acompanhar, é aqui que quebra.
 */

type Row = Record<string, unknown>;
type Field = { key: string; required?: boolean };
interface Resource {
  name: string;
  createFields: Field[] | null;
  updateFields: Field[] | null;
}
interface Painel {
  creds: { admin: string; apiKey: string };
  credsForm: { admin: string; apiKey: string; remember: boolean };
  form: Row;
  rows: Row[];
  filters: Record<string, string>;
  search: string;
  sort: { key: string; dir: string };
  page: number;
  pageCount: number;
  total: number;
  filteredTotal: number;
  truncated: boolean;
  createdSecret: string;
  formError: string;
  message: { text: string };
  rangeText: string;
  timezone: string;
  now: number;
  saving: boolean;
  isBusy(action: string, row: Row): boolean;
  isExpired(key: string, v: unknown): boolean;
  ask: (title: string, text: string) => Promise<boolean>;
  init(): Promise<void>;
  select(name: string): Promise<void>;
  openCreate(): void;
  isRequired(f: Field): boolean;
  openEdit(row: Row): void;
  submitForm(): Promise<void>;
  remove(row: Row): Promise<void>;
  resend(row: Row): Promise<void>;
  testEndpoint(row: Row): Promise<void>;
  loadMore(): Promise<void>;
  submitCreds(): Promise<void>;
  refresh(resetPage?: boolean): void;
  toggleSort(key: string): void;
  clearAll(): void;
  setTimezone(tz: string): void;
  display(key: string, v: unknown): string;
  tzInfo(v: unknown): string;
  fieldWarning(f: Field): string;
  formFields(): Field[];
  setPageSize(n: number | string): void;
  goTo(n: number): void;
}
interface Chamada {
  method: string;
  path: string;
  body?: unknown;
  headers: Record<string, string>;
}

class FakeStorage {
  dados = new Map<string, string>();
  getItem(k: string): string | null {
    return this.dados.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.dados.set(k, String(v));
  }
  removeItem(k: string): void {
    this.dados.delete(k);
  }
}

const html = readFileSync(join(__dirname, 'public', 'index.html'), 'utf8');
const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].pop()![1];

const servico = () => ({
  findAll: jest.fn().mockResolvedValue([]),
  findMany: jest.fn().mockResolvedValue([]),
  create: jest.fn().mockResolvedValue({ apiKey: 'chave-crua' }),
  update: jest.fn().mockResolvedValue({}),
  softDelete: jest.fn().mockResolvedValue({}),
  remove: jest.fn().mockResolvedValue({}),
  revoke: jest.fn().mockResolvedValue(undefined),
  resend: jest.fn().mockResolvedValue(undefined),
  testEndpoint: jest.fn().mockResolvedValue({
    url: 'https://a.com',
    reachable: true,
    status: 200,
    elapsedMs: 1,
    error: null,
  }),
});

describe('Painel /ui — contrato com o backend', () => {
  let app: INestApplication;
  let baseUrl: string;
  let chamadas: Chamada[];
  let local: FakeStorage;
  let session: FakeStorage;
  const s = {
    ambientes: servico(),
    inboxes: servico(),
    apiKeys: servico(),
    flow: servico(),
    redir: servico(),
    dlq: servico(),
    erros: servico(),
  };

  function carregar(): { RESOURCES: Resource[]; painel: Painel } {
    const fetchEspiao = async (path: string, opts: RequestInit) => {
      chamadas.push({
        method: opts.method ?? 'GET',
        path,
        body:
          typeof opts.body === 'string'
            ? (JSON.parse(opts.body) as unknown)
            : undefined,
        headers: opts.headers as Record<string, string>,
      });
      return fetch(baseUrl + path, opts);
    };
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const { RESOURCES, app: criar } = new Function(
      'fetch',
      'localStorage',
      'sessionStorage',
      'document',
      'window',
      `${script}; return { RESOURCES, app };`,
    )(
      fetchEspiao,
      local,
      session,
      { getElementById: () => null, documentElement: { dataset: {} } },
      {},
    ) as { RESOURCES: Resource[]; app: () => Painel };
    const painel = criar();
    painel.ask = () => Promise.resolve(true);
    return { RESOURCES, painel };
  }

  async function abrir(recurso: string): Promise<Painel> {
    const { painel } = carregar();
    painel.creds = { admin: 'adm', apiKey: 'key' };
    await painel.select(recurso);
    expect(painel.message.text).toBe('');
    chamadas.length = 0;
    return painel;
  }

  const escrita = () =>
    chamadas
      .filter((c) => c.method !== 'GET')
      .map(({ method, path, body }) => ({ method, path, body }));

  beforeAll(async () => {
    const passa = { canActivate: () => true };
    const modulo = await Test.createTestingModule({
      controllers: [
        AmbienteController,
        InboxController,
        ApiKeysController,
        WppFlowCallbacksController,
        RedirecionamentosWebhooksController,
        DeadLetterController,
        MetaErrorLogsController,
      ],
      providers: [
        { provide: AmbienteService, useValue: s.ambientes },
        { provide: InboxService, useValue: s.inboxes },
        { provide: ApiKeysService, useValue: s.apiKeys },
        { provide: WppFlowCallbacksService, useValue: s.flow },
        { provide: RedirecionamentosWebhooksService, useValue: s.redir },
        { provide: DeadLetterService, useValue: s.dlq },
        { provide: MetaErrorLogsService, useValue: s.erros },
        { provide: ConfigService, useValue: {} },
      ],
    })
      .overrideGuard(AdminKeyGuard)
      .useValue(passa)
      .overrideGuard(ApiKeyGuard)
      .useValue(passa)
      .overrideGuard(AdminOrApiKeyGuard)
      .useValue(passa)
      .compile();
    app = modulo.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    // O fetch do Node mantém conexões keep-alive, que seguram o processo.
    (app.getHttpServer() as Server).closeAllConnections();
    await app.close();
  });

  beforeEach(() => {
    chamadas = [];
    local = new FakeStorage();
    session = new FakeStorage();
    // `restoreMocks` do jest zera as implementações entre testes.
    for (const duble of Object.values(s)) Object.assign(duble, servico());
  });

  describe('AC-1: criação', () => {
    it.each([
      [
        'ambientes',
        '/ambientes',
        { id: '7', nome: 'dev', url: 'https://a.com' },
        { id: 7, nome: 'dev', url: 'https://a.com' },
      ],
      [
        'inboxes',
        '/inboxes',
        { id_ambiente: '1', pid: '0012', nome: 'n', waba_id: '' },
        { id_ambiente: 1, pid: '0012', nome: 'n' },
      ],
      [
        'inboxes',
        '/inboxes',
        { id_ambiente: '1', pid: '12', nome: 'n', waba_id: '16131197' },
        { id_ambiente: 1, pid: '12', nome: 'n', waba_id: '16131197' },
      ],
      ['api-keys', '/api-keys', { name: 'x' }, { name: 'x' }],
      [
        'flow-callbacks',
        '/wpp-flow-callbacks',
        { url: 'https://a.com/f' },
        { url: 'https://a.com/f' },
      ],
      [
        'redirecionamentos',
        '/redirecionamentos-webhooks',
        { url: 'https://a.com/h', id_ambiente: '', data_expiracao: '' },
        { url: 'https://a.com/h' },
      ],
      [
        'redirecionamentos',
        '/redirecionamentos-webhooks',
        {
          url: 'https://a.com/h',
          id_ambiente: '2',
          data_expiracao: '2099-01-01T10:30',
        },
        {
          url: 'https://a.com/h',
          id_ambiente: 2,
          data_expiracao: new Date('2099-01-01T10:30').toISOString(),
        },
      ],
    ])('%s → POST %s', async (recurso, path, form, body) => {
      const painel = await abrir(recurso);
      painel.openCreate();
      painel.form = { ...form };
      await painel.submitForm();
      expect(painel.formError).toBe('');
      expect(escrita()).toEqual([{ method: 'POST', path, body }]);
    });

    it('só os campos obrigatórios do DTO são exigidos, e só na criação', async () => {
      const painel = await abrir('inboxes');
      const { RESOURCES } = carregar();
      const campos = RESOURCES.find((r) => r.name === 'inboxes')!.createFields!;
      const exigidos = () => campos.map((f) => painel.isRequired(f));
      painel.openCreate();
      expect(exigidos()).toEqual([true, true, true, false]);
      painel.openEdit({ id: 'u1' });
      expect(exigidos()).toEqual([false, false, false, false]);
    });

    it('api-keys → exibe a chave crua devolvida', async () => {
      const painel = await abrir('api-keys');
      painel.openCreate();
      painel.form = { name: 'x' };
      await painel.submitForm();
      expect(painel.createdSecret).toBe('chave-crua');
    });

    it('erro de validação do backend aparece no modal', async () => {
      const painel = await abrir('ambientes');
      painel.openCreate();
      painel.form = { id: '0', nome: 'x', url: 'https://a.com' };
      await painel.submitForm();
      expect(painel.formError).toContain('400');
      expect(s.ambientes.create).not.toHaveBeenCalled();
    });
  });

  describe('AC-2: edição', () => {
    it.each([
      [
        'ambientes',
        '/ambientes/7',
        { id: 7, nome: 'dev', url: 'https://a.com', del: false },
        { nome: 'novo' },
        { nome: 'novo', url: 'https://a.com' },
      ],
      [
        'inboxes',
        '/inboxes/u1',
        { id: 'u1', id_ambiente: 1, pid: 'p', nome: 'n', waba_id: '99' },
        { waba_id: '' },
        { nome: 'n', id_ambiente: 1, waba_id: null },
      ],
      [
        'inboxes',
        '/inboxes/u1',
        { id: 'u1', id_ambiente: 1, pid: 'p', nome: 'n', waba_id: '99' },
        { nome: '', id_ambiente: '3' },
        { id_ambiente: 3, waba_id: '99' },
      ],
      [
        'flow-callbacks',
        '/wpp-flow-callbacks/u2',
        { uid: 'u2', url: 'https://a.com/f' },
        { url: 'https://b.com/f' },
        { url: 'https://b.com/f' },
      ],
      [
        'redirecionamentos',
        '/redirecionamentos-webhooks/u3',
        {
          uid: 'u3',
          url: 'https://a.com/h',
          id_ambiente: null,
          data_expiracao: null,
        },
        {},
        { url: 'https://a.com/h', id_ambiente: null, data_expiracao: null },
      ],
    ])('%s → PATCH %s', async (recurso, path, row, mudanca, body) => {
      const painel = await abrir(recurso);
      painel.openEdit(row);
      Object.assign(painel.form, mudanca);
      await painel.submitForm();
      expect(painel.formError).toBe('');
      expect(escrita()).toEqual([{ method: 'PATCH', path, body }]);
    });
  });

  it('AC-3: data_expiracao intocada volta idêntica; alterada usa o fuso local', async () => {
    const iso = '2099-01-01T12:34:56.789Z';
    const row = {
      uid: 'u3',
      url: 'https://a.com/h',
      id_ambiente: 1,
      data_expiracao: iso,
    };
    const painel = await abrir('redirecionamentos');
    painel.openEdit(row);
    const exibido = String(painel.form.data_expiracao);
    expect(new Date(exibido).getTime()).toBe(
      new Date('2099-01-01T12:34:00.000Z').getTime(),
    );
    await painel.submitForm();
    painel.openEdit(row);
    painel.form.data_expiracao = '2099-02-02T08:00';
    await painel.submitForm();
    expect(escrita().map((c) => (c.body as Row).data_expiracao)).toEqual([
      iso,
      new Date('2099-02-02T08:00').toISOString(),
    ]);
  });

  describe('AC-11: limpar campos do redirecionamento', () => {
    const row = {
      uid: 'u3',
      url: 'https://a.com/h',
      id_ambiente: 1,
      data_expiracao: '2099-01-01T12:34:56.789Z',
    };
    const limpar = async (resposta: boolean) => {
      const painel = await abrir('redirecionamentos');
      const ask = jest.fn().mockResolvedValue(resposta);
      painel.ask = ask;
      painel.openEdit(row);
      const avisos = () =>
        painel.formFields().map((f) => painel.fieldWarning(f) !== '');
      expect(avisos()).toEqual([false, false, false]);
      Object.assign(painel.form, { id_ambiente: '', data_expiracao: '' });
      expect(avisos()).toEqual([false, true, true]);
      await painel.submitForm();
      expect(painel.formError).toBe('');
      return ask;
    };

    it('avisa a consequência e, confirmado, envia null', async () => {
      const ask = await limpar(true);
      const texto = (ask.mock.calls as string[][])[0][1];
      expect(texto).toContain('todos os ambientes');
      expect(texto).toContain('nunca expira');
      expect(escrita()).toEqual([
        {
          method: 'PATCH',
          path: '/redirecionamentos-webhooks/u3',
          body: { url: row.url, id_ambiente: null, data_expiracao: null },
        },
      ]);
    });

    it('recusado, não envia nada', async () => {
      await limpar(false);
      expect(escrita()).toEqual([]);
    });
  });

  describe('AC-12: fuso horário', () => {
    const iso = '2026-07-01T02:30:00.000Z';

    it('exibe no fuso escolhido e informa o original', async () => {
      const p = await abrir('inboxes');
      expect(p.tzInfo(iso)).toContain('Nenhum fuso escolhido');
      p.setTimezone('Asia/Kolkata');
      expect(p.display('data', iso)).toBe('01/07/2026, 08:00:00');
      expect(p.tzInfo(iso)).toContain('Asia/Kolkata (UTC+5:30)');
      expect(p.tzInfo(iso)).toContain(iso);
      // O deslocamento é o da data exibida, não o de hoje (horário de verão).
      p.setTimezone('Europe/Lisbon');
      expect(p.tzInfo(iso)).toContain('UTC+1)');
      expect(p.tzInfo('2026-01-01T00:00:00.000Z')).toContain('UTC+0)');
      p.clearAll();
      expect(p.timezone).toBe('');
    });

    it('filtro e busca usam o fuso escolhido', async () => {
      s.inboxes.findAll.mockResolvedValue([
        { id: 'a', data: iso },
        { id: 'b', data: '2026-07-01T12:00:00.000Z' },
      ]);
      const p = await abrir('inboxes');
      const ids = () => p.rows.map((r) => r.id);
      p.setTimezone('America/Manaus'); // 'a' ainda é 30/06 às 22:30
      p.filters['data:ate'] = '2026-06-30T22:30';
      p.refresh(true);
      expect(ids()).toEqual(['a']);
      p.setTimezone('UTC');
      expect(ids()).toEqual([]);
      p.clearAll();
      p.setTimezone('America/Manaus');
      p.search = '30/06/2026';
      p.refresh(true);
      expect(ids()).toEqual(['a']);
    });

    it('o formulário lê e grava no fuso escolhido', async () => {
      const p = await abrir('redirecionamentos');
      p.setTimezone('America/New_York');
      const row = { uid: 'u3', url: 'https://a.com/h', data_expiracao: iso };
      p.openEdit(row);
      expect(p.form.data_expiracao).toBe('2026-06-30T22:30');
      await p.submitForm();
      for (const v of ['2026-01-15T10:00', '2026-07-15T10:00']) {
        p.openEdit(row);
        p.form.data_expiracao = v;
        await p.submitForm();
      }
      expect(escrita().map((c) => (c.body as Row).data_expiracao)).toEqual([
        iso,
        '2026-01-15T15:00:00.000Z',
        '2026-07-15T14:00:00.000Z',
      ]);
    });
  });

  it('AC-4: excluir, reenviar e testar usam as mesmas rotas', async () => {
    const casos: [string, Row, string][] = [
      ['ambientes', { id: 7 }, '/ambientes/7'],
      ['inboxes', { id: 'u1' }, '/inboxes/u1'],
      ['api-keys', { uid: 'u2' }, '/api-keys/u2'],
      ['flow-callbacks', { uid: 'u3' }, '/wpp-flow-callbacks/u3'],
      ['redirecionamentos', { uid: 'u4' }, '/redirecionamentos-webhooks/u4'],
      ['dead-letter', { id: 'u5' }, '/dead-letter/u5'],
    ];
    for (const [recurso, row, path] of casos) {
      const painel = await abrir(recurso);
      await painel.remove(row);
      expect(painel.message.text).toBe('');
      expect(escrita()).toEqual([{ method: 'DELETE', path, body: undefined }]);
    }
    const dlq = await abrir('dead-letter');
    await dlq.resend({ id: 'u5' });
    expect(escrita()).toEqual([
      { method: 'POST', path: '/dead-letter/u5/resend', body: undefined },
    ]);
    const amb = await abrir('ambientes');
    await amb.testEndpoint({ id: 7 });
    expect(chamadas[0]).toMatchObject({
      method: 'GET',
      path: '/ambientes/7/test',
    });
  });

  it('AC-13: redirecionamento expirado segue a regra do backend', async () => {
    const p = await abrir('redirecionamentos');
    p.now = new Date('2026-12-17T12:00:00.000Z').getTime();
    const expirou = (v: unknown) => p.isExpired('data_expiracao', v);
    expect(expirou('2026-12-17T11:59:59.999Z')).toBe(true);
    expect(expirou('2026-12-17T12:00:00.000Z')).toBe(true);
    expect(expirou('2026-12-17T12:00:00.001Z')).toBe(false);
    expect(expirou(null)).toBe(false);
    expect(p.isExpired('data', '2020-01-01T00:00:00.000Z')).toBe(false);
  });

  it('AC-14: ação em andamento é sinalizada e não repete', async () => {
    const row = { id: 'u5' };
    const p = await abrir('dead-letter');
    const primeira = p.remove(row);
    const segunda = p.remove(row);
    await new Promise((r) => setImmediate(r));
    expect(p.isBusy('delete', row)).toBe(true);
    expect(p.isBusy('delete', { id: 'outra' })).toBe(false);
    await Promise.all([primeira, segunda]);
    expect(escrita()).toHaveLength(1);
    expect(p.isBusy('delete', row)).toBe(false);

    s.dlq.softDelete.mockRejectedValue(new Error('x'));
    await p.remove(row);
    expect(p.message.text).toContain('500');
    expect(p.isBusy('delete', row)).toBe(false);

    const form = await abrir('api-keys');
    form.openCreate();
    form.form = { name: 'x' };
    const salvando = Promise.all([form.submitForm(), form.submitForm()]);
    expect(form.saving).toBe(true);
    await salvando;
    expect(form.saving).toBe(false);
    expect(escrita()).toHaveLength(1);
  });

  it('AC-5: envia os dois headers de credencial', async () => {
    const { painel } = carregar();
    painel.creds = { admin: 'adm', apiKey: 'key' };
    await painel.select('inboxes');
    expect(chamadas[0].headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer adm',
      'x-api-key': 'key',
    });
  });

  it.each([
    ['dead-letter', 'dlq', 'id'],
    ['meta-error-logs', 'erros', 'chave'],
  ] as const)(
    'AC-6: %s carrega em lotes e avisa quando é parcial',
    async (recurso, chave, id) => {
      const usar = (n: number) => {
        const banco = Array.from({ length: n }, (_, i) => ({ [id]: `r${i}` }));
        s[chave].findMany.mockImplementation(
          (q: { limit: number; offset: number }) =>
            Promise.resolve(banco.slice(q.offset, q.offset + q.limit)),
        );
      };
      usar(450);
      const { painel } = carregar();
      await painel.select(recurso);
      expect(painel.message.text).toBe('');
      expect(painel.total).toBe(450);
      expect(painel.truncated).toBe(false);
      expect(chamadas.map((c) => c.path)).toEqual([
        `/${recurso}?limit=200&offset=0`,
        `/${recurso}?limit=200&offset=200`,
        `/${recurso}?limit=200&offset=400`,
      ]);

      usar(1300);
      await painel.select(recurso);
      expect(painel.total).toBe(1000);
      expect(painel.truncated).toBe(true);
      expect(painel.rangeText).toContain('1000+');
      await painel.loadMore();
      expect(painel.total).toBe(1300);
      expect(painel.truncated).toBe(false);
    },
  );

  describe('lista no navegador', () => {
    const base = Array.from({ length: 23 }, (_, i) => ({
      id: `i${i}`,
      id_ambiente: (i % 2) + 1,
      pid: String(100 + i),
      nome: i === 5 ? 'São Paulo' : `nome ${i}`,
      waba_id: i % 3 ? null : 'w',
      del: false,
      data: new Date(Date.UTC(2026, 0, i + 1, 15)).toISOString(),
    }));

    const comDados = async () => {
      s.inboxes.findAll.mockResolvedValue(base);
      return abrir('inboxes');
    };

    it('AC-7: busca (sem acento), filtra, ordena e limpa', async () => {
      const p = await comDados();
      const original = p.rows.map((r) => r.id);

      p.search = 'sao paulo';
      p.refresh(true);
      expect(p.rows.map((r) => r.id)).toEqual(['i5']);
      p.clearAll();

      p.filters.id_ambiente = '2';
      p.refresh(true);
      expect(p.filteredTotal).toBe(11);
      p.clearAll();

      p.filters['data:de'] = '2026-01-03T00:00';
      p.filters['data:ate'] = '2026-01-04T23:59';
      p.refresh(true);
      expect(p.filteredTotal).toBe(2);
      p.clearAll();

      p.toggleSort('pid');
      p.toggleSort('pid');
      expect(p.rows[0].id).toBe('i22');
      p.toggleSort('pid');
      expect(p.sort.key).toBe('');
      expect(p.rows.map((r) => r.id)).toEqual(original);
    });

    it('AC-8: itens por página e indicador', async () => {
      const p = await comDados();
      p.setPageSize(7);
      expect(p.rows).toHaveLength(7);
      expect(p.pageCount).toBe(4);
      expect(p.rangeText).toBe('Mostrando 1–7 de 23');
      p.goTo(99);
      expect(p.page).toBe(4);
      expect(p.rangeText).toBe('Mostrando 22–23 de 23');
      p.filters.id_ambiente = '2';
      p.refresh(true);
      expect(p.rangeText).toBe('Mostrando 1–7 de 11 (filtrado de 23)');
      p.setPageSize('abc');
      expect(p.rows).toHaveLength(7);
    });
  });

  it('AC-9: lembrar → localStorage; não lembrar → só sessionStorage', async () => {
    const K = 'whizGwCreds';
    const salvo = JSON.stringify({ admin: 'a', apiKey: 'k' });
    const { painel } = carregar();
    painel.credsForm = { admin: 'a', apiKey: 'k', remember: true };
    await painel.submitCreds();
    expect([local.getItem(K), session.getItem(K)]).toEqual([salvo, null]);

    const outro = carregar().painel;
    await outro.init();
    expect(outro.creds).toEqual({ admin: 'a', apiKey: 'k' });
    expect(outro.credsForm.remember).toBe(true);

    outro.credsForm.remember = false;
    await outro.submitCreds();
    expect([local.getItem(K), session.getItem(K)]).toEqual([null, salvo]);
  });

  it('AC-10: campos do painel são exatamente os dos DTOs', () => {
    const campos = (dto: { prototype: object }): string[] =>
      (
        Reflect.getMetadata(
          'swagger/apiModelPropertiesArray',
          dto.prototype,
        ) as string[]
      )
        .map((k) => k.slice(1))
        .sort();
    const { RESOURCES } = carregar();
    const doPainel = (f: Field[] | null) => f && f.map((x) => x.key).sort();
    const mapa = Object.fromEntries(
      RESOURCES.map((r) => [
        r.name,
        [doPainel(r.createFields), doPainel(r.updateFields)],
      ]),
    );
    expect(mapa).toEqual({
      ambientes: [campos(CreateAmbienteDto), campos(UpdateAmbienteDto)],
      inboxes: [campos(CreateInboxDto), campos(UpdateInboxDto)],
      'api-keys': [campos(CreateApiKeyDto), null],
      'flow-callbacks': [
        campos(CreateFlowCallbackDto),
        campos(UpdateFlowCallbackDto),
      ],
      redirecionamentos: [
        campos(CreateRedirecionamentoWebhookDto),
        campos(UpdateRedirecionamentoWebhookDto),
      ],
      'dead-letter': [null, null],
      'meta-error-logs': [null, null],
    });
  });
});
