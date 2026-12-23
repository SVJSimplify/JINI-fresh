import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { client } from "../api";
import { checkModel } from "../chat";
import { plain, useRpc } from "../hooks";

export interface Service {
  id: string;
  name: string;
  about: string;
  keyUrl?: string;
  now: boolean;
}

const TERMS = "https://kilo.ai/terms";
const open = (url: string) => void client.call("link.open", { url }).catch(() => window.open(url, "_blank", "noopener"));

/** "nvidia/nemotron-3-ultra-550b-a55b:free" is an address. People get the name in it. */
export const modelName = (id: string) => (/^kilo-auto\/free$/.test(id) ? "picked for each question" : plainModel(id));
const plainModel = (id: string) => id.replace(/^.*\//, "").replace(/:free$/, "").replace(/-\d+b(-a\d+b)?$/i, "").replace(/-(\d{8})$/, "");

/** Choosing what Jini thinks with. The same steps for the first start and in Settings. */
export function Brain({ first, onDone }: { first?: boolean; onDone?: () => void }) {
  const services = useRpc(() => client.call<Service[]>("setup.services"));
  const [name, setName] = useState("");
  const [own, setOwn] = useState(false);
  const [pick, setPick] = useState("openai");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const s = services.data?.find((x) => x.id === pick);
  useEffect(() => setErr(""), [pick, own]);

  const use = async (service: string) => {
    if (busy) return;
    setBusy(service);
    setErr("");
    try {
      if (name.trim()) await client.call("profile.set", { callMe: name.trim() });
      await client.call("setup.use", { service, key: key.trim() }, 150000);
      setKey("");
      await checkModel();
      onDone?.();
    } catch (e) {
      setErr(plain(e));
    }
    setBusy("");
  };

  const free = (
    <p className="brain-note">
      Free needs no account. What you write goes to Kilo, a free service that may keep and use it and allows a limited amount each hour. It is for adults, and starting means you accept{" "}
      <button type="button" className="link" onClick={() => open(TERMS)}>
        its terms
      </button>
    </p>
  );
  return (
    <form
      className="brain"
      onSubmit={(e) => {
        e.preventDefault();
        void use(own ? pick : "free");
      }}
    >
      {first && !own && <TextInput label="What should I call you?" isOptional value={name} onChange={setName} placeholder="Your name" width="100%" autoComplete="given-name" hasAutoFocus />}
      {own && (
        <>
          <div className="chips" role="radiogroup" aria-label="Service">
            {services.data
              ?.filter((x) => x.id !== "free")
              .map((x) => (
                <button type="button" key={x.id} role="radio" aria-checked={pick === x.id} title={x.about} onClick={() => setPick(x.id)}>
                  {x.name}
                </button>
              ))}
          </div>
          {s?.id === "local" ? (
            <p className="brain-note">Jini looks for Ollama or LM Studio on this PC and takes the best model it finds. Nothing you write leaves the PC</p>
          ) : (
            <div className="brain-key">
              <TextInput label={`${s?.name ?? ""} key`} type="password" value={key} onChange={setKey} placeholder="Paste it here" width="100%" autoComplete="off" hasAutoFocus />
              {s?.keyUrl && (
                <button type="button" className="link" onClick={() => open(s.keyUrl!)}>
                  Get a key
                </button>
              )}
            </div>
          )}
        </>
      )}
      {err && (
        <p className="care" role="alert">
          {err}
        </p>
      )}
      <div className="brain-acts">
        {own ? (
          <>
            <Button label="Connect" variant="primary" type="submit" isLoading={!!busy} isDisabled={pick !== "local" && !key.trim()} />
            <Button label="Back" variant="ghost" onClick={() => setOwn(false)} isDisabled={!!busy} />
          </>
        ) : (
          <>
            <Button label={first ? "Start free" : "Use the free one"} variant="primary" type="submit" isLoading={!!busy} />
            <Button label="I have my own key" variant={first ? "ghost" : "secondary"} onClick={() => setOwn(true)} isDisabled={!!busy} />
          </>
        )}
        {busy && (
          <span className="hush" role="status">
            Trying it out, this can take half a minute
          </span>
        )}
      </div>
      {!own && free}
    </form>
  );
}
