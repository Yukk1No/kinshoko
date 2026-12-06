// Common wire projections. Domain-specific conversions stay ordinary match arms.
// The generated match is exhaustive, so a new domain failure requires a decision.
macro_rules! project_error {
    ($domain:ident as $e:ident {
        $(unit { $($unit:ident => $unit_code:ident),+ $(,)? })?
        $(detail { $($detail:ident => $detail_code:ident),+ $(,)? })?
        $(cause { $($cause:ident => $cause_code:ident),+ $(,)? })?
        $(boxed_cause { $($boxed_cause:ident => $boxed_cause_code:ident),+ $(,)? })?
        $(path { $($path:ident => $path_code:ident),+ $(,)? })?
        $(field { $($field:ident : $field_variant:ident => $field_code:ident),+ $(,)? })?
        $(fields { $($fields_variant:ident => $fields_code:ident { $($fields:ident),+ $(,)? }),+ $(,)? })?
        $(forward { $($forward:ident),+ $(,)? })?
        $(map { $($pat:pat => $result:expr),+ $(,)? })?
    }) => {
        impl From<$domain> for ErrorKind {
            fn from(error: $domain) -> Self {
                use $domain as $e;
                match error {
                    $($($e::$unit => Self::$unit_code,)+)?
                    $($($e::$detail(value) => Self::$detail_code { detail: value.to_string() },)+)?
                    $($($e::$cause(value) => Self::$cause_code { cause: Box::new(value.into()) },)+)?
                    $($($e::$boxed_cause(value) => Self::$boxed_cause_code { cause: Box::new((*value).into()) },)+)?
                    $($($e::$path(value) => Self::$path_code { path: path(&value) },)+)?
                    $($($e::$field_variant(value) => Self::$field_code { $field: value },)+)?
                    $($($e::$fields_variant { $($fields),+ } => Self::$fields_code { $($fields),+ },)+)?
                    $($($e::$forward(error) => error.into(),)+)?
                    $($($pat => $result,)+)?
                }
            }
        }
    };
}
