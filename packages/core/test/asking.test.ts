import { afterEach, describe, expect, it } from 'vitest';
import { appTools, weighty } from '../src/freefall.js';
import { careScopes } from '../src/freefall.js';
import { lasting, PermissionBroker, wordsMayAnswer, yesOrNo } from '../src/permissions.js';
import { Store } from '../src/store.js';

const ctx = { signal: new AbortController().signal, actor: 'jini', origin: 'user' as const };
const stores: Store[] = [];
afterEach(() => stores.splice(0).forEach((s) => s.close()));
const store = () => (stores.push(new Store(':memory:')), stores.at(-1)!);
const step = (p: Partial<Parameters<typeof weighty>[0]>) => ({ do: 'click', name: '', role: 'button', text: '', keys: '', ...p });

describe('when Jini asks', () => {
  it('ordinary steps in an app just happen, the serious ones ask every time', async () => {
    const asked: string[] = [];
    const broker = new PermissionBroker(store(), async (r) => (asked.push(r.action.type), true));
    let at = { app: 'Notepad', exe: 'notepad', pid: 1, title: 'Notes', steps: [step({ name: 'Bold' })] };
    const ff = { call: (async (op: string) => (op === 'check' ? at : { done: ['clicked'], problem: '', changed: true, text: '' })) as never };
    let more = false;
    const use = appTools(ff, broker, () => 'drive', undefined, { more: () => more, personal: () => false })[1]!;
    const go = () => use.run({ app: 'x', steps: [{ do: 'click', on: 1 }] }, ctx);
    await go();
    expect(asked).toEqual([]);
    at = { ...at, steps: [step({ name: 'Delete note' })] };
    await go();
    await go();
    expect(asked).toEqual(['app.careful', 'app.careful']);
    more = true;
    at = { ...at, pid: 2, steps: [step({ name: 'Bold' })] };
    await go();
    expect(asked.at(-1)).toBe('using Notepad');
    // A rule the user set before keeps counting.
    more = false;
    broker.addRule({ tool: 'use_app', effect: 'ask' });
    at = { ...at, pid: 3 };
    await go();
    expect(asked).toHaveLength(4);
  });

  it('knows what is serious: money pages, settings, personal details, uploads', () => {
    const web = { exe: 'msedge', title: 'Goa hotels' };
    expect(weighty(step({ name: 'Show more', role: 'button' }), web)).toBeUndefined();
    expect(weighty(step({ name: 'Rooms', role: 'link' }), web)).toBeUndefined();
    expect(weighty(step({ do: 'type', text: 'hotels in Goa' }), web)).toBeUndefined();
    expect(weighty(step({ name: 'Continue' }), { exe: 'msedge', title: 'Secure checkout - Shop' })).toContain('payment');
    expect(weighty(step({ do: 'keys', keys: 'enter' }), { exe: 'chrome', title: 'Razorpay' })).toContain('payment');
    expect(weighty(step({ name: 'Turn on', role: 'checkbox' }), { exe: 'systemsettings', title: 'Settings' })).toContain('settings');
    expect(weighty(step({ name: 'Display', role: 'item' }), { exe: 'systemsettings', title: 'Settings' })).toBeUndefined();
    expect(weighty(step({ do: 'type', text: 'me@mail.example' }), web)).toContain('personal');
    expect(weighty(step({ do: 'type', text: '+91 98765 43210' }), web)).toContain('personal');
    expect(weighty(step({ do: 'type', text: 'peanuts' }), web, (t) => t.includes('peanuts'))).toContain('personal');
    expect(weighty(step({ do: 'type', text: 'me@mail.example' }), { exe: 'notepad', title: 'Notes' })).toBeUndefined();
    expect(weighty(step({ name: 'Upload file' }), web)).toBeTruthy();
  });

  it('"always allow" counts for what the user said it for, a general rule not for serious things, and money is always asked', async () => {
    for (const t of ['remove_agent', 'forget', 'mcp_gmail_send_email', 'mcp_linear_deleteIssue', 'mcp_shop_create_order', 'mcp_x_postTweet']) expect(lasting(t), t).toBe(true);
    for (const t of ['mcp_github_list_issues', 'mcp_calendar_get_event', 'send_keys']) expect(lasting(t), t).toBe(false);
    let always = false;
    const asked: string[] = [];
    const b = new PermissionBroker(store(), async (r) => (asked.push(r.action.type), { approved: true, always }));
    const go = async () => {
      asked.length = 0;
      for (const type of ['mcp_gmail_send_email', 'mcp_github_list_issues', 'mcp_shop_create_order', 'remove_agent']) await b.request({ type, description: 'x', params: {} }, 'jini', 'controlled');
      return asked;
    };
    b.addRule({ tool: '*', effect: 'allow' });
    expect(await go()).toEqual(['mcp_gmail_send_email', 'mcp_shop_create_order', 'remove_agent']);
    always = true;
    await go();
    expect(await go()).toEqual(['mcp_shop_create_order']);
    // Taking the rules back brings the questions back.
    for (const r of b.rules()) b.removeRule(r.id);
    expect(await go()).toHaveLength(4);
  });

  it('"always" for one button in one app does not cover another', async () => {
    const asked: string[] = [];
    const b = new PermissionBroker(store(), async (r) => (asked.push(r.remember ?? 'never'), { approved: true, always: true }));
    const press = (name: string, app: string, exe: string, title = 'x') => {
      const at = { app, exe, title };
      return b.request({ type: 'app.careful', description: 'x', params: {}, scopes: careScopes([{ do: 'click', name, role: 'button', text: '', keys: '' }], at) }, 'jini', 'controlled');
    };
    await press('Send', 'WhatsApp', 'whatsapp');
    await press('Send', 'WhatsApp', 'whatsapp');
    await press('Delete', 'WhatsApp', 'whatsapp');
    await press('Send', 'Slack', 'slack');
    for (let i = 0; i < 2; i++) await press('Pay now', 'Shop', 'shop');
    await press('Send', 'Microsoft Edge', 'msedge', 'Inbox (2) - me@x.com - Gmail - Personal - Microsoft Edge');
    await press('Send', 'Microsoft Edge', 'msedge', 'Draft - Gmail - Personal - Microsoft Edge');
    await press('Send', 'Microsoft Edge', 'msedge', 'Contact us');
    expect(asked).toEqual(['clicking “Send” in WhatsApp', 'clicking “Delete” in WhatsApp', 'clicking “Send” in Slack', 'never', 'never', 'clicking “Send” in Gmail', 'never']);
  });
});

