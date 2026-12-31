//! Two explicit operations. Only user text leaves during understanding.
//! Workspace names are local binding data or exclusions, never prompt context.
use super::*;
use crate::{
    VisibilityPermit, WorkspaceSession,
    error_projection::Failure,
    library::{ContentRating, FolderNode},
    search::{ConditionInput, SearchInput, TermInput, fold},
    session::Grant,
    tag_catalog::CatalogTag,
    workspace::WorkspaceQuery,
};
use std::{
    collections::HashSet,
    io,
    sync::atomic::{AtomicBool, Ordering},
};

// Bound the entire encoded Decisions input (including questions and escaping).
// Byte length conservatively bounds byte-level tokenizer input without needing
// a model-specific tokenizer or transmitting anything to count tokens.
struct Bounded<'a, T>(&'a T);
impl<T: Transport> Transport for Bounded<'_, T> {
    fn post(&self, wire: &Wire, call: &Call) -> Result<Response, Error> {
        if wire.payload().len() > 8192 {
            return Err(Error::TooLarge);
        }
        self.0.post(wire, call)
    }
}

pub struct SearchSession<'a, T> {
    workspace: &'a WorkspaceSession,
    vault: &'a Vault,
    revision: u64,
    transport: &'a T,
    cancel: &'a AtomicBool,
}

pub struct Draft {
    query: String,
    grant: Grant,
    pub search: SearchDraft,
    pub failure: Option<Failure>,
}

pub struct Results {
    /// Stable workspace card keys in display order.
    pub ids: Vec<String>,
    pub status: Option<RankStatus>,
}

struct Context {
    grant: Grant,
    revision: String,
    tags: Vec<CatalogTag>,
    private: Vec<String>,
    complete: bool,
}

fn exclude_folders(nodes: &[FolderNode], private: &mut Vec<String>) {
    for node in nodes {
        private.push(node.name.clone());
        exclude_folders(&node.children, private);
    }
}

fn names(tag: &CatalogTag) -> impl Iterator<Item = &str> {
    tag.names
        .iter()
        .chain(&tag.source_names)
        .map(|n| n.name.as_str())
        .chain(tag.aliases.iter().map(|a| a.name.as_str()))
}

impl Context {
    fn read(session: &WorkspaceSession) -> Result<Self, Error> {
        let grant = session.grant();
        let safe = grant.on();
        session
            .with_workspace_resources(|w, d, c| {
                let dirs = w.directories(d, c, safe)?;
                let mut private = vec![];
                for provider in dirs.providers {
                    private.push(provider.registration.library.name);
                    if let Some(sidebar) = provider.sidebar {
                        exclude_folders(&sidebar.folders, &mut private);
                    }
                }
                let tags = w.inspect_catalog(d, c, safe)?.catalog.tags;
                // Even a typed query must not quote a sealed-only name.
                if safe {
                    let visible: HashSet<_> = tags.iter().flat_map(names).collect();
                    for tag in w.inspect_catalog(d, c, false)?.catalog.tags {
                        private.extend(
                            names(&tag)
                                .filter(|n| !visible.contains(n))
                                .map(str::to_owned),
                        );
                    }
                }
                Ok(Self {
                    grant,
                    revision: dirs.status.revision,
                    tags,
                    private,
                    complete: dirs
                        .status
                        .libraries
                        .iter()
                        .all(|l| l.unavailable.is_none()),
                })
            })
            .map_err(|_| Error::Conflict)
    }

    fn exclusions(&self) -> Vec<&str> {
        self.private.iter().map(String::as_str).collect()
    }

