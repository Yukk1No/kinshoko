//! Join byte identities across providers only for the SHA shards the query reads.
//! The order in each result remains provider order followed by newest sequence first.
use super::*;
use std::sync::{Arc, OnceLock};

type Coordinates = Vec<(usize, usize)>;
type Shard = FastMap<String, Coordinates>;

pub(in crate::workspace) struct Sources {
    providers: Vec<Arc<Provider>>,
    shards: Vec<OnceLock<Shard>>,
}

impl Sources {
    pub(in crate::workspace) fn new(providers: &[Arc<Provider>]) -> Self {
        Self {
            providers: providers.to_vec(),
            shards: (0..images::SHA_SHARDS).map(|_| OnceLock::new()).collect(),
        }
    }

    fn shard(&self, shard: usize) -> &Shard {
        self.shards[shard].get_or_init(|| {
            let mut entries = Shard::default();
            for (p, provider) in self.providers.iter().enumerate() {
                for (i, image) in provider.images.sha_rows(shard) {
                    entries
                        .entry(image.sha256.clone())
                        .or_default()
                        .push((p, i));
                }
            }
            entries
        })
    }

    pub(in crate::workspace) fn get(&self, sha: &str) -> Option<&Coordinates> {
        self.shard(images::sha_shard(sha)).get(sha)
    }

    pub(in crate::workspace) fn iter(&self) -> impl Iterator<Item = (&String, &Coordinates)> {
        (0..self.shards.len()).flat_map(|s| self.shard(s).iter())
    }
}

impl std::ops::Index<&str> for Sources {
    type Output = Coordinates;
    fn index(&self, sha: &str) -> &Self::Output {
        self.get(sha).expect("known inventory identity")
    }
}
