//! What a screen reader sees: a menu whose items say their name, shortcut, place and whether they can be used.
//!
//! Providers hold plain facts and the window handle only. UI Automation calls them from its own threads, and doing
//! something (invoke, set focus) goes back to the popup as a posted message.

#![allow(
    non_upper_case_globals,
    reason = "UI Automation's own constant names, used as patterns"
)]

use std::sync::atomic::{AtomicIsize, Ordering};
use std::sync::{Arc, Mutex, Weak};

use windows::Win32::Foundation::{E_FAIL, E_INVALIDARG, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Com::SAFEARRAY;
use windows::Win32::System::Ole::{SafeArrayCreateVector, SafeArrayDestroy, SafeArrayPutElement};
use windows::Win32::System::Variant::{VARIANT, VT_I4};
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::WindowsAndMessaging::PostMessageW;
use windows::core::{BSTR, ComObject, IUnknown, IUnknownImpl, Interface, Result, implement};

use super::{WM_INVOKE, WM_SELECT};
use crate::Menu;
use crate::layout::Layout;

struct Row {
    name: String,
    keys: Option<String>,
    enabled: bool,
    /// left, top, width, height in screen pixels
    area: [f64; 4],
}

struct Facts {
    window: Mutex<Option<isize>>,
    area: [f64; 4],
    rows: Vec<Row>,
    /// -1: the menu itself.
    focus: AtomicIsize,
}

impl Facts {
    fn close(&self) {
        *self.window.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn hwnd(&self) -> Result<HWND> {
        self.window
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .map(|h| HWND(h as _))
            .ok_or_else(|| UIA_E_ELEMENTNOTAVAILABLE_ERROR.into())
    }

    fn post(&self, msg: u32, row: usize) -> Result<()> {
        // A client can retain a fragment root after UiaDisconnectProvider.
        // Serialize the post with revocation; Windows may reuse the HWND.
        let window = self.window.lock().unwrap_or_else(|e| e.into_inner());
        let hwnd = window.ok_or(UIA_E_ELEMENTNOTAVAILABLE_ERROR)?;
        // SAFETY: the window cannot be destroyed while we hold this lock. No pointers.
        unsafe { PostMessageW(Some(HWND(hwnd as _)), msg, WPARAM(row), LPARAM(0)) }
    }
}

pub struct Tree {
    facts: Arc<Facts>,
    root: ComObject<Root>,
}

impl Tree {
    pub fn new<A>(
        menu: &Menu<A>,
        layout: &Layout,
        at: (i32, i32),
        scale: f32,
        window: HWND,
    ) -> Tree {
        let px = |d: f32| f64::from((d * scale).round());
        let rows = layout
            .cells
            .iter()
            .map(|c| {
                let item = c.role.item(menu);
                let a = c.area;
                Row {
                    name: match item.count {
                        Some(count) => format!("{} {}", item.label, count.value),
                        None => item.label.clone(),
                    },
                    keys: item.keys.clone(),
                    enabled: item.enabled,
                    area: [
                        f64::from(at.0) + px(a.x),
                        f64::from(at.1) + px(a.y),
                        px(a.w),
                        px(a.h),
                    ],
                }
            })
            .collect();
        let facts = Arc::new(Facts {
            window: Mutex::new(Some(window.0 as isize)),
            area: [
                at.0.into(),
                at.1.into(),
                px(layout.width),
                px(layout.height),
            ],
            rows,
            focus: AtomicIsize::new(-1),
        });
        Tree {
            root: ComObject::new(Root {
                facts: facts.clone(),
            }),
            facts,
        }
    }

    pub fn answer(&self, window: HWND, wparam: WPARAM, lparam: LPARAM) -> Option<LRESULT> {
        if lparam.0 as i32 != UiaRootObjectId {
            return None;
        }
        let root: IRawElementProviderSimple = self.root.to_interface();
        // SAFETY: forwards the WM_GETOBJECT arguments with a live provider.
        Some(unsafe { UiaReturnRawElementProvider(window, wparam, lparam, &root) })
    }

    pub fn opened(&self) {
        raise(&self.root.to_interface(), UIA_MenuOpenedEventId);
    }

    pub fn focus(&self, row: Option<usize>) {
        self.facts
            .focus
            .store(row.map_or(-1, |i| i as isize), Ordering::Release);
        let target = match row {
            Some(i) => item(&self.facts, i).to_interface(),
            None => self.root.to_interface(),
        };
        raise(&target, UIA_AutomationFocusChangedEventId);
    }

    #[cfg(test)]
    pub(super) fn focused_row(&self) -> Option<usize> {
        usize::try_from(self.facts.focus.load(Ordering::Acquire)).ok()
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        self.facts.close();
        let root: IRawElementProviderSimple = self.root.to_interface();
        raise(&root, UIA_MenuClosedEventId);
        // SAFETY: tells UI Automation to let go of every provider of this window.
        unsafe {
            let _ = UiaDisconnectProvider(&root);
        }
    }
}

fn raise(from: &IRawElementProviderSimple, event: UIA_EVENT_ID) {
    // SAFETY: plain calls with a live provider. Nobody listening is the usual case.
    unsafe {
        if UiaClientsAreListening().as_bool() {
            let _ = UiaRaiseAutomationEvent(from, event);
        }
    }
}

fn item(facts: &Arc<Facts>, row: usize) -> ComObject<Entry> {
    ComObject::new(Entry {
        facts: Arc::downgrade(facts),
        row,
    })
}

fn rect(a: [f64; 4]) -> UiaRect {
    UiaRect {
        left: a[0],
        top: a[1],
        width: a[2],
        height: a[3],
    }
}

fn none<T>() -> Result<T> {
    // A null out-pointer with S_OK is how a provider says "there is none".
    Err(windows::core::Error::empty())
}

#[implement(
    IRawElementProviderSimple,
    IRawElementProviderFragment,
    IRawElementProviderFragmentRoot
)]
struct Root {
    facts: Arc<Facts>,
}