    fn bind(
        &self,
        session: &WorkspaceSession,
        intent: IntentV1,
        query: &str,
    ) -> Result<SearchDraft, Error> {
        intent.validate(query)?;
        let wanted: HashSet<_> = intent
            .groups
            .iter()
            .flat_map(|g| &g.any)
            .map(|t| fold(t.name.trim()))
            .collect();
        // Catalog inspection includes unused definitions. Prove a live General
        // match for each possible binding, including ambiguous aliases.
        let tags = session
            .with_workspace_resources(|w, d, c| {
                let mut tags = vec![];
                for tag in &self.tags {
                    if !names(tag).any(|n| wanted.contains(&fold(n))) {
                        continue;
                    }
                    let input = SearchInput {
                        exact: true,
                        conditions: [
                            TermInput::Tag {
                                id: tag.id.clone(),
                                dismissed: vec![],
                            },
                            TermInput::Rating {
                                ratings: vec![ContentRating::General],
                            },
                        ]
                        .map(|term| ConditionInput {
                            any: vec![term],
                            negate: false,
                        })
                        .into(),
                    };
                    let safe = self.grant.on();
                    let conditions =
                        w.resolve(d, c, &input, "en", safe, session.search().builtin_approx())?;
                    if conditions.conditions.len() != 2 {
                        continue;
                    }
                    let q = WorkspaceQuery {
                        conditions,
                        limit: 1,
                        ..Default::default()
                    };
                    let pending = w.browse_rows(d, c, &q, safe)?;
                    if w.confirm(d, c, pending)?.total > 0 {
                        tags.push(ScopedTag {
                            id: &tag.id,
                            namespace: tag.namespace,
                            names: names(tag).collect(),
                            visible: true,
                            rating: Some(ContentRating::General),
                        });
                    }
                }
                Ok(tags)
            })
            .map_err(|_| Error::Conflict)?;
        intent.draft(query, &tags)
    }
}

struct Gate<'a> {
    session: &'a WorkspaceSession,
    context: &'a Context,
    cancel: &'a AtomicBool,
}
impl Gate<'_> {
    fn current(&self) -> Result<(), Error> {
        VisibilityPermit::commit_grant(
            self.session,
            &self.context.grant,
            |_| Error::Expired,
            |_| self.recheck(),
        )
    }
    fn recheck(&self) -> Result<(), Error> {
        let status = self
            .session
            .with_workspace_resources(|w, d, c| w.status(d, c, self.context.grant.on()))
            .map_err(|_| Error::Conflict)?;
        if status.revision != self.context.revision {
            return Err(Error::Conflict);
        }
        Ok(())
    }
}
impl Permit for Gate<'_> {
    fn check(&self) -> Result<(), Error> {
        if self.cancel.load(Ordering::Acquire) {
            return Err(Error::Cancelled);
        }
        if !self.session.is_grant_current(&self.context.grant) {
            return Err(Error::Expired);
        }
        Ok(())
    }
    fn commit(
        &self,
        write: &mut dyn FnMut() -> io::Result<usize>,
    ) -> Result<io::Result<usize>, Error> {
        VisibilityPermit::commit_grant(
            self.session,
            &self.context.grant,
            |_| Error::Expired,
            |_| {
                self.recheck()?;
                self.check()?;
                Ok(write())
            },
        )
    }
}

// Keep source slices intact, including punctuation and non-ASCII whitespace.
fn split_conjunctions(text: &str, has_conditions: bool) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    for (i, _) in text.match_indices(['a', 'A']) {
        let end = i + "and".len();
        if (has_conditions || (i != 0 && end != text.len()))
            && (i == 0 || text[..i].ends_with(char::is_whitespace))
            && text
                .get(i..end)
                .is_some_and(|s| s.eq_ignore_ascii_case("and"))
            && (end == text.len() || text[end..].starts_with(char::is_whitespace))
        {
            parts.push(text[start..i].trim());
            start = end;
        }
    }
    parts.push(text[start..].trim());
    parts
}

