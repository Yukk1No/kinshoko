import { Image as ImageIcon } from "kubai-icons-react/line";
import { type HTMLAttributes, type MouseEventHandler, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DirectoryPreview } from "../bindings/DirectoryPreview";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { ArtistIdentity, type Activity } from "./ArtistIdentity";
import type { ArtistHead } from "./ArtistsView";

type Preview = Pick<DirectoryPreview, "workId" | "page" | "url">;

/** 一位画师的近作，最多三扇：第一扇摊开，其余收成竖条，指到哪扇哪扇摊开（artist-directory.css）。 */
function Works({ previews }: { previews: Preview[] }) {
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const works = previews
    .flatMap((work) => {
      const src = broken.has(work.url) ? null : pixivImageSrc(work.url);
      return src ? [{ ...work, src }] : [];
    })
    .slice(0, 3);
  return (
    <span className="pw-dir-works" data-count={works.length} aria-hidden="true">
      {works.map((work) => (
        <img
          key={`${work.workId}:${work.page}:${work.url}`}
          src={work.src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setBroken((urls) => new Set(urls).add(work.url))}
        />
      ))}
      {works.length === 0 &&
        [0, 1, 2].map((panel) => (
          <span key={panel} className="pw-dir-blank">
            {panel === 0 && <ImageIcon size={16} strokeWidth={1.75} trigger="none" />}
          </span>
        ))}
    </span>
  );
}

export function ArtistCard({
  artist,
  activity,
  previews,
  mode,
  now,
  note,
  onOpen,
  option,
  children,
}: {
  artist: ArtistHead;
  activity: Activity;
  previews: Preview[];
  mode: "grid" | "list";
  now: number;
  /** 接在近况后面的一小段。 */
  note?: ReactNode;
  onOpen: MouseEventHandler<HTMLButtonElement>;
  option?: HTMLAttributes<HTMLElement> & {
    "data-user-id": string;
    "data-selected"?: boolean;
    "data-selecting"?: boolean;
  };
  children: ReactNode;
}) {
  const { t } = useTranslation("subscriptions");
  return (
    <article
      {...option}
      className={`pw-dir-card ${activity.subscription ? "is-subscribed" : "is-quiet"}`}
      data-mode={mode}
    >
      <button
        type="button"
        className="pw-dir-open"
        aria-label={t("browse.viewWorksOf", { name: artist.name })}
        onClick={onOpen}
      >
        <Works previews={previews} />
      </button>
      <ArtistIdentity
        artist={artist}
        activity={activity}
        now={now}
        size={mode === "list" ? "list" : "card"}
        note={note}
        title={
          <button type="button" className="pw-dir-name k-name" title={artist.name} onClick={onOpen}>
            {artist.name}
          </button>
        }
      />
      <div className="pw-dir-foot">{children}</div>
    </article>
  );
}
