import { useMemo } from "react";
import { CommandPalette, CommandPaletteInput } from "@astryxdesign/core/CommandPalette";
import { createStaticSource, type SearchableItem } from "@astryxdesign/core/Typeahead";
import * as chats from "../chat";
import { toggleFullscreen } from "../fullscreen";
import { useAct } from "../hooks";
import { client } from "../api";
import { ALL, go } from "../nav";

type Item = SearchableItem<{ also: string[]; group: string; run: () => void }>;

export function Palette({ isOpen, onOpenChange }: { isOpen: boolean; onOpenChange: (o: boolean) => void }) {
  const act = useAct();
  const { sessions, mode } = chats.useChats();
  const items = useMemo<Item[]>(
    () => [
      { id: "new", label: "New chat", auxiliaryData: { also: ["start", "clear"], group: "Do", run: () => (go("home"), void act(chats.create)) } },
      { id: "mode", label: mode === "plan" ? "Switch to Act" : "Switch to Plan", auxiliaryData: { also: ["mode", "plan", "act"], group: "Do", run: () => void act(() => chats.setMode(mode === "plan" ? "act" : "plan")) } },
      { id: "full", label: "Full screen", auxiliaryData: { also: ["f11", "window"], group: "Do", run: () => void toggleFullscreen() } },
      { id: "stop", label: "Stop everything", auxiliaryData: { also: ["halt", "cancel", "abort"], group: "Do", run: () => void act(() => client.call("stop.everything"), "Everything is stopped") } },
      ...ALL.map((p) => ({ id: p.id, label: p.label, auxiliaryData: { also: p.also, group: "Go to", run: () => go(p.id) } })),
      ...sessions.filter((s) => s.messageCount > 0).map((s) => ({ id: `chat:${s.id}`, label: s.title, auxiliaryData: { also: [], group: "Chat", run: () => (go("home"), void act(() => chats.open(s.id))) } }))
    ],
    [sessions, mode, act]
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
      onValueChange={run}
      emptySearchText="Nothing by that name"
    />
  );
}
