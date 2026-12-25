import { useTranslation } from "react-i18next";
import type { SafeModeScope } from "../bindings/SafeModeScope";
import type { TagLabel } from "../bindings/TagLabel";
import { useUiLang } from "../i18n";
import { useBackendMirror, useMirrorErrorReport } from "../ipc/useBackendMirror";
import { TagMarks } from "../search/SearchBox";
import { InspectorDetails, InspectorName, InspectorTags } from "../shell/InspectorDetails";
import { imageSetTagsMirror } from "../state/library";
import { ReadOnlyTag } from "../tags/TagChip";
import { InspectorFit } from "./InspectorFit";
import { PrimaryTags, splitTags } from "./PrimaryTags";
import { SharedTags } from "./SharedTags";

const chip = (tag: TagLabel, primary: boolean) => (
  <ReadOnlyTag
    key={tag.id}
    primary={primary}
    title={primary && tag.namespace === "artist"}
    marks={<TagMarks tag={tag} />}
  >
    {tag.name}
  </ReadOnlyTag>
);

/** 选中收起的图集：全部成员共有的标签，只读。排法同单图；不放图，也没有单图才有的尺寸、来源与备注。 */
export function ImageSetTags({
  libraryId,
  setKey,
  safe,
  safeModeScope,
  onError,
}: {
  libraryId: string;
  setKey: string;
  safe: boolean;
  safeModeScope?: SafeModeScope;
  onError: (error: unknown) => void;
}) {
  const { t } = useTranslation("inspector");
  const lang = useUiLang();
  const key = JSON.stringify([libraryId, setKey, lang, safe, safeModeScope]);
  const { value, error, loading } = useBackendMirror(imageSetTagsMirror, key);
  useMirrorErrorReport(error, onError);
  const { primary, general } = splitTags(value ?? [], (tag) => tag);
  return (
    <InspectorDetails>
      {primary.length > 0 && (
        <InspectorName>
          <PrimaryTags rows={primary} chip={(tag) => chip(tag, true)} />
        </InspectorName>
      )}
      {(loading || value) && (
        <InspectorTags busy={loading} quietTitle>
          <InspectorFit content={value}>
            {value && (
              <SharedTags
                tags={general}
                named={primary.length > 0}
                empty={t("selection.noCommonTags")}
                chip={(tag) => chip(tag, false)}
              />
            )}
          </InspectorFit>
        </InspectorTags>
      )}
    </InspectorDetails>
  );
}
