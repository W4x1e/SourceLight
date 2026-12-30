import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatNumber, t } from "../i18n";
import { useStore } from "../store";
import { confirm, prompt } from "../lib/dialogs";
import { Icon } from "../lib/icons";

/** How far the pointer must travel before a press becomes a drag, px. */
const DRAG_SLOP = 5;

/**
 * Collections, or saved views, in their groups: each group a folder
 * that opens and closes, with what is in it indented beneath, then everything
 * at the top level. Drag a row onto a folder to file it there; drag it onto
 * the top level to take it out. Groups are shared by both lists.
 *
 * Dragged with pointer events, as the keyword tree is: on Windows the webview
 * hands HTML drags to the window's file-drop handler, so a drop never came.
 */
export default function GroupedList<T extends { id: number; name: string; groupId?: number | null }>({
  items,
  smart,
  renderItem,
}: {
  items: T[];
  /** Saved views rather than collections. */
  smart: boolean;
  renderItem: (item: T) => React.ReactNode;
}) {
  const groups = useStore((s) => s.collectionGroups);
  const setGroup = useStore((s) => s.setCollectionGroup);
  const renameGroup = useStore((s) => s.renameCollectionGroup);
  const deleteGroup = useStore((s) => s.deleteCollectionGroup);
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const press = useRef<{ item: T; x: number; y: number; moved: boolean } | null>(null);
  const [drag, setDrag] = useState<{ name: string; x: number; y: number; over: string | null } | null>(null);
  // The click that ends a drag must not also choose the row.
  const swallowClick = useRef(false);
  // Its own rows only: collections and saved views are two lists.
  const list = smart ? "smart:" : "collection:";
  const drop = (group: number | "top") => `${list}${group}`;

  useEffect(() => {
    const target = (x: number, y: number): string | null => {
      const at = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-group-drop]")?.dataset.groupDrop;
      return at?.startsWith(list) ? at : null;
    };
    const onMove = (e: PointerEvent) => {
      const p = press.current;
      if (!p) return;
      if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_SLOP) return;
      p.moved = true;
      setDrag({ name: p.item.name, x: e.clientX, y: e.clientY, over: target(e.clientX, e.clientY) });
    };
    const onUp = (e: PointerEvent) => {
      const p = press.current;
      press.current = null;
      if (!p?.moved) return;
      swallowClick.current = true;
      window.setTimeout(() => (swallowClick.current = false), 0);
      setDrag(null);
      const over = target(e.clientX, e.clientY);
      if (over === null) return;
      const group = over === drop("top") ? null : Number(over.slice(list.length));
      if (group !== (p.item.groupId ?? null)) void setGroup(p.item.id, smart, group);
    };
    const onCancel = () => {
      press.current = null;
      setDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  });
  const row = (item: T) => (
    <div
      key={item.id}
      onPointerDown={(e) => {
        if (e.button === 0) press.current = { item, x: e.clientX, y: e.clientY, moved: false };
      }}
      onClickCapture={(e) => {
        if (swallowClick.current) e.stopPropagation();
      }}
    >
      {renderItem(item)}
    </div>
  );

  const loose = items.filter((i) => i.groupId == null || !groups.some((g) => g.id === i.groupId));
  return (
    <div data-group-drop={drop("top")} className={drag?.over === drop("top") ? "rounded-sm bg-hover/60" : undefined}>
      {groups.map((g) => {
        const inside = items.filter((i) => i.groupId === g.id);
        const open = !closed.has(g.id);
        return (
          <div key={g.id} data-group-drop={drop(g.id)}>
            <div className={`group/grp relative flex items-center rounded-sm ${drag?.over === drop(g.id) ? "bg-hover" : ""}`}>
              <button
                onClick={() =>
                  setClosed((c) => {
                    const n = new Set(c);
                    if (n.has(g.id)) n.delete(g.id);
                    else n.add(g.id);
                    return n;
                  })
                }
                className="facet-row min-w-0 flex-1 group-hover/grp:bg-hover group-hover/grp:text-ink"
                aria-expanded={open}
                title={smart ? t("filters.group.dropViews") : t("filters.group.dropCollections")}
              >
                <Icon name="chevron" size={12} className={`shrink-0 text-faint transition-transform ${open ? "" : "-rotate-90"}`} />
                <Icon name="folder" size={13} className="shrink-0 text-faint" />
                <span className="truncate">{g.name}</span>
                <span className="ml-auto shrink-0 text-label tabular-nums text-faint group-hover/grp:invisible">
                  {formatNumber(inside.length)}
                </span>
              </button>
              {/* Over the count while hovered, as on a collection's row, so
                  the counts down the list line up. */}
              <div className="absolute inset-y-0 right-0 flex items-center rounded-r-sm bg-hover pl-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/grp:opacity-100">
              <button
                onClick={() =>
                  void prompt({ title: t("filters.group.rename"), defaultValue: g.name, confirmLabel: t("common.rename") }).then(
                    (name) => name && name.trim() !== g.name && void renameGroup(g.id, name),
                  )
                }
                className="px-1 text-faint hover:text-ink"
                title={t("filters.group.rename")}
                aria-label={t("filters.group.renameAria", { name: g.name })}
              >
                <Icon name="pencil" size={12} />
              </button>
              <button
                onClick={() =>
                  void confirm({
                    title: t("filters.group.deleteTitle", { name: g.name }),
                    message: t("filters.group.deleteMessage"),
                    confirmLabel: t("filters.group.delete"),
                    danger: true,
                  }).then((ok) => ok && void deleteGroup(g.id))
                }
                className="px-1.5 text-faint hover:text-danger"
                title={t("filters.group.delete")}
                aria-label={t("filters.group.deleteAria", { name: g.name })}
              >
                <Icon name="close" size={12} />
              </button>
              </div>
            </div>
            {open && inside.length > 0 && <div className="pl-4">{inside.map(row)}</div>}
          </div>
        );
      })}
      {loose.map(row)}
      {drag &&
        createPortal(
          // What is being carried, beside the pointer, out of the rail's
          // transforms (see `KeywordTree`).
          <div
            className="pointer-events-none fixed z-[70] rounded-sm bg-raised px-2 py-0.5 text-caption text-ink shadow-lg"
            style={{ left: drag.x + 12, top: drag.y + 8 }}
          >
            {drag.name}
          </div>,
          document.body,
        )}
    </div>
  );
}
