// 仿画的 Windows 11 原生菜单：云端截不到真的。只用来对照，尺寸与字体是照记忆画的近似值。
export type NativeItem = { id: string; label: string; keys?: string; disabled?: boolean } | "sep";

export function NativeMenu({ items, x, y, act }: { items: NativeItem[]; x: number; y: number; act: (id: string) => void }) {
  return (
    <div className="nm" style={{ left: x, top: y }} role="menu" tabIndex={-1} onContextMenu={(e) => e.preventDefault()}>
      {items.map((item, i) =>
        item === "sep" ? (
          <hr key={i} />
        ) : (
          <button key={item.id} type="button" role="menuitem" disabled={item.disabled} onClick={() => act(item.id)}>
            <span>{item.label}</span>
            {item.keys && <kbd>{item.keys}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}
