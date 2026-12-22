import { useEffect, useRef, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { attachBridge, injectCsp, remoteExtensions, useRemoteExtensions, type RemoteExtension } from "../ext";
import { Blank, Offline, Page, Rows, RowText, Section, Sure, Waiting, when } from "../components/Page";
import { plain, useAct, useOnline } from "../hooks";
import { go } from "../nav";

function Frame({ title, html }: { title: string; html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => attachBridge(() => ref.current?.contentWindow), []);
  return <iframe ref={ref} className="ext-frame" title={title} srcDoc={injectCsp(html)} sandbox="allow-scripts" referrerPolicy="no-referrer" />;
}

/** A tab Jini wrote, shown full size. */
export function ExtensionPage({ ext }: { ext: RemoteExtension }) {
  const [html, setHtml] = useState<string | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    setHtml(null);
    setErr("");
    remoteExtensions.source(ext.id).then(
      (r) => live && setHtml(r.html),
      (e) => live && setErr(plain(e))
    );
    return () => {
      live = false;
    };
  }, [ext.id, ext.version]);
  return (
    <Page title={ext.title} about={ext.description} wide actions={<Button label="All my tabs" size="sm" variant="ghost" onClick={() => go("extensions")} />}>
      {err ? <Blank tone="bad" title="This tab didn't load" hint={err} /> : html === null ? <Waiting /> : <Frame title={ext.title} html={html} />}
    </Page>
  );
}

export function Extensions() {
  const online = useOnline();
  const act = useAct();
  const { list, busy } = useRemoteExtensions();
  const [prompt, setPrompt] = useState("");
  const change = async (fn: () => Promise<unknown>, say: string) =>
    act(async () => {
      await fn();
      const { err } = remoteExtensions.snapshot();
      if (err) throw new Error(err);
    }, say);
  const make = async () => {
    if (!prompt.trim() || busy) return;
    let made: RemoteExtension | undefined;
    if (await change(async () => (made = await remoteExtensions.generate(prompt.trim())), "Your tab is ready")) {
      setPrompt("");
      if (made) go(`ext:${made.id}`);
    }
  };
  return (
    <Page title="My tabs" about="Describe a screen and Jini builds it. It joins the menu on the left">
      <Section title="New tab" about="It can read your tasks, agents, automations and activity. It cannot change anything or go online">
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <TextInput label="What should it show?" isLabelHidden value={prompt} onChange={setPrompt} placeholder="A big board of today's reminders" isDisabled={!online || busy} width="100%" containerClassName="grow" />
          <Button label="Build it" variant="primary" type="submit" isLoading={busy} isDisabled={!online || !prompt.trim()} />
        </form>
      </Section>
      <Section title="Your tabs" flush>
        {!online ? (
          <Offline />
        ) : !list.length ? (
          <Blank title="No tabs yet" />
        ) : (
          <Rows items={list} id={(m) => m.id}>
            {(m) => (
              <>
                <RowText title={m.title} meta={`Version ${m.version}, ${when(m.createdAt)}`}>
                  {m.description}
                </RowText>
                <Button label={`Open ${m.title}`} size="sm" onClick={() => go(`ext:${m.id}`)}>
                  Open
                </Button>
                {m.version > 1 && (
                  <Button label={`Undo the last change to ${m.title}`} size="sm" variant="ghost" isDisabled={busy} onClick={() => void change(() => remoteExtensions.rollback(m.id), "Back to the version before")}>
                    Undo change
                  </Button>
                )}
                <Sure label={`Remove ${m.title}`} title={`Remove ${m.title}?`} description="The tab and its older versions will be gone for good." onYes={() => change(() => remoteExtensions.remove(m.id), "Tab removed")} />
              </>
            )}
          </Rows>
        )}
      </Section>
    </Page>
  );
}