// Keep unknown phrases editable. Never broaden a failed parse to "all".
fn local(query: &str) -> Result<IntentV1, Error> {
    let mut intent = IntentV1 {
        version: 1,
        groups: vec![],
        colors: None,
        frame: None,
        orientation: None,
        unresolved: vec![],
    };
    let text = query.trim();
    let draft = crate::library::Library::parse_filter_draft(text);
    // Keep the original clause editable when IntentV1 cannot represent it.
    for condition in &draft.conditions {
        let Some(shape) = condition.orientation() else {
            intent.unresolved = vec![text.into()];
            continue;
        };
        let frame: Frame = serde_json::from_value(json!(shape)).map_err(|_| Error::InvalidReply)?;
        if intent.orientation.is_some_and(|prior| prior != frame) {
            intent.unresolved = vec![text.into()];
        } else {
            intent.orientation = Some(frame);
        }
    }
    let clauses = split_conjunctions(text, !draft.conditions.is_empty());
    let parts = if draft.conditions.is_empty() {
        // Preserve exact multi-word tag names in legacy local searches.
        clauses
    } else {
        if clauses.iter().any(|part| part.is_empty()) {
            intent.unresolved = vec![text.into()];
            return Ok(intent);
        }
        // Recover literal tag phrases from adjacent keywords. A condition,
        // punctuation or an explicit conjunction separates two phrases.
        let mut phrases: Vec<&str> = Vec::new();
        let mut end = 0;
        for (index, word) in draft.keywords.iter().enumerate() {
            if word.eq_ignore_ascii_case("and") {
                continue;
            }
            // A keyword such as "land" can also occur inside "landscape".
            let rest = &text[end..];
            // A tag may overlap the end of a longer condition. match_indices
            // skips overlapping occurrences, so consider every character start.
            let last = rest.rfind(word).ok_or(Error::InvalidReply)?;
            let offset = rest
                .char_indices()
                .find(|(i, _)| {
                    if !rest[*i..].starts_with(word) {
                        return false;
                    }
                    let ascii_word = |c: char| c.is_ascii_alphanumeric() || c == '_';
                    let boundary = |left: &str, right: &str| {
                        !left.ends_with(ascii_word) || !right.starts_with(ascii_word)
                    };
                    let after = &rest[*i + word.len()..];
                    if !boundary(&rest[..*i], word) || !boundary(word, after) {
                        return false;
                    }
                    if *i == last {
                        return true;
                    }
                    let mut masked = text.to_owned();
                    let start = end + i;
                    masked.replace_range(start..start + word.len(), ",");
                    // A shorter synonym can still produce the same orientation.
                    // Only the intended keyword should disappear.
                    let parsed = crate::library::Library::parse_filter_draft(&masked);
                    parsed.conditions == draft.conditions
                        && parsed.keywords.iter().eq(draft.keywords[..index]
                            .iter()
                            .chain(&draft.keywords[index + 1..]))
                })
                .map(|(i, _)| i)
                .ok_or(Error::InvalidReply)?;
            let start = end + offset;
            let next = start + word.len();
            if text[end..start].trim().is_empty()
                && let Some(last) = phrases.last_mut()
            {
                *last = &text[end - last.len()..next];
            } else {
                phrases.push(&text[start..next]);
            }
            end = next;
        }
        phrases
    };
    if parts.len() <= 12
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.chars().count() <= 64)
    {
        for text in parts {
            intent.groups.push(Group {
                op: Operation::Must,
                quote: text.into(),
                any: vec![Term {
                    ns: Namespace::General,
                    name: text.into(),
                }],
            });
        }
    } else {
        intent.unresolved = vec![text.into()];
    }
    Ok(intent)
}

impl<'a, T: Transport> SearchSession<'a, T> {
    pub fn new(
        workspace: &'a WorkspaceSession,
        vault: &'a Vault,
        revision: u64,
        transport: &'a T,
        cancel: &'a AtomicBool,
    ) -> Self {
        Self {
            workspace,
            vault,
            revision,
            transport,
            cancel,
        }
    }

    fn gate<'b>(&'b self, context: &'b Context) -> Gate<'b> {
        Gate {
            session: self.workspace,
            context,
            cancel: self.cancel,
        }
    }

    pub fn draft(&self, query: &str) -> Result<Draft, Error> {
        if query.trim().is_empty() || query.chars().count() > 512 || !clean(query) {
            return Err(Error::Privacy);
        }
        let context = Context::read(self.workspace)?;
        let gate = self.gate(&context);
        let reply = Request::understand(query, &context.exclusions()).and_then(|request| {
            self.vault
                .submit(self.revision, request, self.transport, &gate)
        });
        let (intent, failure) = match reply {
            Ok(Reply::Draft(intent)) => (intent, None),
            Ok(_) => return Err(Error::InvalidReply),
            Err(e) => (local(query)?, Some(Failure::project(e))),
        };
        let search = context.bind(self.workspace, intent, query)?;
        gate.current()?;
        Ok(Draft {
            query: query.into(),
            grant: context.grant,
            search,
            failure,
        })
    }