impl IRawElementProviderSimple_Impl for Root_Impl {
    fn ProviderOptions(&self) -> Result<ProviderOptions> {
        self.facts.hwnd()?;
        Ok(ProviderOptions_ServerSideProvider)
    }
    fn GetPatternProvider(&self, _: UIA_PATTERN_ID) -> Result<IUnknown> {
        self.facts.hwnd()?;
        none()
    }
    fn GetPropertyValue(&self, id: UIA_PROPERTY_ID) -> Result<VARIANT> {
        self.facts.hwnd()?;
        Ok(match id {
            UIA_ControlTypePropertyId => UIA_MenuControlTypeId.0.into(),
            UIA_NamePropertyId => BSTR::from("Kinshoko").into(),
            UIA_IsKeyboardFocusablePropertyId => true.into(),
            _ => VARIANT::default(),
        })
    }
    fn HostRawElementProvider(&self) -> Result<IRawElementProviderSimple> {
        // SAFETY: no pointers.
        unsafe { UiaHostProviderFromHwnd(self.facts.hwnd()?) }
    }
}

impl IRawElementProviderFragment_Impl for Root_Impl {
    fn Navigate(&self, direction: NavigateDirection) -> Result<IRawElementProviderFragment> {
        self.facts.hwnd()?;
        match direction {
            NavigateDirection_FirstChild => Ok(item(&self.facts, 0).to_interface()),
            NavigateDirection_LastChild => {
                Ok(item(&self.facts, self.facts.rows.len() - 1).to_interface())
            }
            _ => none(),
        }
    }
    fn GetRuntimeId(&self) -> Result<*mut SAFEARRAY> {
        self.facts.hwnd()?;
        Ok(std::ptr::null_mut())
    }
    fn BoundingRectangle(&self) -> Result<UiaRect> {
        self.facts.hwnd()?;
        Ok(rect(self.facts.area))
    }
    fn GetEmbeddedFragmentRoots(&self) -> Result<*mut SAFEARRAY> {
        self.facts.hwnd()?;
        Ok(std::ptr::null_mut())
    }
    fn SetFocus(&self) -> Result<()> {
        self.facts.hwnd()?;
        Ok(())
    }
    fn FragmentRoot(&self) -> Result<IRawElementProviderFragmentRoot> {
        self.facts.hwnd()?;
        Ok(self.to_interface())
    }
}

