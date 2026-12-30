import { describe, expect, it, vi } from 'vitest';
import { createDesktopApi, draftToMcpConfig } from './desktopApi';
import type { CompanyProfile, ProviderConfig } from '@opc/shared/domain';
import { decodeDesktopValue, encodeDesktopValue, DESKTOP_BUSINESS_CHANNELS } from '../../../packages/shared/src/desktopTransport';
import { isMethodAllowedForTier, normalizeCapabilityTier, REMOTE_STANDARD_METHODS } from '../../../packages/remote-protocol/src/capabilities';
const profile = (name: string): CompanyProfile => ({id:'company',name,domain:'',goal:'',colorId:'ocean',userName:'User',assistantName:'Buddy',replyTone:'balanced',replyDetail:'balanced',replyInstructions:''});
const provider: ProviderConfig = {id:'provider',name:'Provider',baseUrl:'https://example.com',api:'openai-completions',isCustom:true,hasKey:true,models:[],updatedAt:0};
describe('desktop business authorization', () => {
  it('任务桌面预览经过服务端，安装和本机权限不暴露给服务器', async () => {
    const show = vi.fn();
    const capturePreview = vi.fn(() => ({ ok: true, taskId: 't1', relPath: 'desktop-shots/a.png' }));
    const api = createDesktopApi({ desktop: { show, capturePreview } });
    await api.invoke({ channel: 'desktop:show', args: ['t1'] }, 'desktop');
    expect(show).toHaveBeenCalledWith('t1');
    await api.invoke({ channel: 'desktop:capturePreview', args: [{ taskId: 't1' }] }, 'desktop');
    expect(capturePreview).toHaveBeenCalledWith({ taskId: 't1' });
    await expect(api.invoke({ channel: 'desktop:install', args: [] }, 'desktop')).rejects.toMatchObject({ code: 'NOT_SUPPORTED' });
    await expect(api.invoke({ channel: 'desktop:show', args: ['t1'] }, 'standard')).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('keeps every standard method but never grants server.invoke to a phone by default', () => {
    for (const method of REMOTE_STANDARD_METHODS) expect(isMethodAllowedForTier(method, 'standard')).toBe(true);
    expect(isMethodAllowedForTier('server.invoke')).toBe(false);
    expect(isMethodAllowedForTier('server.invoke', 'standard')).toBe(false);
    expect(isMethodAllowedForTier('server.invoke', 'desktop')).toBe(true);
    expect(normalizeCapabilityTier('browser_takeover')).toBe('standard');
    expect(normalizeCapabilityTier('desktop')).toBe('desktop');
  });
  it('checks trust before invoking or parsing configuration', async () => {
    const get = vi.fn(); const api = createDesktopApi({ company: { get } });
    await expect(api.invoke({ channel: 'company:get', args: [] }, 'standard')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(api.invoke(null)).rejects.toMatchObject({ code: 'FORBIDDEN' }); expect(get).not.toHaveBeenCalled();
  });
  it('rejects raw keys, native operations, prototype methods and unknown channels', async () => {
    const api = createDesktopApi({});
    for (const channel of ['models:getKey', 'app:openLocalPath', 'window:close', 'chat:constructor', '__proto__']) await expect(api.invoke({ channel, args: [] }, 'desktop')).rejects.toMatchObject({ code: 'NOT_SUPPORTED' });
    expect(new Set(DESKTOP_BUSINESS_CHANNELS).size).toBe(DESKTOP_BUSINESS_CHANNELS.length);
  });
  it('never fabricates snapshots for absent services', async () => {
    const api = createDesktopApi({});
    for (const channel of ['chat:getSnapshot', 'chat:getContextStats', 'router:listRealtimeFlows', 'models:list', 'mcp:list']) await expect(api.invoke({ channel, args: [] }, 'desktop')).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
  it('validates envelope and argument shapes before mutation', async () => {
    const update = vi.fn(); const api = createDesktopApi({ company: { update } });
    for (const request of [null, {channel:'company:update', args:{}}, {channel:'company:update', args:[null]}, {channel:'company:update', args:[{}, 'extra']}]) await expect(api.invoke(request, 'desktop')).rejects.toMatchObject({code:'INVALID_PARAMS'});
    expect(update).not.toHaveBeenCalled();
  });
});
describe('desktop service forwarding', () => {
  it('uses real service return and preserves receiver', async () => {
    const service = { get() { expect(this).toBe(service); return profile('Server'); } };
    const api = createDesktopApi({company:service}); expect(await api.invoke({channel:'company:get',args:[]},'desktop')).toEqual(profile('Server'));
  });
  it('propagates real service failures', async () => {
    const api = createDesktopApi({company:{get(){throw new Error('database unavailable');}}});
    await expect(api.invoke({channel:'company:get',args:[]},'desktop')).rejects.toThrow('database unavailable');
  });
  it('publishes configuration changes as server:event', async () => {
    const publish = vi.fn(); const update = vi.fn(() => profile('New')); const api = createDesktopApi({company:{update},publish});
    await api.invoke({channel:'company:update',args:[{name:'New'}]},'desktop');
    expect(publish).toHaveBeenCalledWith('server:event',{channel:'company:changed',payload:profile('New')});
  });
  it('adapts repository and memory arguments without fake data', async () => {
    const listThreads = vi.fn(() => []); const search = vi.fn(() => []); const api = createDesktopApi({threads:{listThreads},memoryIndex:{search}});
    await api.invoke({channel:'threads:list',args:[10]},'desktop'); expect(listThreads).toHaveBeenCalledWith({limit:10});
    await api.invoke({channel:'memory:search',args:['query',3,true]},'desktop'); expect(search).toHaveBeenCalledWith('query',{limit:3,minScore:0.1,includeArchive:true});
  });
  it('writes model keys, returns status only and invalidates live harnesses', async () => {
    const setKey = vi.fn(() => [provider]); const invalidateAllHarnesses = vi.fn(); const onModelsChanged = vi.fn();
    const api = createDesktopApi({models:{setKey},work:{invalidateAllHarnesses},onModelsChanged});
    expect(await api.invoke({channel:'models:setKey',args:['provider','secret','voice']},'desktop')).toEqual([provider]);
    expect(setKey).toHaveBeenCalledWith('provider','secret','voice'); expect(invalidateAllHarnesses).toHaveBeenCalledOnce(); expect(onModelsChanged).toHaveBeenCalledOnce();
    await expect(api.invoke({channel:'models:setKey',args:['provider','secret','bad']},'desktop')).rejects.toMatchObject({code:'INVALID_PARAMS'});
  });
  it('forwards model API overrides and refreshes live harnesses', async () => {
    const setModelApi = vi.fn(() => [provider]); const invalidateAllHarnesses = vi.fn(); const onModelsChanged = vi.fn();
    const api = createDesktopApi({models:{setModelApi},work:{invalidateAllHarnesses},onModelsChanged});
    expect(await api.invoke({channel:'models:setModelApi',args:['provider','model','google-interactions']},'desktop')).toEqual([provider]);
    expect(setModelApi).toHaveBeenCalledWith('provider','model','google-interactions');
    expect(invalidateAllHarnesses).toHaveBeenCalledOnce(); expect(onModelsChanged).toHaveBeenCalledOnce();
    await expect(api.invoke({channel:'models:setModelApi',args:['provider','model',42]},'desktop')).rejects.toMatchObject({code:'INVALID_PARAMS'});
  });
  it('registers a route for every whitelisted channel', async () => {
    const api = createDesktopApi({});
    for (const channel of DESKTOP_BUSINESS_CHANNELS) {
      const outcome = await api.invoke({ channel, args: [] }, 'desktop').then(() => 'ok', (error: unknown) => (error as { code?: string }).code);
      expect(['INVALID_PARAMS', 'SERVICE_UNAVAILABLE'], channel).toContain(outcome);
    }
  });
  it('forwards decision classification for trusted desktop devices only', async () => {
    const classify = vi.fn(async (input: unknown) => ({ ok: true, model: 'jev-1.14', answers: {}, echo: input }));
    const api = createDesktopApi({ decisions: { classify } });
    const input = { state: '今天下雨', questions: { rain: { type: 'bool', instructions: '是否下雨' } } };
    expect(await api.invoke({ channel: 'decisions:classify', args: [input] }, 'desktop')).toEqual({ ok: true, model: 'jev-1.14', answers: {}, echo: input });
    expect(classify).toHaveBeenCalledWith(input);
    await expect(api.invoke({ channel: 'decisions:classify', args: [input] }, 'standard')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(api.invoke({ channel: 'decisions:classify', args: ['text'] }, 'desktop')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(createDesktopApi({}).invoke({ channel: 'decisions:classify', args: [input] }, 'desktop')).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
  it('blocks filesystem attachment bypass', async () => {
    const sendMessage = vi.fn(); const api = createDesktopApi({chat:{sendMessage}});
    await expect(api.invoke({channel:'chat:sendMessage',args:[{conversationId:'c',text:'t',attachments:[{path:'/etc/passwd'}]}]},'desktop')).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE'}); expect(sendMessage).not.toHaveBeenCalled();
  });
  it('requires authenticated standard-RPC chat callback and forwards device context', async () => {
    const sendMessage = vi.fn(() => undefined); const api = createDesktopApi({chatActions:{sendMessage}});
    const input = {conversationId:'c',text:'hello'}; const ctx={deviceId:'trusted',deviceName:'PC',tier:'desktop' as const};
    await expect(api.invoke({channel:'chat:sendMessage',args:[input]},'desktop')).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE'});
    await api.invoke({channel:'chat:sendMessage',args:[input]},'desktop',ctx); expect(sendMessage).toHaveBeenCalledWith(input,ctx);
  });
  it('unsubscribes once and blocks invocations/events after dispose', async () => {
    const cleanup = vi.fn(); const publish = vi.fn(); let emit: (channel:'usage:changed',payload:unknown)=>void = () => {};
    const api = createDesktopApi({publish,subscribeEvents(fn){emit=fn;return cleanup;}}); emit('usage:changed',undefined); expect(publish).toHaveBeenCalledOnce();
    api.dispose(); api.dispose(); emit('usage:changed',undefined); expect(cleanup).toHaveBeenCalledOnce(); expect(publish).toHaveBeenCalledOnce();
    await expect(api.invoke({channel:'company:get',args:[]},'desktop')).rejects.toMatchObject({code:'SERVICE_UNAVAILABLE'});
  });
});
describe('desktop JSON value codec', () => {
  it('never exposes assistant search plaintext keys in reads or writes', async () => {
    const settings={timezone:null,weatherCity:'',defaultSearch:'exa' as const,enabled:{exa:true,tavily:false,firecrawl:false},configured:{exa:true,tavily:false,firecrawl:false},keys:{exa:'secret'}};
    const api=createDesktopApi({assistantTools:{getSettings:()=>settings,updateSettings:()=>settings}});
    for (const [channel,args] of [['assistantTools:getSettings',[]],['assistantTools:updateSettings',[{keys:{exa:'new-secret'}}]]] as const) {
      const result=await api.invoke({channel,args},'desktop'); expect(result).not.toHaveProperty('keys'); expect(result).toHaveProperty('configured.exa',true); expect(JSON.stringify(result)).not.toContain('secret');
    }
  });
  it('validates MCP drafts and extracts OAuth client secrets before persistence', () => {
    expect(()=>draftToMcpConfig({name:'bad name',target:'npx'})).toThrow();
    const result=draftToMcpConfig({name:'secure',transport:'http',target:'https://example.com/mcp',oauth:{clientId:'client',clientSecret:'top-secret'}});
    expect(result.secrets).toEqual({OAUTH_CLIENT_SECRET:'top-secret'}); expect(JSON.stringify(result.config)).not.toContain('top-secret');
    expect(draftToMcpConfig({name:'stdio',target:'npx -y test',env:{TOKEN:' ${TOKEN} '}}).config).toMatchObject({command:'npx',args:['-y','test'],env:{TOKEN:'${TOKEN}'}});
  });
  it('round trips nested binary views with their exact offsets and undefined', () => {
    const source = new Uint8Array([0,1,2,255]); const input={buffer:source.buffer,view:source.subarray(1,3),missing:undefined};
    const result=decodeDesktopValue(JSON.parse(JSON.stringify(encodeDesktopValue(input)))) as typeof input;
    expect(result.buffer).toBeInstanceOf(ArrayBuffer); expect([...new Uint8Array(result.buffer)]).toEqual([0,1,2,255]); expect([...result.view]).toEqual([1,2]); expect(Object.hasOwn(result,'missing')).toBe(true); expect(result.missing).toBeUndefined();
  });
  it('rejects malformed tags, non-finite numbers, cycles and non-plain objects', () => {
    expect(()=>decodeDesktopValue({$opcDesktopValue:'Uint8Array',base64:'!'})).toThrow(); expect(()=>encodeDesktopValue(Infinity)).toThrow(); expect(()=>encodeDesktopValue(new Date())).toThrow();
    const cyclic: {self?:unknown}={};cyclic.self=cyclic;expect(()=>encodeDesktopValue(cyclic)).toThrow();
  });
  it('does not mutate prototypes while decoding arbitrary keys', () => {
    const input=JSON.parse('{"__proto__":{"polluted":true}}'); const decoded=decodeDesktopValue(input); expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype); expect(({} as {polluted?:boolean}).polluted).toBeUndefined();
  });
});

describe('device authorization channels', () => {
  const view = { devices: [], pendingRequests: [] };
  it('forwards device management and pairing actions for trusted desktop devices only', async () => {
    const status = vi.fn(() => view);
    const createPairingSession = vi.fn(() => ({ manualCode: '123456', expiresAt: 1000 }));
    const approvePairing = vi.fn(() => true);
    const rejectPairing = vi.fn(() => true);
    const revoke = vi.fn(() => true);
    const setTier = vi.fn(() => true);
    const api = createDesktopApi({ devices: { status, createPairingSession, approvePairing, rejectPairing, revoke, setTier } });

    expect(await api.invoke({ channel: 'devices:status', args: [] }, 'desktop')).toEqual(view);
    expect(await api.invoke({ channel: 'devices:createPairingSession', args: [] }, 'desktop')).toEqual({ manualCode: '123456', expiresAt: 1000 });
    expect(await api.invoke({ channel: 'devices:approvePairing', args: ['req-1', 'desktop'] }, 'desktop')).toBe(true);
    expect(approvePairing).toHaveBeenCalledWith('req-1', 'desktop');
    expect(await api.invoke({ channel: 'devices:rejectPairing', args: ['req-1'] }, 'desktop')).toBe(true);
    expect(await api.invoke({ channel: 'devices:revoke', args: ['dev-1'] }, 'desktop')).toBe(true);
    expect(await api.invoke({ channel: 'devices:setTier', args: ['dev-1', 'standard'] }, 'desktop')).toBe(true);

    const standardArgs: Record<string, unknown[]> = {
      'devices:status': [],
      'devices:createPairingSession': [],
      'devices:approvePairing': ['id', 'desktop'],
      'devices:rejectPairing': ['id'],
      'devices:revoke': ['id'],
      'devices:setTier': ['id', 'desktop'],
    };
    for (const [channel, args] of Object.entries(standardArgs)) {
      await expect(api.invoke({ channel, args }, 'standard')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });
  it('rejects unknown tiers and missing adapters before calling the gateway', async () => {
    const approvePairing = vi.fn(() => true);
    const setTier = vi.fn(() => true);
    const api = createDesktopApi({ devices: { approvePairing, setTier } });
    await expect(api.invoke({ channel: 'devices:approvePairing', args: ['req', 'root'] }, 'desktop')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(api.invoke({ channel: 'devices:setTier', args: ['dev', 'admin'] }, 'desktop')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(approvePairing).not.toHaveBeenCalled();
    expect(setTier).not.toHaveBeenCalled();
    await expect(api.invoke({ channel: 'devices:status', args: [] }, 'desktop')).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
});

describe('watchdog and OCR desktop channels', () => {
  it('routes watchdog read/rules/model operations only for desktop tier', async () => {
    const incidents = vi.fn(() => []); const actions = vi.fn(() => []); const ask = vi.fn((q: unknown) => ({ ok: true, answer: String(q) }));
    const getPolicy = vi.fn(() => ({ enabled: true })); const savePolicy = vi.fn((patch: unknown) => patch);
    const getModel = vi.fn(() => null); const setModel = vi.fn((ref: unknown) => ref);
    const api = createDesktopApi({ watchdog: { incidents, actions, ask, getPolicy, savePolicy, getModel, setModel } });
    expect(await api.invoke({ channel: 'watchdog:incidents', args: [] }, 'desktop')).toEqual([]);
    expect(await api.invoke({ channel: 'watchdog:actions', args: [] }, 'desktop')).toEqual([]);
    expect(await api.invoke({ channel: 'watchdog:ask', args: ['为什么'] }, 'desktop')).toEqual({ ok: true, answer: '为什么' });
    expect(await api.invoke({ channel: 'watchdog:getPolicy', args: [] }, 'desktop')).toEqual({ enabled: true });
    expect(await api.invoke({ channel: 'watchdog:savePolicy', args: [{ enabled: false }] }, 'desktop')).toEqual({ enabled: false });
    expect(await api.invoke({ channel: 'watchdog:getModel', args: [] }, 'desktop')).toBeNull();
    expect(await api.invoke({ channel: 'watchdog:setModel', args: [{ providerId: 'p', modelId: 'm' }] }, 'desktop')).toEqual({ providerId: 'p', modelId: 'm' });
    expect(await api.invoke({ channel: 'watchdog:setModel', args: [null] }, 'desktop')).toBeNull();
    await expect(api.invoke({ channel: 'watchdog:incidents', args: [] }, 'standard')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(api.invoke({ channel: 'watchdog:setModel', args: [42] }, 'desktop')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  it('exposes bundled OCR status and settings persistence through runtime channels', async () => {
    const bundled = vi.fn(async () => [{ id: 'ppocrv5', name: 'PP-OCRv5', engine: 'onnxruntime-node · CPU', version: 'ppocrv5-mobile', state: 'ok', broken: 0 }]);
    const ocr = vi.fn(() => ({ enabled: true, detail: 'text' }));
    const setOcr = vi.fn((next: unknown) => { const raw = next as { enabled?: boolean; detail?: string }; return { enabled: raw.enabled !== false, detail: raw.detail === 'lines' ? 'lines' : 'text' }; });
    const api = createDesktopApi({ runtimePreferences: { bundled, ocr, setOcr } });
    expect(await api.invoke({ channel: 'runtime:bundled', args: [] }, 'desktop')).toEqual(await bundled());
    expect(await api.invoke({ channel: 'runtime:ocr', args: [] }, 'desktop')).toEqual({ enabled: true, detail: 'text' });
    expect(await api.invoke({ channel: 'runtime:setOcr', args: [{ enabled: false, detail: 'lines' }] }, 'desktop')).toEqual({ enabled: false, detail: 'lines' });
    expect(setOcr).toHaveBeenCalledOnce();
    await expect(api.invoke({ channel: 'runtime:setOcr', args: [[1]] }, 'desktop')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });
});

describe('local file save channels', () => {
  it('routes artifact, doc preview and usage export payloads for desktop tier only', async () => {
    const artifactSave = vi.fn((_taskId: unknown, _relPath: unknown) => ({ ok: true, fileName: 'report.pdf', dataBase64: 'aGVsbG8=' }));
    const docPreviewSave = vi.fn((_source: unknown) => ({ ok: true, fileName: 'sheet.xlsx', dataBase64: 'aGVsbG8=' }));
    const usageExport = vi.fn((_filter: unknown) => ({ ok: true, fileName: 'buddy-usage.csv', mimeType: 'text/csv', text: '"a","b"\r\n"1","2"' }));
    const api = createDesktopApi({ artifactSave: { saveAs: artifactSave }, docPreviewSave: { saveAs: docPreviewSave }, usageExport: { exportCsv: usageExport } });
    expect(await api.invoke({ channel: 'artifacts:saveAs', args: ['task-1', 'report.pdf'] }, 'desktop')).toEqual({ ok: true, fileName: 'report.pdf', dataBase64: 'aGVsbG8=' });
    expect(artifactSave).toHaveBeenCalledWith('task-1', 'report.pdf');
    expect(await api.invoke({ channel: 'docPreview:saveAs', args: [{ kind: 'artifact', taskId: 'task-1', relPath: 'sheet.xlsx' }] }, 'desktop')).toEqual({ ok: true, fileName: 'sheet.xlsx', dataBase64: 'aGVsbG8=' });
    expect(docPreviewSave).toHaveBeenCalledWith({ kind: 'artifact', taskId: 'task-1', relPath: 'sheet.xlsx' });
    expect(await api.invoke({ channel: 'usage:exportCsv', args: [{ startAt: 0, endAt: 1 }] }, 'desktop')).toEqual({ ok: true, fileName: 'buddy-usage.csv', mimeType: 'text/csv', text: '"a","b"\r\n"1","2"' });
    expect(usageExport).toHaveBeenCalledWith({ startAt: 0, endAt: 1 });
    await expect(api.invoke({ channel: 'artifacts:saveAs', args: ['task-1', 'report.pdf'] }, 'standard')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(api.invoke({ channel: 'usage:exportCsv', args: [[]] }, 'desktop')).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });
});
