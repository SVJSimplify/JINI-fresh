import { describe, expect, it } from 'vitest';
import { PermissionBroker, classify } from '../src/permissions.js';
import { Store } from '../src/store.js';

const act = (type: string, description = '') => ({ type, description, params: {} });

describe('permissions', () => {
  it('classifies by spec', () => {
    expect(classify(act('web.search', 'find password managers'))).toBe('automatic');
    expect(classify(act('email.send', 'send email to bob'))).toBe('controlled');
    expect(classify(act('file.delete', 'delete report.docx'))).toBe('controlled');
    expect(classify(act('payment.make', 'pay invoice'))).toBe('controlled');
    expect(classify(act('mcp.install', 'install server'))).toBe('controlled');
    expect(classify(act('mystery.thing', 'does something'))).toBe('controlled');
    expect(classify(act('security.policy.update', 'edit security policy'))).toBe('critical');
    expect(classify(act('vault.read', 'read stored credentials'))).toBe('critical');
    expect(classify(act('system.tweak', 'disable security protections'))).toBe('critical');
  });

  it('auto-approves automatic, asks approver otherwise, audits everything', async () => {
    const store = new Store(':memory:');
    const asked: string[] = [];
    const b = new PermissionBroker(store, async (r) => {
      asked.push(r.action.type);
      return r.action.type !== 'file.delete';
    });
    expect((await b.request(act('web.fetch', 'fetch page'))).approved).toBe(true);
    expect((await b.request(act('email.send', 'send email'))).approved).toBe(true);
    const d = await b.request(act('file.delete', 'delete file'));
    expect(d.approved).toBe(false);
    expect(asked).toEqual(['email.send', 'file.delete']);
    const audit = store.listAudit().reverse();
    expect(audit.map((a) => a.decision)).toEqual(['auto', 'approved', 'denied']);
    expect(audit.map((a) => a.risk)).toEqual(['automatic', 'controlled', 'controlled']);
  });

  it('denies without approver and on timeout', async () => {
    const store = new Store(':memory:');
    expect((await new PermissionBroker(store).request(act('email.send', 'send email'))).approved).toBe(false);
    const slow = new PermissionBroker(store, () => new Promise(() => undefined), 30);
    const r = await slow.request(act('file.delete', 'delete'));
    expect(r.approved).toBe(false);
    expect(r.reason).toMatch(/timed out/);
  });
});