impl IRawElementProviderFragmentRoot_Impl for Root_Impl {
    fn ElementProviderFromPoint(&self, x: f64, y: f64) -> Result<IRawElementProviderFragment> {
        self.facts.hwnd()?;
        let inside = |a: [f64; 4]| x >= a[0] && x < a[0] + a[2] && y >= a[1] && y < a[1] + a[3];
        let hit = self.facts.rows.iter().position(|r| inside(r.area));
        match hit {
            Some(i) => Ok(item(&self.facts, i).to_interface()),
            None => Ok(self.to_interface()),
        }
    }
    fn GetFocus(&self) -> Result<IRawElementProviderFragment> {
        self.facts.hwnd()?;
        match usize::try_from(self.facts.focus.load(Ordering::Acquire)) {
            Ok(i) => Ok(item(&self.facts, i).to_interface()),
            Err(_) => none(),
        }
    }
}

#[implement(
    IRawElementProviderSimple,
    IRawElementProviderFragment,
    IInvokeProvider
)]
struct Entry {
    facts: Weak<Facts>,
    row: usize,
}

impl Entry {
    fn facts(&self) -> Result<Arc<Facts>> {
        let facts = self
            .facts
            .upgrade()
            .ok_or(UIA_E_ELEMENTNOTAVAILABLE_ERROR)?;
        facts.hwnd()?;
        Ok(facts)
    }
}

/// UIA_E_ELEMENTNOTAVAILABLE
const UIA_E_ELEMENTNOTAVAILABLE_ERROR: windows::core::HRESULT =
    windows::core::HRESULT(0x8004_0201_u32 as i32);

impl IRawElementProviderSimple_Impl for Entry_Impl {
    fn ProviderOptions(&self) -> Result<ProviderOptions> {
        self.facts()?;
        Ok(ProviderOptions_ServerSideProvider)
    }
    fn GetPatternProvider(&self, id: UIA_PATTERN_ID) -> Result<IUnknown> {
        self.facts()?;
        if id != UIA_InvokePatternId {
            return none();
        }
        let invoke: IInvokeProvider = self.to_interface();
        invoke.cast()
    }
    fn GetPropertyValue(&self, id: UIA_PROPERTY_ID) -> Result<VARIANT> {
        let facts = self.facts()?;
        let row = &facts.rows[self.row];
        Ok(match id {
            UIA_ControlTypePropertyId => UIA_MenuItemControlTypeId.0.into(),
            UIA_NamePropertyId => BSTR::from(&row.name).into(),
            UIA_AcceleratorKeyPropertyId => match &row.keys {
                Some(keys) => BSTR::from(keys).into(),
                None => VARIANT::default(),
            },
            UIA_IsEnabledPropertyId => row.enabled.into(),
            UIA_IsKeyboardFocusablePropertyId => true.into(),
            UIA_HasKeyboardFocusPropertyId => {
                (facts.focus.load(Ordering::Acquire) == self.row as isize).into()
            }
            UIA_IsContentElementPropertyId | UIA_IsControlElementPropertyId => true.into(),
            UIA_PositionInSetPropertyId => (self.row as i32 + 1).into(),
            UIA_SizeOfSetPropertyId => (facts.rows.len() as i32).into(),
            _ => VARIANT::default(),
        })
    }
    fn HostRawElementProvider(&self) -> Result<IRawElementProviderSimple> {
        self.facts()?;
        none()
    }
}

impl IRawElementProviderFragment_Impl for Entry_Impl {
    fn Navigate(&self, direction: NavigateDirection) -> Result<IRawElementProviderFragment> {
        let facts = self.facts()?;
        let to = match direction {
            NavigateDirection_Parent => return Ok(ComObject::new(Root { facts }).to_interface()),
            NavigateDirection_NextSibling => Some(self.row + 1),
            NavigateDirection_PreviousSibling => self.row.checked_sub(1),
            _ => None,
        };
        match to.filter(|i| *i < facts.rows.len()) {
            Some(i) => Ok(item(&facts, i).to_interface()),
            None => none(),
        }
    }
    fn GetRuntimeId(&self) -> Result<*mut SAFEARRAY> {
        self.facts()?;
        // SAFETY: a two-element VT_I4 vector, filled in order; UI Automation frees it.
        unsafe {
            let array = SafeArrayCreateVector(VT_I4, 0, 2);
            if array.is_null() {
                return Err(E_FAIL.into());
            }
            for (i, v) in [UiaAppendRuntimeId as i32, self.row as i32 + 1]
                .iter()
                .enumerate()
            {
                if let Err(error) =
                    SafeArrayPutElement(array, &(i as i32), std::ptr::from_ref(v).cast())
                {
                    let _ = SafeArrayDestroy(array);
                    return Err(error);
                }
            }
            Ok(array)
        }
    }
    fn BoundingRectangle(&self) -> Result<UiaRect> {
        Ok(rect(self.facts()?.rows[self.row].area))
    }
    fn GetEmbeddedFragmentRoots(&self) -> Result<*mut SAFEARRAY> {
        self.facts()?;
        Ok(std::ptr::null_mut())
    }
    fn SetFocus(&self) -> Result<()> {
        self.facts()?.post(WM_SELECT, self.row)
    }
    fn FragmentRoot(&self) -> Result<IRawElementProviderFragmentRoot> {
        Ok(ComObject::new(Root {
            facts: self.facts()?,
        })
        .to_interface())
    }
}

