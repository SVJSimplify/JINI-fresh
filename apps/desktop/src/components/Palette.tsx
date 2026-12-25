import { useMemo } from "react";
import { CommandPalette, CommandPaletteInput } from "@astryxdesign/core/CommandPalette";
import { createStaticSource, type SearchableItem } from "@astryxdesign/core/Typeahead";
import * as chats from "../chat";
import { toggleFullscreen } from "../fullscreen";
import { useAct } from "../hooks";
import { client } from "../api";
import { useLook } from "../look";
import { ALL, go } from "../nav";
import { CircleStop, CirclePlay, Hash, ListChecks, Maximize, MessageCircle, Plus, type LucideIcon } from "lucide-react";

type Item = SearchableItem<{ also: string[]; group: string; icon: LucideIcon; key?: string; run: () => void }>;

export function Palette({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (o: boolean) => void }) {
  const act = useAct();
  const { sessions, mode } = chats.useChats();
  const { buttons } = useLook();
  const items = useMemo<Item[]>(
    () => [
      ...[...sessions].filter((s) => s.kind !== "chat" || s.messageCount > 0).map((s) => ({ id: `chat:${s.id}`, label: s.kind === "channel" ? `# ${s.title}` : s.title, auxiliaryData: { also: s.purpose ? [s.purpose] : [], group: s.kind === "chat" ? "Earlier chats" : "Channels", icon: s.kind === "channel" ? Hash : MessageCircle, run: () => (go("home"), void act(() => chats.open(s.id))) } })),
      ...buttons.map((b) => ({ id: `own:${b.id}`, label: b.label, auxiliaryData: { also: [b.say.slice(0, 60)], group: "Your buttons", icon: CirclePlay, run: () => (go("home"), void act(() => chats.send(b.say))) } })),
      { id: "new", label: "New channel", auxiliaryData: { also: ["chat", "start", "create"], group: "Actions", icon: Plus, run: () => window.dispatchEvent(new CustomEvent("new-channel")) } },
      { id: "mode", label: mode === "plan" ? "Work right away" : "Plan first", auxiliaryData: { also: ["mode", "plan", "act"], group: "Actions", icon: ListChecks, run: () => void act(() => chats.setMode(mode === "plan" ? "act" : "plan")) } },
      { id: "full", label: "Full screen", auxiliaryData: { also: ["f11", "window"], group: "Actions", icon: Maximize, key: "F11", run: () => void toggleFullscreen() } },
      { id: "stop", label: "Stop everything", auxiliaryData: { also: ["halt", "cancel", "abort"], group: "Actions", icon: CircleStop, key: "Ctrl .", run: () => void act(() => client.call("stop.everything"), "Everything is stopped") } },
      ...ALL.map((p) => ({ id: p.id, label: p.label, auxiliaryData: { also: p.also, group: "Go to", icon: p.icon, run: () => go(p.id) } }))
    ],
    [sessions, mode, act, buttons]
  );
  const source = useMemo(() => createStaticSource(items, { keywords: (i) => i.auxiliaryData?.also ?? [] }), [items]);
  const run = (id?: string) => {
    onOpenChange(false);
    items.find((i) => i.id === id)?.auxiliaryData?.run();
  };
  return (
    <CommandPalette
      input={
        <CommandPaletteInput
          placeholder="Jump to a screen, chat or action"
          onKeyDown={(e) => {
            // Enter takes the first match when no row has been picked with the arrows.
            const el = e.currentTarget as HTMLInputElement;
            if (e.key !== "Enter" || e.nativeEvent.isComposing || el.getAttribute("aria-activedescendant")) return;
            const q = el.value.trim().toLowerCase();
            const hit = q && items.find((i) => [i.label, ...(i.auxiliaryData?.also ?? [])].some((w) => w.toLowerCase().includes(q)));
            if (!hit) return;
            e.preventDefault();
            run(hit.id);
          }}
        />
      }
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      searchSource={source}
      width={680}
      renderItem={(i) => {
        const I = i.auxiliaryData!.icon;
        return (
          <span className="find-row">
            <I size={17} strokeWidth={1.7} aria-hidden />
            <span>{i.label}</span>
            {i.auxiliaryData!.key && <kbd>{i.auxiliaryData!.key}</kbd>}
          </span>
        );
      }}
      onValueChange={run}
      emptySearchText="Nothing by that name"
    />
  );
}