    /// Rebind the edited intent. Never trust caller-modified resolved IDs.
    /// An invalidated snapshot fails the operation. Only provider failures
    /// on a current snapshot can safely return the local order.
    pub fn execute(&self, draft: &Draft, rerank: bool) -> Result<Results, Error> {
        let context = Context::read(self.workspace)?;
        if draft.grant != context.grant {
            return Err(Error::Expired);
        }
        let gate = self.gate(&context);
        draft.search.intent.validate(&draft.query)?;
        let intent = serde_json::to_value(&draft.search.intent).map_err(|_| Error::InvalidReply)?;
        let bound = context.bind(
            self.workspace,
            serde_json::from_value(intent).map_err(|_| Error::InvalidReply)?,
            &draft.query,
        )?;
        let (ids, candidates) = self.rows(&context, &bound, rerank)?;
        let mut result = Results { ids, status: None };
        if rerank {
            let ranking = match Rerank::prepare(
                self.revision,
                &draft.query,
                &context.exclusions(),
                Task::Predicate,
                &candidates,
            ) {
                Ok(plan) => plan.submit(self.vault, &Bounded(self.transport), &gate),
                Err(local) => local,
            };
            if let Err(e) = gate.check() {
                result.status = Some(RankStatus::Local(Failure::project(e)));
            } else {
                let original = result.ids[..ranking.order.len()].to_vec();
                for (to, from) in ranking.order.into_iter().enumerate() {
                    result.ids[to].clone_from(&original[from]);
                }
                result.status = Some(ranking.status);
            }
        }
        gate.current()?;
        Ok(result)
    }

    fn rows(
        &self,
        ctx: &Context,
        bound: &SearchDraft,
        rank: bool,
    ) -> Result<(Vec<String>, Vec<Candidate>), Error> {
        let safe = ctx.grant.on();
        let shape = bound.intent.shape().map(Frame::filter).transpose()?;
        let input = bound.input.as_ref().ok_or(Error::InvalidReply)?;
        self.workspace
            .with_workspace_resources(|w, d, c| {
                let tree = w.resolve(
                    d,
                    c,
                    input,
                    "en",
                    safe,
                    self.workspace.search().builtin_approx(),
                )?;
                let Ok(conditions) = bound.resolve(|_| tree) else {
                    return Ok(Err(Error::Conflict));
                };
                let query = WorkspaceQuery {
                    conditions,
                    colors: bound.intent.colors.as_ref().map(Colors::filter),
                    limit: 200,
                    ..Default::default()
                };
                let mut ids = vec![];
                let mut candidates = vec![];
                let mut cards = w.select_all(d, c, &query, safe)?;
                if !bound.prefer.is_empty() {
                    let mut scores = std::collections::HashMap::new();
                    for condition in &bound.prefer {
                        let preference = SearchInput {
                            exact: true,
                            conditions: vec![condition.clone()],
                        };
                        let tree = w.resolve(
                            d,
                            c,
                            &preference,
                            "en",
                            safe,
                            self.workspace.search().builtin_approx(),
                        )?;
                        if tree.conditions.len() != 1 {
                            return Ok(Err(Error::Conflict));
                        }
                        let mut preferred = query.clone();
                        preferred.conditions.conditions.extend(tree.conditions);
                        for hit in w.select_all(d, c, &preferred, safe)? {
                            *scores.entry(hit.id).or_insert(0usize) += 1;
                        }
                    }
                    cards.sort_by_key(|card| {
                        std::cmp::Reverse(scores.get(&card.id).copied().unwrap_or_default())
                    });
                }
                for card in cards {
                    if shape
                        .as_ref()
                        .is_some_and(|matches| !matches(card.width, card.height))
                    {
                        continue;
                    }
                    if rank && candidates.len() < 24 {
                        let mut sources = vec![];
                        for source in &card.sources {
                            sources.push(if source.deleted {
                                Source::Deleted
                            } else if source.unavailable.is_some() {
                                Source::Offline
                            } else if !card.adult
                                && w.image_detail(
                                    d,
                                    c,
                                    self.workspace.safe_mode(),
                                    &source.library_id,
                                    &source.image_id,
                                )
                                .ok()
                                .and_then(|detail| detail.rating.effective)
                                    == Some(ContentRating::General)
                            {
                                Source::OnlineGeneral
                            } else {
                                Source::Unknown
                            });
                        }
                        candidates.push(Candidate {
                            visible: !card.adult,
                            complete: ctx.complete,
                            sources,
                            matched_public_tags: vec![],
                            ready_colors: vec![],
                            frame: [Frame::Square, Frame::Portrait, Frame::Landscape]
                                .into_iter()
                                .find(|f| f.matches(card.width, card.height)),
                        });
                    }
                    ids.push(card.id);
                }
                Ok(Ok((ids, candidates)))
            })
            .map_err(|_| Error::Conflict)?
    }
}

#[cfg(test)]
#[path = "../../tests/v14_byok_search_integration.rs"]
mod matrix;

#[cfg(test)]
#[path = "../../tests/v14_nl_orientation_fusion.rs"]
mod fusion;
