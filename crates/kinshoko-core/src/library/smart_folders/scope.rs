//! Scope edges are independent of placement. Resolve once per snapshot, iteratively.
use super::{ACTIVE, Connection, Error};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub enum SmartFolderScope {
    Library,
    Folder { id: String },
    SmartFolder { id: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum SmartFolderBase {
    Library,
    Folder { id: String },
    Unavailable,
}

use SmartFolderBase as Base;
use SmartFolderScope as Scope;

impl Scope {
    pub(super) fn from_columns(
        folder: Option<String>,
        smart: Option<String>,
    ) -> rusqlite::Result<Self> {
        match (folder, smart) {
            (None, None) => Ok(Self::Library),
            (Some(id), None) => Ok(Self::Folder { id }),
            (None, Some(id)) => Ok(Self::SmartFolder { id }),
            _ => Err(rusqlite::Error::InvalidQuery),
        }
    }

    pub(in crate::library) fn columns(&self) -> (Option<&str>, Option<&str>) {
        match self {
            Self::Library => (None, None),
            Self::Folder { id } => (Some(id), None),
            Self::SmartFolder { id } => (None, Some(id)),
        }
    }
}

// Check placement upwards only for nodes reached through scope edges. UNION
// bounds both walks even if a database contains placement or scope cycles.
pub(super) const ACTIVE_CHAIN: &str = "WITH RECURSIVE visible AS NOT MATERIALIZED (
    SELECT s.id,s.scope_smart_id FROM smart_folder s
    WHERE s.deleted_at IS NULL AND EXISTS (
        WITH RECURSIVE placement(id,parent_id,folder_id) AS (
            SELECT s.id,s.parent_id,s.folder_id
            UNION
            SELECT p.id,p.parent_id,p.folder_id FROM placement c
            JOIN smart_folder p ON p.id=c.parent_id WHERE p.deleted_at IS NULL
        )
        SELECT 1 FROM placement WHERE parent_id IS NULL
          AND (folder_id IS NULL OR EXISTS (SELECT 1 FROM folder WHERE id=placement.folder_id))
    )
), active(id,scope_smart_id) AS (
    SELECT id,scope_smart_id FROM visible WHERE id=?1
    UNION
    SELECT v.id,v.scope_smart_id FROM active a JOIN visible v ON v.id=a.scope_smart_id
)";

pub(crate) struct ScopePlans {
    edges: HashMap<String, Scope>,
    bases: HashMap<String, Base>,
    folders: HashSet<String>,
}

impl ScopePlans {
    pub(in crate::library) fn read(db: &Connection) -> Result<Self, Error> {
        let folders = db
            .prepare("SELECT id FROM folder")?
            .query_map([], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        let sql = format!(
            "{ACTIVE} SELECT f.id,scope_folder_id,scope_smart_id
            FROM smart_folder f JOIN active a ON a.id=f.id"
        );
        let edges = db
            .prepare(&sql)?
            .query_map([], |r| {
                let scope = Scope::from_columns(r.get(1)?, r.get(2)?)?;
                Ok((r.get(0)?, scope))
            })?
            .collect::<Result<_, _>>()?;
        Ok(Self::new(edges, folders))
    }

    pub(super) fn new(edges: HashMap<String, Scope>, folders: HashSet<String>) -> Self {
        let mut plans = Self {
            edges,
            bases: HashMap::new(),
            folders,
        };
        for start in plans.edges.keys() {
            let mut at = start;
            let mut path = Vec::new();
            let base = loop {
                if let Some(base) = plans.bases.get(at) {
                    break base.clone();
                }
                // A revisit before the path is filled means a corrupt cycle.
                plans.bases.insert(at.clone(), Base::Unavailable);
                path.push(at);
                match plans.edges.get(at) {
                    Some(Scope::Library) => break Base::Library,
                    Some(Scope::Folder { id }) if plans.folders.contains(id) => {
                        break Base::Folder { id: id.clone() };
                    }
                    Some(Scope::SmartFolder { id }) if plans.edges.contains_key(id) => at = id,
                    _ => break Base::Unavailable,
                }
            };
            for id in path {
                plans.bases.insert(id.clone(), base.clone());
            }
        }
        plans
    }

    pub(super) fn folders(&self) -> &HashSet<String> {
        &self.folders
    }

    pub(in crate::library) fn scope(&self, id: &str) -> &Scope {
        &self.edges[id]
    }
    pub(crate) fn base(&self, id: &str) -> &Base {
        &self.bases[id]
    }

    /// Add the ordinary subtree once, at the terminal node. A broken chain
    /// contributes a positive empty disjunction, never an unrestricted query.
    pub(crate) fn restriction(&self, id: &str) -> Option<crate::search::ConditionInput> {
        use crate::search::{ConditionInput, TermInput};
        let any = match (self.base(id), self.scope(id)) {
            (Base::Unavailable, _) => vec![],
            (_, Scope::Folder { id }) => vec![TermInput::Folder { id: id.clone() }],
            _ => return None,
        };
        Some(ConditionInput { any, negate: false })
    }

    pub(crate) fn chain<'a>(&'a self, id: &'a str) -> Result<Vec<&'a str>, Error> {
        if !self.edges.contains_key(id) {
            return Err(Error::UnknownSmartFolder);
        }
        let mut path = vec![id];
        if self.base(id) != &Base::Unavailable {
            let mut at = id;
            while let Scope::SmartFolder { id } = self.scope(at) {
                path.push(id);
                at = id;
            }
            path.reverse();
        }
        Ok(path)
    }

    pub(in crate::library) fn validate(&self, id: &str, scope: &Scope) -> Result<(), Error> {
        match scope {
            Scope::Folder { id } if !self.folders.contains(id) => Err(Error::UnknownFolder),
            Scope::SmartFolder { id: target } => {
                if target == id || self.chain(target)?.contains(&id) {
                    return Err(Error::SmartFolderScopeCycle);
                }
                if self.base(target) == &Base::Unavailable {
                    return Err(Error::UnknownSmartFolder);
                }
                Ok(())
            }
            _ => Ok(()),
        }
    }
}
