import { useMemo, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client } from "../api";
import { Blank, Gate, Page, Rows, RowText, Section } from "../components/Page";
import { useAct, useOnline, useRpc } from "../hooks";

export function DesktopScreen() {
  const online = useOnline();
  const act = useAct();
  const wins = useRpc(() => client.desktopWindows());
  const apps = useRpc(() => client.desktopApps());
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const f = q.trim().toLowerCase();
    return (apps.data ?? []).filter((a) => !f || a.name.toLowerCase().includes(f)).slice(0, 60);
  }, [apps.data, q]);

  return (
    <Page title="Apps and windows" about="The apps on this PC, as Jini sees them">
      <Section title="Apps" actions={!!apps.data?.length && <TextInput label="Find an app" isLabelHidden type="search" startIcon="search" value={q} onChange={setQ} placeholder="Find an app" size="sm" hasClear width={220} />} flush>
        <Gate r={apps} empty={<Blank title="No apps found" hint="App control needs Windows 10 or 11" />}>
          {() =>
            shown.length ? (
              <ul className="tiles">
                {shown.map((a) => (
                  <li key={a.path}>
                    <Button label={`Open ${a.name}`} variant="ghost" width="100%" clickAction={async () => void (await act(() => client.desktopLaunch(a), `Opening ${a.name}`).then(wins.reload))}>
                      {a.name}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <Blank title={`No app called "${q.trim()}"`} />
            )
          }
        </Gate>
      </Section>
      <Section title="Open windows" actions={<Button label="Refresh" size="sm" variant="ghost" onClick={wins.reload} isDisabled={!online} isLoading={wins.loading} />} flush>
        <Gate r={wins} empty={<Blank title="No open windows" />}>
          {(d) => <Rows items={d} id={(w) => String(w.handle)}>{(w) => <RowText title={w.title || "Untitled"} meta={w.process} />}</Rows>}
        </Gate>
      </Section>
    </Page>
  );
}
