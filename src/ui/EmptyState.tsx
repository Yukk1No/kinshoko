import type { ReactNode } from "react";

type Props = {
  title: ReactNode;
  as?: "div" | "li";
  role?: "status";
  className?: string;
} & (
  | { size: "page"; icon: ReactNode; hint?: ReactNode; actions?: ReactNode; headingAs?: "h1" | "h2"; spaced?: never }
  | { size: "list"; icon?: never; hint?: never; actions?: never; headingAs?: never; spaced?: boolean }
);

/**
 * 空状态只从这里画（design/ui-system/visual-and-motion.md「空状态」）。`page` 占满一块工作面，`list` 是名单、面板里的一行；
 * `spaced` 给不靠 gap 排版的地方留 8 px 段前间距。
 */
export function EmptyState({ as: Root = "div", className = "", role, title, ...props }: Props) {
  if (props.size === "list") {
    return (
      <Root className={`k-empty is-list${props.spaced ? " is-spaced" : ""} ${className}`.trim()} role={role}>
        {title}
      </Root>
    );
  }
  const Heading = props.headingAs ?? "h2";
  return (
    <Root className={`k-empty is-page ${className}`.trim()} role={role}>
      <span className="k-empty-icon" aria-hidden="true">
        {props.icon}
      </span>
      <Heading className="k-title">{title}</Heading>
      {props.hint && props.hint !== title && <p className="k-empty-hint">{props.hint}</p>}
      {props.actions && <div className="k-empty-actions">{props.actions}</div>}
    </Root>
  );
}
