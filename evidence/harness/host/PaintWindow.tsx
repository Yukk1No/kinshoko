// 画师正在用的绘画软件：不仿哪一家。画布靠右，主窗口开着时也看得到一条；画布上真的能画几笔。
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { Brush, Eraser, Hand, Lasso, Minus, Move, PaintBucket, Pipette, Type } from "kubai-icons-react/line";
import "../../../src/guide/guide.css";
import { Painting } from "../../../src/guide/Painting";
import { useWorld } from "../world/store";
import { setUi, useUi } from "./ui";

const TOOLS = [Move, Lasso, Brush, Eraser, PaintBucket, Pipette, Type, Hand];
const PAINTS = ["#f2c230", "#e0752d", "#9c3b2c", "#5a4656", "#b7c6cc", "#f4efe6"];

export function PaintWindow() {
  const ui = useUi();
  const { guide } = useWorld();
  // 画跟着教程往下画，只是布景；真实的画是画师自己的。
  const stage = Object.values(guide.steps).filter((one) => one !== "Pending").length;
  const board = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [paint, setPaint] = useState(PAINTS[0]);
  useEffect(() => {
    const canvas = board.current!;
    canvas.width = 1400;
    canvas.height = 1400;
  }, []);
  const spot = (event: PointerEvent) => {
    const box = board.current!.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * 1400, y: ((event.clientY - box.top) / box.height) * 1400 };
  };
  const draw = (event: PointerEvent) => {
    if (!last.current) return;
    const pen = board.current!.getContext("2d")!;
    const to = spot(event);
    pen.strokeStyle = paint;
    pen.lineWidth = 16;
    pen.lineCap = "round";
    pen.beginPath();
    pen.moveTo(last.current.x, last.current.y);
    pen.lineTo(to.x, to.y);
    pen.stroke();
    last.current = to;
  };
  return (
    <section
      className="d-paint"
      aria-label="绘画软件"
      data-front={ui.front === "paint" || undefined}
      data-hidden={ui.paint === "minimized" || undefined}
      onPointerDownCapture={() => ui.front !== "paint" && setUi({ front: "paint" })}
    >
      <header>
        <b>练习</b>
        <span>绘画软件</span>
        <i />
        <button type="button" aria-label="最小化绘画软件" onClick={() => setUi({ paint: "minimized", front: "app" })}>
          <Minus size={14} strokeWidth={1.5} trigger="none" />
        </button>
      </header>
      <div className="d-paint-tools" aria-hidden="true">
        {TOOLS.map((Icon, index) => (
          <span key={index} data-on={index === 2 || undefined}>
            <Icon size={16} strokeWidth={1.75} trigger="none" />
          </span>
        ))}
        {PAINTS.map((color) => (
          <button
            key={color}
            type="button"
            tabIndex={-1}
            data-on={color === paint || undefined}
            style={{ background: color }}
            onClick={() => setPaint(color)}
          />
        ))}
      </div>
      <div className="d-paint-board">
        <div className="d-sheet">
          <Painting done={stage} className="d-sheet-art" />
          <canvas
            ref={board}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              last.current = spot(event);
              draw(event);
            }}
            onPointerMove={draw}
            onPointerUp={() => {
              last.current = null;
            }}
          />
        </div>
      </div>
    </section>
  );
}
