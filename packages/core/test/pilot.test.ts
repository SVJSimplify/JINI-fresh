import { describe, expect, it } from 'vitest';
import { Pilot, wanted, type Answered, type Asked } from '../src/pilot.js';
import type { ToolReturn } from '../src/tools/types.js';

describe('the window by words', () => {
  it.each<[string, ReturnType<typeof wanted>]>([
    ['Press Save.', { do: 'press', what: 'Save' }], ['hey jini, click on the Street view button please', { do: 'press', what: 'Street view' }], ['turn on snow', { do: 'switch', on: true, what: 'snow' }], ['switch start with windows off', { do: 'switch', on: false, what: 'start with windows' }],
    ['enable hey jini', { do: 'switch', on: true, what: 'hey jini' }], ['set the speed to faster', { do: 'set', what: 'speed', value: 'faster' }], ['call me Boss from now on', { do: 'set', what: 'call you', value: 'Boss' }], ['call me when it is done', undefined], ['call me a taxi', undefined], ['choose Ocean', { do: 'press', what: 'Ocean' }], ['scroll down a bit', { do: 'scroll', what: 'down' }], ['go back', { do: 'back' }],
    ['what is the weather', undefined], ['press on with the report and send it to everybody in the team before the meeting starts tomorrow morning at nine', undefined]
  ])('%s', (said, a) => expect(wanted(said)).toEqual(a));

  const with_ = (say: (a: Asked) => Answered | undefined) => {
    const asked: Asked[] = [];
    const p: Pilot = new Pilot({ isOpen: () => true, wait: 40, send: ({ id, type: _, ...a }) => (asked.push(a), setTimeout(() => ((r) => r && p.answer(id, r))(say(a)), 1)) });
    const run = (args: object): Promise<ToolReturn> => p.tool().run(args as never, {} as never);
    return { p, asked, run };
  };
  it('does what the user says at once, and leaves what is not there to the model', async () => {
    const { p, asked } = with_((a) => (a.what === 'snow' ? { how: 'did', name: 'Snow', state: 'on' } : a.what === 'Delete' ? { how: 'several', others: ['Delete (Pizza)', 'Delete (Rent)'] } : { how: 'none' }));
    expect(await p.quick('turn on snow')).toBe('Snow: on.');
    expect(await p.quick('press delete')).toBeUndefined();
    expect(await p.quick('press Delete')).toBe('There are a few of those: Delete (Pizza), Delete (Rent). Which one?');
    expect(await p.quick('turn off the wifi')).toBeUndefined();
    expect(await p.quick('tell me a joke')).toBeUndefined();
    expect(asked.every((a) => a.user)).toBe(true);
    expect(asked).toHaveLength(4);
  });
  it('a model never passes for the user, and is told what the user can say', async () => {
    const { asked, run } = with_((a) => (a.what === 'Ask me more often' ? { how: 'guarded', name: 'Ask me more often' } : { how: 'did', name: a.what, text: 'Screen: Settings' }));
    const no = await run({ do: 'switch', what: 'Ask me more often', on: false });
    expect(no).toMatchObject({ status: 'denied', reason: expect.stringContaining('"switch off Ask me more often"') });
    expect(await run({ do: 'press', what: 'Halo' })).toMatchObject({ status: 'ok', say: expect.stringContaining('Halo was pressed') });
    expect(asked.some((a) => a.user)).toBe(false);
  });
  it('asks before what cannot be taken back', () => {
    const risk = with_(() => undefined).p.tool().risk as (a: object) => string;
    expect([risk({ do: 'press', what: 'Delete' }), risk({ do: 'press', what: 'Put everything back' }), risk({ do: 'press', what: 'Halo' }), risk({ do: 'look' })]).toEqual(['controlled', 'controlled', 'automatic', 'automatic']);
  });
  it('does not wait for ever for a window that is gone', async () => {
    expect(await with_(() => undefined).p.ask({ do: 'look', user: false })).toEqual({ how: 'off' });
  });
});
