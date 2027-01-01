// 练习时画面上方的那一行话：现在做什么、按哪个键，做完了说结果。
import { ArrowRight, Check, Play } from "kubai-icons-react/line";
import { useEffect, useRef } from "react";
import { Keys } from "../../../src/ui/Keys";
import type { Phase } from "./state";
import { T } from "./text";

type Scene = { selected: string | null; frame: { held: boolean } | null; capturing: boolean };

export function Talk({
  step,
  phase,
  scene,
  demo,
  single,
  onKey,
  onDemo,
  onPass,
  onNext,
  onBack,
}: {
  step: "find" | "save" | "pin" | "snap";
  phase: Phase;
  scene: Scene;
  demo: boolean;
  single: boolean;
  onKey: () => void;
  onDemo: () => void;
  onPass: () => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const text = T[step];
  const done = phase === "done";
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (done) next.current?.focus({ preventScroll: true });
  }, [done]);
  // 拖过钉图以后焦点不在按钮上，回车照样往下走。
  const onward = useRef(onNext);
  onward.current = onNext;
  useEffect(() => {
    if (!done) return;
    const press = (event: KeyboardEvent) => {
      if (event.key === "Enter" && !event.repeat && document.activeElement?.matches("body, .g-pin")) onward.current();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [done]);
  const key = (name: string, tail: string) => (
    <>
      {text.act}
      {/* 手在数位板上时，点这枚键和按键盘一样。 */}
      <button type="button" className="g-key" onClick={onKey} aria-label={name}>
        <Keys accelerator={name} />
      </button>
      {tail}
    </>
  );
  const line = done
    ? text.doneHint
    : step === "pin"
      ? key("P", T.pin.actTail)
      : step === "snap"
        ? scene.frame && !scene.frame.held
          ? T.snap.confirm
          : scene.capturing
            ? T.snap.drag
            : key("F1", T.snap.actTail)
        : text.act;
  return (
    <section className="g-talk" aria-live="polite">
      <div className="g-talk-text" key={done ? "done" : "todo"}>
        <h1>
          {done && (
            <span className="g-tick">
              <Check size={15} strokeWidth={2.5} trigger="none" />
            </span>
          )}
          {done ? text.done : text.title}
        </h1>
        <p>{line}</p>
      </div>
      <div className="g-talk-acts">
        {done ? (
          <>
            {!single && (
              <button type="button" className="k-btn is-quiet is-lg" onClick={onBack}>
                <span className="k-label">{T.back}</span>
              </button>
            )}
            <button ref={next} type="button" className="k-btn is-primary is-lg" onClick={onNext}>
              <span className="k-label">{single ? T.index.backToIndex : T.next}</span>
              {!single && <ArrowRight size={16} strokeWidth={1.75} trigger="none" aria-hidden="true" />}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="k-btn is-quiet is-lg" onClick={onPass}>
              <span className="k-label">{T.pass}</span>
            </button>
            <button type="button" className="k-btn is-lg" disabled={demo} onClick={onDemo}>
              <Play size={15} strokeWidth={1.75} trigger="none" aria-hidden="true" />
              <span className="k-label">{T.demo}</span>
            </button>
          </>
        )}
      </div>
    </section>
  );
}
