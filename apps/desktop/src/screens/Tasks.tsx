import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client, type Automation, type Goal } from "../api";
import * as chats from "../chat";
import { Blank, Dot, Gate, Page, Rows, RowText, Section, Sure, when, type Tone } from "../components/Page";
import { useAct, useCoreEvent, useOnline, useRpc } from "../hooks";
import { go } from "../nav";
import { scheduleWords } from "../words";

interface Routine {
  id: string;
  title: string;
  description?: string;
  instructions: string;
  parameters?: { key: string; description?: string; default?: string }[];
}

type Step = { title?: string; status?: string };
const steps = (g: Goal): Step[] => (Array.isArray(g.plan) ? (g.plan as Step[]) : []);

const STATE: Record<string, [Tone, string]> = {
  completed: ["ok", "Done"],
  failed: ["bad", "Didn't work"],
  blocked: ["warn", "Needs you"],
  active: ["live", "Running"],
  planning: ["live", "Planning"],
  cancelled: ["off", "Stopped"]
};

export function Tasks() {
  const goals = useRpc(() => client.goals());
  const autos = useRpc(() => client.automations());
  const act = useAct();
  const [all, setAll] = useState(false);
  useCoreEvent((e) => {
    if (e.type === "goal.updated") goals.reload();
    if (e.type === "automation.fired" || e.type === "automation.created") autos.reload();
  });
  const change = (m: "automations.pause" | "automations.resume" | "automations.cancel", a: Automation, say: string) => act(() => client.call(m, { id: a.id }), say).then(autos.reload);

  return (
    <Page title="Tasks" about="What Jini has done, and what it will do by itself">
      <Section title="Reminders and automations" flush>
        <Gate
          r={autos}
          empty={
            <Blank
              title="Nothing scheduled"
              hint={'Say it in chat, like "every weekday at 9, tell me what is on my calendar"'}
              action={<Button label="Ask in chat" size="sm" onClick={() => go("home")} />}
            />
          }
        >
          {(d) => (
            <Rows items={d} id={(a) => a.id}>
              {(a) => {
                const last = (a.history as { at: number; ok: boolean; result: string }[] | undefined)?.at(-1);
                const spent = !a.enabled && (a.schedule as { kind?: string } | undefined)?.kind === "once" && !!last;
                return (
                  <>
                    <Dot tone={last && !last.ok ? "bad" : a.enabled ? "live" : "off"} />
                    <RowText title={a.name} meta={`${scheduleWords(a.schedule) ?? String(a.when ?? "")}${a.enabled && a.nextRun ? `. Next: ${when(a.nextRun as number)}` : spent ? ". Done" : a.enabled ? "" : ". Paused"}`}>
                      {last && !last.ok ? `Last time it didn't work: ${last.result}` : undefined}
                    </RowText>
                    {!spent && <Button label={`Run ${a.name} now`} size="sm" variant="ghost" clickAction={async () => void (await act(() => client.call("automations.run", { id: a.id }, 600000)).then(autos.reload))}>Run now</Button>}
                    {!spent && (
                      <Button label={`${a.enabled ? "Pause" : "Resume"} ${a.name}`} size="sm" variant="ghost" onClick={() => void change(a.enabled ? "automations.pause" : "automations.resume", a, a.enabled ? "Paused" : "Running again")}>
                        {a.enabled ? "Pause" : "Resume"}
                      </Button>
                    )}
                    <Sure label={`Remove ${a.name}`} title="Remove this?" description={`"${a.name}" will not run again.`} onYes={() => change("automations.cancel", a, "Removed")} />
                  </>
                );
              }}
            </Rows>
          )}
        </Gate>
      </Section>

      <Routines />

      <Section title="Done so far" flush>
        <Gate r={goals} empty={<Blank title="No tasks yet" hint="When Jini uses a tool for you, it is listed here" />}>
          {(d) => (
            <>
              <Rows items={all ? d : d.slice(0, 8)} id={(g) => g.id}>
                {(g) => {
                  const [tone, label] = STATE[g.status ?? ""] ?? ["off", g.status ?? ""];
                  const s = steps(g);
                  const ok = s.filter((x) => x.status === "done").length;
                  return (
                    <>
                      <Dot tone={tone} />
                      <RowText title={g.title ?? String(g.objective ?? "Untitled")} meta={`${label}, ${when(g.updatedAt as number)}`} />
                      {s.length > 1 && (
                        <span className="meter" role="img" aria-label={`${ok} of ${s.length} steps worked`}>
                          {s.slice(0, 12).map((x, i) => (
                            <i key={i} className={`m-${x.status}`} />
                          ))}
                        </span>
                      )}
                    </>
                  );
                }}
              </Rows>
              {d.length > 8 && (
                <div className="more">
                  <Button label={all ? "Show fewer" : `Show all ${d.length}`} size="sm" variant="ghost" onClick={() => setAll((x) => !x)} />
                </div>
              )}
            </>
          )}
        </Gate>
      </Section>
    </Page>
  );
}

