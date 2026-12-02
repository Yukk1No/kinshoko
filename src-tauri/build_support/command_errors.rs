use syn::visit::{self, Visit};
use syn::{GenericArgument, Ident, ItemFn, PathArguments, ReturnType, Type};

/// Inspect the command's written signature. Fallible commands spell their Result explicitly.
pub fn check(function: &ItemFn) -> syn::Result<()> {
    if let ReturnType::Type(_, ty) = &function.sig.output {
        check_return_type(ty)?;
    }
    if let Some(ident) = forbidden_identifier(function, &["InvokeError"]) {
        return Err(syn::Error::new_spanned(
            ident,
            "use CommandError for IPC rejections",
        ));
    }
    Ok(())
}

fn check_return_type(ty: &Type) -> syn::Result<()> {
    let Type::Path(path) = ty else {
        return match ty {
            Type::Paren(ty) => check_return_type(&ty.elem),
            Type::Group(ty) => check_return_type(&ty.elem),
            _ => Ok(()),
        };
    };
    let Some(result) = path
        .path
        .segments
        .last()
        .filter(|segment| segment.ident == "Result")
    else {
        return Ok(());
    };
    let standard_result = path.qself.is_none()
        && match path.path.segments.iter().collect::<Vec<_>>().as_slice() {
            [_] => true,
            [root, module, _] => {
                (root.ident == "std" || root.ident == "core") && module.ident == "result"
            }
            _ => false,
        };
    if standard_result
        && let PathArguments::AngleBracketed(args) = &result.arguments
        && args.args.len() == 2
        && let Some(GenericArgument::Type(Type::Path(error))) = args.args.last()
        && error.qself.is_none()
        && is_command_error(&error.path)
    {
        return Ok(());
    }
    Err(syn::Error::new_spanned(
        ty,
        "use Result<T, CommandError> for fallible IPC commands",
    ))
}

fn is_command_error(path: &syn::Path) -> bool {
    let Some(last) = path.segments.last() else {
        return false;
    };
    if last.ident != "CommandError" || !matches!(last.arguments, PathArguments::None) {
        return false;
    }
    match path.segments.iter().collect::<Vec<_>>().as_slice() {
        [_] => true,
        [root, _] => root.ident == "kinshoko_core",
        [root, module, _] => {
            (root.ident == "crate" || root.ident == "kinshoko_core")
                && module.ident == "command_error"
        }
        _ => false,
    }
}

struct Forbidden<'a> {
    names: &'a [&'a str],
    found: Option<Ident>,
}

impl<'ast> Visit<'ast> for Forbidden<'_> {
    fn visit_ident(&mut self, ident: &'ast Ident) {
        if self.found.is_none() && self.names.iter().any(|name| ident == *name) {
            self.found = Some(ident.clone());
        }
    }

    // The standard library's `io::ErrorKind` shares the name; only that qualified path passes.
    fn visit_path(&mut self, path: &'ast syn::Path) {
        let segments: Vec<_> = path.segments.iter().collect();
        for (index, segment) in segments.iter().enumerate() {
            let io_kind =
                segment.ident == "ErrorKind" && index > 0 && segments[index - 1].ident == "io";
            if !io_kind {
                self.visit_ident(&segment.ident);
            }
            self.visit_path_arguments(&segment.arguments);
        }
    }
}

fn forbidden_identifier(function: &ItemFn, names: &[&str]) -> Option<Ident> {
    let mut visitor = Forbidden { names, found: None };
    visit::visit_item_fn(&mut visitor, function);
    visitor.found
}

/// The core crate has no command wrapper (#881): rejections belong to the application shell, and
/// application data carries projected failures (`error_projection::Failure`). The wire type's
/// TypeScript name `CommandError` is a string in an attribute, not an identifier, so it passes.
#[cfg(test)]
pub fn check_core(source: &str) -> syn::Result<()> {
    let file = syn::parse_file(source)?;
    let mut visitor = Forbidden {
        names: &["CommandError", "command_error"],
        found: None,
    };
    visitor.visit_file(&file);
    if let Some(ident) = visitor.found {
        return Err(syn::Error::new_spanned(
            ident,
            "the core crate has no command wrapper; return a domain error or project a Failure",
        ));
    }
    Ok(())
}

// The allowlist is by entry point. Each migrated domain module must be free of both the
// legacy wrapper and the wire projection. State assembly and backup reads live outside it.
#[cfg(test)]
pub fn check_domain(source: &str) -> syn::Result<()> {
    let file = syn::parse_file(source)?;
    let mut visitor = Forbidden {
        names: &[
            "CommandError",
            "ErrorKind",
            "StoredReason",
            "command_error",
            "error_projection",
        ],
        found: None,
    };
    visitor.visit_file(&file);
    if let Some(ident) = visitor.found {
        return Err(syn::Error::new_spanned(
            ident,
            "keep wire error types out of migrated domain code",
        ));
    }
    Ok(())
}
