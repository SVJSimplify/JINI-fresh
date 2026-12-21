import { useEffect, useRef, useState } from "react";
import { attachBridge, injectCsp, remoteExtensions, useRemoteExtensions, type ExtensionManifest, type RemoteExtension } from "../ext";
import { Empty, Panel } from "../components/ui";

export function SandboxFrame({ title, html }: { title: string; html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => attachBridge(() => ref.current?.contentWindow), []);
  return <iframe ref={ref} className="ext-frame" title={title} srcDoc={injectCsp(html)} sandbox="allow-scripts" referrerPolicy="no-referrer" />;
}

export function RemoteExtensionFrame({ ext }: { ext: Pick<RemoteExtension, "id" | "title" | "version"> }) {
  const [html, setHtml] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let live = true;
    setHtml(null);
    setErr("");
    remoteExtensions
      .source(ext.id)
      .then((r) => {
        if (live) setHtml(r.html);
      })
      .catch((e: Error) => {
        if (live) setErr(e.message);
      });
    return () => {
      live = false;
    };
  }, [ext.id, ext.version]);

  if (err) return <div className="err mono">{err}</div>;
  if (html === null) return <Empty text="// LOADING EXTENSION" />;
  return <SandboxFrame title={ext.title} html={html} />;
}

export function ExtensionFrame({ m }: { m: ExtensionManifest }) {
  const ref = useRef<HTMLIFrameElement>(null);
  useEffect(() => attachBridge(() => ref.current?.contentWindow), []);
  return <iframe ref={ref} className="ext-frame" title={m.title} src={m.entry} sandbox="allow-scripts" referrerPolicy="no-referrer" />;
}

export function Extensions() {
  const { list, err, busy } = useRemoteExtensions();
  const [prompt, setPrompt] = useState("");
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    void remoteExtensions.refresh();
  }, []);

  const create = async () => {
    const p = prompt.trim();
    if (!p || busy) return;
    const m = await remoteExtensions.generate(p);
    if (m) {
      setPrompt("");
      setPreview(m.id);
    }
  };

  const previewing = list.find((m) => m.id === preview);

  return (
    <div className="stack">
      <Panel title="New extension">
        <div className="row">
          <input
            className="mono"
            value={prompt}
            placeholder="Describe a new tab…"
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create();
            }}
            disabled={busy}
          />
          <button className="btn primary" onClick={() => void create()} disabled={busy || !prompt.trim()}>
            {busy ? "Generating…" : "Generate"}
          </button>
        </div>
        <div className="dim small" style={{ marginTop: 8 }}>
          Sandboxed page. No network. Read-only data bridge: goals, employees, automations, audit, mindmap.
        </div>
        {err && <div className="err mono">{err}</div>}
      </Panel>
      <Panel title="Installed extensions">
        {list.length === 0 ? (
          <Empty text="No extensions installed yet" />
        ) : (
          <table className="tbl">
            <thead>
              <tr><th></th><th>Title</th><th>Version</th><th>Description</th><th></th></tr>
            </thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.id}>
                  <td>{m.icon}</td>
                  <td>{m.title}<div className="mono small dim">{m.id}</div></td>
                  <td className="mono">v{m.version}</td>
                  <td className="small">{m.description}</td>
                  <td>
                    <div className="row">
                      <button className={preview === m.id ? "btn on" : "btn"} onClick={() => setPreview(preview === m.id ? null : m.id)}>Preview</button>
                      <button className="btn" disabled={busy || m.version < 2} onClick={() => void remoteExtensions.rollback(m.id)}>Rollback</button>
                      <button
                        className="btn"
                        disabled={busy}
                        onClick={() => {
                          if (preview === m.id) setPreview(null);
                          void remoteExtensions.remove(m.id);
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {previewing && (
        <Panel title={`PREVIEW // ${previewing.title.toUpperCase()} v${previewing.version}`}>
          <RemoteExtensionFrame ext={previewing} />
        </Panel>
      )}
    </div>
  );
}