impl IInvokeProvider_Impl for Entry_Impl {
    fn Invoke(&self) -> Result<()> {
        let facts = self.facts()?;
        if !facts.rows[self.row].enabled {
            return Err(E_INVALIDARG.into());
        }
        facts.post(WM_INVOKE, self.row)
    }
}

#[test]
fn a_client_holding_both_providers_cannot_use_a_closed_menu() {
    let facts = Arc::new(Facts {
        window: std::sync::Mutex::new(Some(1)),
        area: [0.; 4],
        rows: vec![Row {
            name: "Open".into(),
            keys: None,
            enabled: true,
            area: [0.; 4],
        }],
        focus: AtomicIsize::new(-1),
    });
    let root: IRawElementProviderFragmentRoot = ComObject::new(Root {
        facts: facts.clone(),
    })
    .to_interface();
    let entry: IInvokeProvider = item(&facts, 0).to_interface();
    facts.close();
    // SAFETY: these are our own COM objects; no window calls may survive close.
    unsafe {
        assert_eq!(
            root.GetFocus().unwrap_err().code(),
            UIA_E_ELEMENTNOTAVAILABLE_ERROR
        );
        assert_eq!(
            entry.Invoke().unwrap_err().code(),
            UIA_E_ELEMENTNOTAVAILABLE_ERROR
        );
    }
}

#[test]
fn screen_reader_and_arrow_keys_follow_the_visible_rows() {
    use crate::layout::{self, Edge, Step, Widths};
    // SAFETY: the test thread owns the STA until the providers are released.
    unsafe {
        super::CoInitializeEx(None, super::COINIT_APARTMENTTHREADED)
            .ok()
            .unwrap()
    };
    let _apartment = super::Apartment;
    for edge in [Edge::Top, Edge::Bottom, Edge::Left, Edge::Right] {
        for news in [false, true] {
            let menu = layout::tests::menu(news);
            let layout = layout::arrange(&menu, edge != Edge::Top, |_| Widths::default());
            let tree = Tree::new(&menu, &layout, (-600, 40), 1.5, HWND::default());
            let root: IRawElementProviderFragmentRoot = tree.root.to_interface();
            let fragment: IRawElementProviderFragment = tree.root.to_interface();
            let name = |row: &IRawElementProviderFragment| {
                let simple: IRawElementProviderSimple = row.cast().unwrap();
                // SAFETY: this provider is owned by the live tree.
                unsafe {
                    simple
                        .GetPropertyValue(UIA_NamePropertyId)
                        .unwrap()
                        .to_string()
                }
            };
            // SAFETY: calls stay within this tree, with no posts to the dummy HWND.
            unsafe {
                let mut row = fragment.Navigate(NavigateDirection_FirstChild).unwrap();
                let mut cursor = None;
                for (i, cell) in layout.cells.iter().enumerate() {
                    let expected = match cell.role.item(&menu).action {
                        "news" => "news 12",
                        label => label,
                    };
                    assert_eq!(name(&row), expected);
                    let rect = row.BoundingRectangle().unwrap();
                    let hit = root
                        .ElementProviderFromPoint(rect.left + rect.width - 1., rect.top + 1.)
                        .unwrap();
                    assert_eq!(name(&hit), expected);
                    assert_eq!(layout.step(cursor, Step::Next), i);
                    cursor = Some(i);
                    if i + 1 < layout.cells.len() {
                        row = row.Navigate(NavigateDirection_NextSibling).unwrap();
                    }
                }
                assert_eq!(layout.step(cursor, Step::Next), 0);
                assert!(row.Navigate(NavigateDirection_NextSibling).is_err());
                assert_eq!(
                    name(&row),
                    name(&fragment.Navigate(NavigateDirection_LastChild).unwrap())
                );
            }
        }
    }
}