function Routines() {
  const online = useOnline();
  const act = useAct();
  const r = useRpc(() => client.call<Routine[]>("routines.list"));
  const [recipe, setRecipe] = useState<string | null>(null);
  const [fill, setFill] = useState<{ r: Routine; values: Record<string, string> } | null>(null);

  // The run is a normal chat, so its steps and answer are kept and can be followed.
  const start = async (x: Routine, values: Record<string, string>) => {
    setFill(null);
    await act(async () => {
      let text = x.instructions;
      for (const p of x.parameters ?? []) text = text.replace(new RegExp(`\\{\\{\\s*${p.key.replace(/[^\w-]/g, "")}\\s*\\}\\}`, "g"), () => values[p.key] ?? p.default ?? "");
      await chats.create();
      go("home");
      void chats.send(text);
    });
  };

  return (
    <Section title="Routines" about="Instructions you can run again with one click" actions={<Button label="Add" size="sm" onClick={() => setRecipe("")} isDisabled={!online} />} flush>
      <Gate r={r} empty={<Blank title="No routines yet" hint={'After Jini does something useful, say "save that as a routine"'} />}>
        {(d) => (
          <Rows items={d} id={(x) => x.id}>
            {(x) => (
              <>
                <RowText title={x.title}>{x.description ?? x.instructions}</RowText>
                <Button label={`Run ${x.title}`} size="sm" onClick={() => (x.parameters?.length ? setFill({ r: x, values: Object.fromEntries(x.parameters.map((p) => [p.key, p.default ?? ""])) }) : void start(x, {}))}>
                  Run
                </Button>
                <Sure label={`Remove ${x.title}`} title="Remove this routine?" description={`"${x.title}" will be gone for good.`} onYes={() => act(() => client.call("routines.remove", { id: x.id }), "Routine removed").then(r.reload)} />
              </>
            )}
          </Rows>
        )}
      </Gate>

      <Dialog isOpen={recipe !== null} onOpenChange={(o) => !o && setRecipe(null)} purpose="form" width={560}>
        <DialogHeader title="Add a routine" subtitle="Paste a recipe in the Goose format" onOpenChange={() => setRecipe(null)} />
        <form
          className="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act(() => client.call("routines.save", { recipe }), "Routine saved").then((ok) => ok && (setRecipe(null), r.reload()));
          }}
        >
          <TextArea label="Recipe" value={recipe ?? ""} onChange={setRecipe} rows={9} width="100%" hasSpellCheck={false} hasAutoFocus placeholder={"title: YouTube search\ninstructions: |\n  Open YouTube and search for {{topic}}.\nparameters:\n  - key: topic"} />
          <div className="dialog-acts">
            <Button label="Cancel" variant="ghost" onClick={() => setRecipe(null)} />
            <Button label="Save" variant="primary" type="submit" isDisabled={!recipe?.trim()} />
          </div>
        </form>
      </Dialog>

      <Dialog isOpen={fill !== null} onOpenChange={(o) => !o && setFill(null)} purpose="form" width={440}>
        <DialogHeader title={fill?.r.title ?? "Run"} onOpenChange={() => setFill(null)} />
        <form
          className="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (fill) void start(fill.r, fill.values);
          }}
        >
          {fill?.r.parameters?.map((p, i) => (
            <TextInput key={p.key} label={p.description ?? p.key} value={fill.values[p.key] ?? ""} onChange={(v) => setFill({ ...fill, values: { ...fill.values, [p.key]: v } })} width="100%" hasAutoFocus={i === 0} />
          ))}
          <div className="dialog-acts">
            <Button label="Cancel" variant="ghost" onClick={() => setFill(null)} />
            <Button label="Run" variant="primary" type="submit" isDisabled={!!fill?.r.parameters?.some((p) => !fill.values[p.key]?.trim())} />
          </div>
        </form>
      </Dialog>
    </Section>
  );
}
