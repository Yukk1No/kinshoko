use super::*;
use serde::{Deserialize, Serialize};

// Required nullable fields are checked before conversion (Option accepts absent fields).
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IntentV1 {
    pub version: u8,
    pub groups: Vec<Group>,
    pub colors: Option<Colors>,
    pub frame: Option<Aspect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orientation: Option<Frame>,
    pub unresolved: Vec<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
    pub op: Operation,
    pub quote: String,
    pub any: Vec<Term>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Operation {
    Must,
    Exclude,
    Prefer,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Term {
    pub ns: Namespace,
    pub name: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Namespace {
    General,
    Artist,
    Character,
    Work,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Colors {
    pub all: Vec<[u8; 3]>,
    pub any: Vec<[u8; 3]>,
    pub tolerance: Tolerance,
    pub quote: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tolerance {
    Tight,
    Medium,
    Broad,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Aspect {
    pub value: Frame,
    pub quote: String,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Frame {
    Portrait,
    Landscape,
    Square,
}

fn object(props: Value) -> Value {
    json!({"type":"object","additionalProperties":false,"required":props.as_object().unwrap().keys().collect::<Vec<_>>(),"properties":props})
}
fn array(item: Value, min: usize, max: usize) -> Value {
    json!({"type":"array","items":item,"minItems":min,"maxItems":max})
}
pub(super) fn schema() -> Value {
    let quote = json!({"type":"string","minLength":1,"maxLength":512});
    let term = object(
        json!({"ns":{"type":"string","enum":["general","artist","character","work"]},"name":{"type":"string","minLength":1,"maxLength":64}}),
    );
    let group = object(
        json!({"op":{"type":"string","enum":["must","exclude","prefer"]},"quote":quote,"any":array(term,1,4)}),
    );
    let rgb = array(
        array(json!({"type":"integer","minimum":0,"maximum":255}), 3, 3),
        0,
        6,
    );
    let colors = object(
        json!({"all":rgb,"any":rgb,"tolerance":{"type":"string","enum":["tight","medium","broad"]},"quote":quote}),
    );
    let orientation = json!({"type":"string","enum":["portrait","landscape","square"]});
    let frame = object(json!({"value":orientation,"quote":quote}));
    object(
        json!({"version":{"type":"integer","enum":[1]},"groups":array(group,0,12),"colors":{"anyOf":[colors,{"type":"null"}]},"frame":{"anyOf":[frame,{"type":"null"}]},"orientation":{"anyOf":[orientation,{"type":"null"}]},"unresolved":array(quote,0,8)}),
    )
}

impl IntentV1 {
    pub fn parse(query: &str, raw: &str) -> Result<Self, Error> {
        let v = unique(raw.as_bytes())?;
        // Serde also accepts positional structs and externally tagged unit
        // variants. Require the object and string forms advertised by schema().
        for group in v["groups"].as_array().ok_or(Error::InvalidReply)? {
            ensure(group["op"].is_string())?;
            for term in group["any"].as_array().ok_or(Error::InvalidReply)? {
                ensure(term["ns"].is_string())?;
            }
        }
        for (field, variant) in [("colors", "tolerance"), ("frame", "value")] {
            let value = v.get(field).ok_or(Error::InvalidReply)?;
            ensure(value.is_null() || value[variant].is_string())?;
        }
        ensure(v["orientation"].is_null() || v["orientation"].is_string())?;
        let intent: Self = serde_json::from_value(v).map_err(|_| Error::InvalidReply)?;
        intent.validate(query)?;
        Ok(intent)
    }

    pub(super) fn validate(&self, query: &str) -> Result<(), Error> {
        let cited = |s: &str| {
            !s.trim().is_empty()
                && s.chars().count() <= 512
                && !s.chars().any(char::is_control)
                && query.contains(s)
        };
        ensure(
            self.version == 1
                && self.groups.len() <= 12
                && self.groups.iter().map(|g| g.any.len()).sum::<usize>() <= 24
                && self.unresolved.len() <= 8
                && self.unresolved.iter().all(|s| cited(s)),
        )?;
        for g in &self.groups {
            ensure(cited(&g.quote) && (1..=4).contains(&g.any.len()))?;
            for t in &g.any {
                ensure(
                    !t.name.trim().is_empty() && t.name.chars().count() <= 64 && clean(&t.name),
                )?;
            }
        }
        if let Some(c) = &self.colors {
            ensure(cited(&c.quote) && (1..=6).contains(&(c.all.len() + c.any.len())))?;
        }
        if let Some(f) = &self.frame {
            ensure(cited(&f.quote) && self.orientation.is_none_or(|shape| shape == f.value))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enum_fields_follow_string_schema() {
        let valid = json!({
            "version":1,
            "groups":[{"op":"must","quote":"art","any":[{"ns":"general","name":"art"}]}],
            "colors":{"all":[[0,0,0]],"any":[],"tolerance":"tight","quote":"black"},
            "frame":{"value":"portrait","quote":"portrait"},
            "orientation":"portrait",
            "unresolved":[]
        });
        let query = "black portrait art";
        assert!(IntentV1::parse(query, &valid.to_string()).is_ok());
        for path in [
            "/groups/0/op",
            "/groups/0/any/0/ns",
            "/colors/tolerance",
            "/frame/value",
            "/orientation",
        ] {
            let mut invalid = valid.clone();
            let field = invalid.pointer_mut(path).unwrap();
            *field = json!({(field.as_str().unwrap()):null});
            assert!(
                IntentV1::parse(query, &invalid.to_string()).is_err(),
                "{path}"
            );
        }
    }
}
