import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client } from "../api";
import { Blank, count, Dot, Gate, Page, Rows, RowText, Section } from "../components/Page";
import { useAct, useCoreEvent, useOnline, useRpc } from "../hooks";

export function Agents() {
  const online = useOnline();
  const r = useRpc(() => client.employees());
  const act = useAct();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  useCoreEvent((e) => {
    if (e.type === "employee.created" || e.type === "employee.removed" || e.type === "step.finished") r.reload();
  });
  const ready = online && !!name.trim() && !!role.trim();
  const add = () => act(() => client.createEmployee({ name: name.trim(), role: role.trim() }), `${name.trim()} is ready`).then((ok) => ok && (setName(""), setRole(""), r.reload()));

  return (
    <Page title="Agents" about="Helpers with one job each. Jini hands work to them">
      <Section title="New agent">
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void add();
          }}
        >
          <TextInput label="Name" value={name} onChange={setName} placeholder="Scout" isDisabled={!online} width={200} />
          <TextInput label="Job" value={role} onChange={setRole} placeholder="Track what competitors ship each week" isDisabled={!online} width="100%" containerClassName="grow" />
          <Button label="Create" variant="primary" type="submit" isDisabled={!ready} />
        </form>
      </Section>
      <Section title="Your agents" flush>
        <Gate r={r} empty={<Blank title="No agents yet" hint={'You can also say "make an agent that tracks my invoices"'} />}>
          {(d) => (
            <Rows items={d} id={(a) => a.id}>
              {(a) => {
                const s = a.stats as { done: number; failed: number } | undefined;
                return (
                  <>
                    <Dot tone={a.status === "busy" ? "live" : a.status === "disabled" ? "bad" : "off"} />
                    <RowText title={a.name} meta={a.status === "busy" ? "Working now" : s && s.done + s.failed ? `${count(s.done, "job")} done${s.failed ? `, ${s.failed} failed` : ""}` : "Not used yet"}>
                      {a.role}
                    </RowText>
                  </>
                );
              }}
            </Rows>
          )}
        </Gate>
      </Section>
    </Page>
  );
}
