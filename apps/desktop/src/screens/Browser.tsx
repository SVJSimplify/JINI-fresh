import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { useToast } from "@astryxdesign/core/Toast";
import { client } from "../api";
import { Blank, Dot, Offline, Page, Rows, RowText, Section, Waiting } from "../components/Page";
import { useCoreEvent, useOnline, useRpc } from "../hooks";

export function BrowserScreen() {
  const online = useOnline();
  const r = useRpc(() => client.browserStatus());
  useCoreEvent((e) => {
    if (e.type === "browser.status") r.reload();
  });
  const d = r.data;
  return (
    <Page title="Browser extension" about="Lets Jini read and use pages it opened in your own browser" actions={online && d && <Dot tone={d.connected ? "live" : "off"}>{d.connected ? "Connected" : "Not connected"}</Dot>}>
      {!online ? (
        <Offline />
      ) : r.err ? (
        <Blank tone="bad" title="That didn't load" hint={r.err} action={<Button label="Try again" size="sm" onClick={r.reload} />} />
      ) : !d ? (
        <Waiting />
      ) : d.connected ? (
        <Section title="Tabs Jini opened" about="It cannot see your other tabs" flush>
          {d.tabs.length ? <Rows items={d.tabs} id={(t) => String(t.id)}>{(t) => <RowText title={t.title || "Untitled"} meta={t.url} />}</Rows> : <Blank title="No tabs yet" hint="Ask Jini to open a page" />}
        </Section>
      ) : (
        <Setup token={d.bridgeToken} dir={d.extensionDir} />
      )}
    </Page>
  );
}

function Setup({ token, dir }: { token?: string; dir?: string | null }) {
  const toast = useToast();
  const [show, setShow] = useState(false);
  const copy = (v: string, what: string) =>
    navigator.clipboard.writeText(v).then(
      () => toast({ body: `${what} copied` }),
      () => (setShow(true), toast({ body: "Copying is blocked here. Select the text and copy it", type: "error", isAutoHide: true }))
    );
  return (
    <Section title="Set it up once" about="Works in Chrome, Edge, Brave and other Chromium browsers">
      <ol className="how">
        <li>
          <p>
            Open <code>chrome://extensions</code> and switch on Developer mode
          </p>
          <Button label="Copy address" size="sm" onClick={() => void copy("chrome://extensions", "Address")} />
        </li>
        <li>
          <p>Choose Load unpacked and pick this folder{dir ? "" : ": browser-extension, inside Jini's install folder"}</p>
          {dir && (
            <>
              <code className="how-long">{dir}</code>
              <Button label="Copy folder" size="sm" onClick={() => void copy(dir, "Folder")} />
            </>
          )}
        </li>
        <li>
          <p>Click the Jini icon in the browser and paste this token</p>
          {token && (
            <>
              <code className="how-long">{show ? token : "•".repeat(28)}</code>
              <Button label={show ? "Hide" : "Show"} size="sm" variant="ghost" onClick={() => setShow(!show)} />
              <Button label="Copy token" size="sm" onClick={() => void copy(token, "Token")} />
            </>
          )}
        </li>
      </ol>
      <p className="hush">This page changes by itself once the browser connects</p>
    </Section>
  );
}
