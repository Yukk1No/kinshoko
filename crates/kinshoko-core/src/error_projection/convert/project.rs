// Common wire projections. Domain-specific conversions stay ordinary match arms.
// The generated match is exhaustive, so a new domain failure requires a decision.
macro_rules! project_error {
    ($domain:ident as $e:ident {
        $(unit { $($unit:ident => $unit_code:ident),+ $(,)? })?
        $(detail { $($detail:ident => $detail_code:ident),+ $(,)? })?
        $(cause { $($cause:ident => $cause_code:ident),+ $(,)? })?
        $(map { $($pat:pat => $result:expr),+ $(,)? })?
    }) => {
        impl From<$domain> for ErrorKind {
            fn from(error: $domain) -> Self {
                use $domain as $e;
                match error {
                    $($($e::$unit => Self::$unit_code,)+)?
                    $($($e::$detail(value) => Self::$detail_code { detail: value.to_string() },)+)?
                    $($($e::$cause(value) => Self::$cause_code { cause: Box::new(value.into()) },)+)?
                    $($($pat => $result,)+)?
                }
            }
        }
    };
}