describe('answers in words', () => {
  const never = () => new Promise<boolean>(() => undefined);
  it('a plain yes counts for exactly one open question', async () => {
    const b = new PermissionBroker(store(), never);
    expect(b.answerInWords('yes')).toBeUndefined();
    const one = b.request({ type: 'app.careful', description: 'In WhatsApp: Click “Send”', params: {} }, 'jini', 'controlled');
    expect(b.answerInWords('yes, and tell me about the page')).toBeUndefined();
    const two = b.request({ type: 'mcp_x', description: 'Look up', params: {} }, 'job:2', 'controlled');
    expect(b.answerInWords('yes')).toBe('which');
    expect(b.waiting('job:2')).toHaveLength(1);
    const [first] = b.waiting('jini');
    expect(first).toBeDefined();
    void two;
    const c = new PermissionBroker(store(), never);
    const r = c.request({ type: 'app.careful', description: 'In WhatsApp: Click “Send”', params: {} }, 'jini', 'controlled');
    expect(c.answerInWords('yes please')).toBe('yes');
    expect(await r).toMatchObject({ approved: true, reason: 'approved by the user in words' });
    void one;
  });

  it('never for money, deletions, installs or passwords, but a no always counts', async () => {
    for (const [type, description, risk] of [['app.careful', 'In Edge: Click “Pay now”', 'controlled'], ['app.careful', 'In Explorer: Click “Delete”', 'controlled'], ['plugin.install', 'Install x', 'controlled'], ['desktop.click', 'Type a password', 'critical'], ['remove_agent', 'Scout', 'controlled'], ['coder.permission', 'Claude Code wants to: npm install left-pad', 'controlled']] as const) {
      const b = new PermissionBroker(store(), never);
      const r = b.request({ type, description, params: {} }, 'jini', risk);
      expect(wordsMayAnswer(b.waiting()[0]!), description).toBe(false);
      expect(b.answerInWords('yes')).toBe('on screen');
      expect(b.waiting()).toHaveLength(1);
      expect(b.answerInWords('no')).toBe('no');
      expect((await r).approved).toBe(false);
    }
    expect(yesOrNo('no thanks')).toBe(false);
    expect(yesOrNo('yes but first show me')).toBeUndefined();
  });

  it('questions of a background job stay open, those of the chat run out', async () => {
    const b = new PermissionBroker(store(), never, 20);
    const chat = b.request({ type: 'x', description: 'x', params: {} }, 'jini', 'controlled');
    void b.request({ type: 'x', description: 'x', params: {} }, 'job:1 Claude Code', 'controlled');
    expect((await chat).reason).toBe('approval timed out');
    expect(b.waiting('job:1')).toHaveLength(1);
  });
});
