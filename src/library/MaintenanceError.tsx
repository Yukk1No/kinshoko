function reveal(node: HTMLParagraphElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

/** A long path or library list can put a failed item below the visible part of the dialog. */
export function MaintenanceError({ message }: { message: string }) {
  return (
    <p ref={reveal} role="alert" className="k-error-text">
      {message}
    </p>
  );
}
