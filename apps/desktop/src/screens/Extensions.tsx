import { useEffect, useRef, useState } from "react";
import { client } from "../api";
import { ALLOWED_METHODS, registry, type ExtensionManifest } from "../ext";
import { useExtensions } from "../hooks";
import { Empty, Panel } from "../components/ui";

export function ExtensionFrame({ m }: { m: ExtensionManifest }) {
  const ref = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const h = async (e: MessageEvent) => {
      const w = ref.current?.contentWindow;
      if (!w || e.source !== w) return;
      const d = e.data as { type?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
      if (!d || d.type !== "jini.request" || typeof d.method !== "string") return;
      const reply = (p: Record<string, unknown>) => w.postMessage({ type: "jini.response", id: d.id, ...p }, "*");
      if (!(ALLOWED_METHODS as readonly string[]).includes(d.method)) {
        reply({ error: "method not allowed" });
        return;
      }
      try {
        const result = await client.call(d.method as (typeof ALLOWED_METHODS)[number], d.params);
        reply({ result });
      } catch (x) {
        reply({ error: (x as Error).message });
      }
    };
    window.addEventListener("message", h);
    return () => window.removeEventListener("message", h);
  }, []);

  return <iframe ref={ref} className="ext-frame" title={m.title} src={m.entry} sandbox="allow-scripts" referrerPolicy="no-referrer" />;
}

export function Extensions() {
  const list = useExtensions();
  const [json, setJson] = useState('{"id":"example","title":"Example","icon":"◇","entry":"https://example.invalid/"}');
  const [err, setErr] = useState("");

  const add = () => {
    setErr("");
    try {
      registry.registerJson(json);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="stack">
      <Panel title="INSTALLED EXTENSIONS">
        {list.length === 0 ? (
          <Empty text="// NO EXTENSIONS INSTALLED" />
        ) : (
          <table className="tbl">
            <thead>
              <tr><th></th><th>ID</th><th>TITLE</th><th>ENTRY</th><th></th></tr>
            </thead>
            <tbody>
              {list.map((m) => (
                <tr key={m.id}>
                  <td>{m.icon}</td>
                  <td className="mono">{m.id}</td>
                  <td>{m.title}</td>
                  <td className="mono small">{m.entry}</td>
                  <td><button className="btn" onClick={() => registry.remove(m.id)}>REMOVE</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      <Panel title="REGISTER MANIFEST">
        <textarea className="mono" rows={5} value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} />
        <div className="row">
          <button className="btn primary" onClick={add}>REGISTER</button>
          <span className="dim small">Sandboxed iframe. API: postMessage {"{type:'jini.request',id,method,params}"} for {ALLOWED_METHODS.join(", ")}.</span>
        </div>
        {err && <div className="err mono">{err}</div>}
      </Panel>
    </div>
  );
}
