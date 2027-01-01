//! Controllers, read by the desktop app instead of the page: the webview doesn't see every pad (PlayStation pads
//! often not at all), and never sees the home button. A background thread reads Xbox-style pads through XInput's
//! hidden "get state with guide button" call, and DualShock 4 / DualSense pads from their raw HID reports. On
//! Linux every pad is read through evdev (gilrs).
//!  - The home button (Xbox guide, PS button) brings Arcade to the front and opens Big Picture, as in Steam.
//!  - The other buttons are sent to the page as "arcade:pad" events ({ button, playstation }) while Arcade's window
//!    has focus; "playstation" says which kind of pad it was, so the page can show its button symbols.
//! While a game Arcade started is running, nothing is sent: the pad belongs to the game.
#[cfg(windows)]
use std::collections::HashMap;
use std::{thread, time::{Duration, Instant}};
use tauri::{AppHandle, Emitter, Manager};

pub const HOME_EVENT: &str = "arcade:home-button";
pub const PAD_EVENT: &str = "arcade:pad";

/// One pad's state: which buttons are down. Several pads are OR-ed together.
#[derive(Clone, Copy, Default, PartialEq)]
struct Pad(u16);
const UP: u16 = 1;
const DOWN: u16 = 1 << 1;
const LEFT: u16 = 1 << 2;
const RIGHT: u16 = 1 << 3;
const A: u16 = 1 << 4;
const B: u16 = 1 << 5;
const X: u16 = 1 << 6;
const Y: u16 = 1 << 7;
const LB: u16 = 1 << 8;
const RB: u16 = 1 << 9;
const START: u16 = 1 << 10;
const HOME: u16 = 1 << 11;
const NAMES: [(u16, &str); 11] = [(UP, "up"), (DOWN, "down"), (LEFT, "left"), (RIGHT, "right"), (A, "A"), (B, "B"), (X, "X"), (Y, "Y"), (LB, "LB"), (RB, "RB"), (START, "Start")];

pub fn watch(app: AppHandle) {
    thread::Builder::new()
        .name("controller".into())
        .spawn(move || {
            let mut pads = Pads::new();
            let mut was = Pad::default();
            let mut playstation = false; // which kind of pad was pressed last, so the page can draw its buttons
            let mut next_repeat: [Option<Instant>; 4] = [None; 4];
            loop {
                let (xbox, ps) = pads.read();
                let now = xbox | ps;
                let pressed = now & !was.0;
                if pressed & ps != 0 {
                    playstation = true;
                } else if pressed & xbox != 0 {
                    playstation = false;
                }
                if pressed & HOME != 0 {
                    home(&app);
                }
                // Buttons fire once when pressed; directions repeat while held, like a keyboard.
                let mut send: Vec<&str> = Vec::new();
                for (bit, name) in NAMES {
                    if pressed & bit != 0 {
                        send.push(name);
                    }
                }
                for (i, bit) in [UP, DOWN, LEFT, RIGHT].into_iter().enumerate() {
                    if now & bit == 0 {
                        next_repeat[i] = None;
                    } else if pressed & bit != 0 {
                        next_repeat[i] = Some(Instant::now() + Duration::from_millis(380));
                    } else if next_repeat[i].is_some_and(|t| Instant::now() >= t) {
                        send.push(NAMES[i].1);
                        let gap = if bit & (UP | DOWN) != 0 { 220 } else { 90 };
                        next_repeat[i] = Some(Instant::now() + Duration::from_millis(gap));
                    }
                }
                if !send.is_empty() && in_focus(&app) {
                    for name in send {
                        let _ = app.emit(PAD_EVENT, serde_json::json!({ "button": name, "playstation": playstation }));
                    }
                }
                was = Pad(now);
                thread::sleep(Duration::from_millis(16));
            }
        })
        .ok();
}

fn game_running(app: &AppHandle) -> bool {
    let st = app.state::<std::sync::Arc<crate::AppState>>();
    let running = !st.running.lock().unwrap_or_else(|e| e.into_inner()).is_empty();
    running
}
fn in_focus(app: &AppHandle) -> bool {
    !game_running(app) && app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false))
}

fn home(app: &AppHandle) {
    if game_running(app) {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        // A game started through Steam, Epic or Recomp Launcher isn't one Arcade can follow, but it fills the screen
        if !w.is_focused().unwrap_or(false) && full_screen_app() {
            return;
        }
        let _ = w.unminimize();
        let _ = w.show();
        // Windows won't hand focus to a background app on a controller press; staying on top for a moment does.
        let _ = w.set_always_on_top(true);
        let _ = w.set_focus();
        let _ = w.set_always_on_top(false);
    }
    let _ = app.emit(HOME_EVENT, ());
}

/// Whether another program has the whole screen (a game, usually).
#[cfg(windows)]
fn full_screen_app() -> bool {
    use windows_sys::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN};
    let mut state = 0;
    // SAFETY: an out-pointer to one value
    unsafe { SHQueryUserNotificationState(&mut state) == 0 && (state == QUNS_BUSY || state == QUNS_RUNNING_D3D_FULL_SCREEN) }
}
#[cfg(not(windows))]
fn full_screen_app() -> bool {
    false
}

/// Sticks count as the d-pad past about half-way.
fn stick(x: f32, y: f32) -> u16 {
    let mut b = 0;
    if x < -0.5 { b |= LEFT; }
    if x > 0.5 { b |= RIGHT; }
    if y < -0.5 { b |= UP; }
    if y > 0.5 { b |= DOWN; }
    b
}

// ---------- Xbox and other XInput pads ----------
#[cfg(windows)]
struct XInput {
    get_state_ex: unsafe extern "system" fn(u32, *mut u8) -> u32,
}
#[cfg(windows)]
impl XInput {
    fn load() -> Option<Self> {
        use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryA};
        for dll in [b"xinput1_4.dll\0".as_slice(), b"xinput1_3.dll\0"] {
            // SAFETY: plain Win32 loader calls; ordinal 100 is XInputGetStateEx, which also reports the guide button.
            unsafe {
                let lib = LoadLibraryA(dll.as_ptr());
                if lib.is_null() {
                    continue;
                }
                if let Some(f) = GetProcAddress(lib, 100usize as *const u8) {
                    return Some(Self { get_state_ex: std::mem::transmute::<unsafe extern "system" fn() -> isize, unsafe extern "system" fn(u32, *mut u8) -> u32>(f) });
                }
            }
        }
        None
    }
    fn read(&self) -> Pad {
        let mut all = 0;
        for user in 0..4 {
            // XINPUT_STATE: packet number (4), buttons (2), triggers (1 + 1), then the sticks (2 bytes each).
            let mut s = [0u8; 64];
            // SAFETY: the function writes at most a 20-byte state into the 64-byte buffer.
            if unsafe { (self.get_state_ex)(user, s.as_mut_ptr()) } != 0 {
                continue;
            }
            all |= xinput_buttons(&s);
        }
        Pad(all)
    }
}
#[cfg(windows)]
fn xinput_buttons(s: &[u8]) -> u16 {
    let w = u16::from_le_bytes([s[4], s[5]]);
    let lx = i16::from_le_bytes([s[8], s[9]]) as f32 / 32768.0;
    let ly = i16::from_le_bytes([s[10], s[11]]) as f32 / 32768.0;
    let map = [(0x0001, UP), (0x0002, DOWN), (0x0004, LEFT), (0x0008, RIGHT), (0x0010, START), (0x0100, LB), (0x0200, RB), (0x0400, HOME), (0x1000, A), (0x2000, B), (0x4000, X), (0x8000, Y)];
    map.iter().filter(|(x, _)| w & x != 0).fold(0, |b, (_, ours)| b | ours) | stick(lx, -ly) // XInput's y points up
}
/// All pads: (buttons on Xbox-style pads, buttons on PlayStation pads).
#[cfg(windows)]
struct Pads {
    xinput: Option<XInput>,
    sony: Sony,
}
#[cfg(windows)]
impl Pads {
    fn new() -> Self {
        Self { xinput: XInput::load(), sony: Sony::new() }
    }
    fn read(&mut self) -> (u16, u16) {
        (self.xinput.as_ref().map_or(0, |x| x.read().0), self.sony.read().0)
    }
}

// ---------- Linux: every pad through evdev ----------
// Linux's own drivers (xpad, hid-playstation, hid-nintendo...) show all pads alike, guide / PS button included.
#[cfg(target_os = "linux")]
struct Pads(Option<gilrs::Gilrs>);
#[cfg(target_os = "linux")]
impl Pads {
    fn new() -> Self {
        Self(gilrs::Gilrs::new().ok())
    }
    fn read(&mut self) -> (u16, u16) {
        use gilrs::{Axis, Button};
        let Some(g) = self.0.as_mut() else { return (0, 0) };
        while g.next_event().is_some() {}
        let map = [(Button::DPadUp, UP), (Button::DPadDown, DOWN), (Button::DPadLeft, LEFT), (Button::DPadRight, RIGHT), (Button::South, A), (Button::East, B), (Button::West, X), (Button::North, Y), (Button::LeftTrigger, LB), (Button::RightTrigger, RB), (Button::Start, START), (Button::Mode, HOME)];
        let (mut xbox, mut ps) = (0, 0);
        for (_, pad) in g.gamepads() {
            // gilrs' y points up
            let b = map.iter().filter(|(btn, _)| pad.is_pressed(*btn)).fold(0, |b, (_, ours)| b | ours) | stick(pad.value(Axis::LeftStickX), -pad.value(Axis::LeftStickY));
            if pad.vendor_id() == Some(SONY) {
                ps |= b;
            } else {
                xbox |= b;
            }
        }
        (xbox, ps)
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
struct Pads;
#[cfg(not(any(windows, target_os = "linux")))]
impl Pads {
    fn new() -> Self { Pads }
    fn read(&mut self) -> (u16, u16) { (0, 0) }
}

// ---------- PlayStation pads ----------
const SONY: u16 = 0x054c;
#[cfg(windows)]
const DUALSENSE: [u16; 2] = [0x0ce6, 0x0df2];
#[cfg(windows)]
const DUALSHOCK4: [u16; 3] = [0x05c4, 0x09cc, 0x0ba0];

#[cfg(windows)]
struct Sony {
    api: Option<hidapi::HidApi>,
    pads: HashMap<String, (hidapi::HidDevice, bool, u16)>, // path -> (device, is DualSense, buttons down)
    looked: Option<Instant>,
}
#[cfg(windows)]
impl Sony {
    fn new() -> Self {
        Self { api: hidapi::HidApi::new().ok(), pads: HashMap::new(), looked: None }
    }
    /// Plugged-in pads are looked for every few seconds.
    fn refresh(&mut self) {
        if self.looked.is_some_and(|t| t.elapsed() < Duration::from_secs(3)) {
            return;
        }
        self.looked = Some(Instant::now());
        let Some(api) = self.api.as_mut() else { return };
        if api.refresh_devices().is_err() {
            return;
        }
        for info in api.device_list() {
            let pid = info.product_id();
            if info.vendor_id() != SONY || !(DUALSENSE.contains(&pid) || DUALSHOCK4.contains(&pid)) {
                continue;
            }
            let path = info.path().to_string_lossy().into_owned();
            if self.pads.contains_key(&path) {
                continue;
            }
            if let Ok(dev) = info.open_device(api) {
                let _ = dev.set_blocking_mode(false);
                self.pads.insert(path, (dev, DUALSENSE.contains(&pid), 0));
            }
        }
    }
    fn read(&mut self) -> Pad {
        self.refresh();
        let mut gone = Vec::new();
        let mut buf = [0u8; 128];
        for (path, (dev, dualsense, down)) in self.pads.iter_mut() {
            // Read everything waiting; the last report wins.
            loop {
                match dev.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if let Some(b) = sony_buttons(&buf[..n], *dualsense) {
                            *down = b;
                        }
                    }
                    Err(_) => {
                        gone.push(path.clone());
                        break;
                    }
                }
            }
        }
        for p in gone {
            self.pads.remove(&p);
        }
        Pad(self.pads.values().fold(0, |all, (_, _, b)| all | b))
    }
}

/// The buttons in a DualShock 4 / DualSense input report (USB, and the short and full Bluetooth ones).
/// Cross is A, circle B, square X, triangle Y, L1 LB, R1 RB, Options Start, PS the home button.
#[cfg_attr(not(windows), allow(dead_code))]
fn sony_buttons(r: &[u8], dualsense: bool) -> Option<u16> {
    // Where the left stick and the first button byte are in each report
    let (sticks, at) = match (r.first()?, dualsense) {
        (0x01, true) if r.len() == 64 => (1, 8), // DualSense over USB (Windows pads the short Bluetooth one to 78 bytes)
        (0x01, _) => (1, 5),                     // DualShock 4 over USB, and both pads' short Bluetooth report
        (0x31, true) => (2, 9),                  // DualSense full Bluetooth report
        (0x11, false) => (3, 7),                 // DualShock 4 full Bluetooth report
        _ => return None,
    };
    let (b0, b1, b2) = (*r.get(at)?, *r.get(at + 1)?, *r.get(at + 2)?);
    let axis = |i: usize| (r[sticks + i] as f32 - 128.0) / 128.0;
    let mut b = stick(axis(0), axis(1));
    b |= match b0 & 0x0f {
        0 => UP, 1 => UP | RIGHT, 2 => RIGHT, 3 => DOWN | RIGHT, 4 => DOWN, 5 => DOWN | LEFT, 6 => LEFT, 7 => UP | LEFT, _ => 0,
    };
    for (bit, ours) in [(0x10, X), (0x20, A), (0x40, B), (0x80, Y)] {
        if b0 & bit != 0 { b |= ours; }
    }
    for (bit, ours) in [(0x01, LB), (0x02, RB), (0x20, START)] {
        if b1 & bit != 0 { b |= ours; }
    }
    if b2 & 1 != 0 { b |= HOME; }
    Some(b)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn neutral(len: usize, id: u8, sticks: usize) -> Vec<u8> {
        let mut r = vec![0u8; len];
        r[0] = id;
        r[sticks..sticks + 4].fill(128);
        r
    }
    #[test]
    fn reads_dualsense_usb() {
        let mut r = neutral(64, 0x01, 1);
        r[8] = 0x08; // d-pad released
        assert_eq!(sony_buttons(&r, true), Some(0));
        r[8] = 0x20 | 2; // cross + d-pad right
        r[10] = 1; // PS
        assert_eq!(sony_buttons(&r, true), Some(A | RIGHT | HOME));
    }
    #[test]
    fn reads_dualshock4_and_bluetooth() {
        let mut r = neutral(64, 0x01, 1);
        r[5] = 0x40 | 8; // circle, d-pad released
        r[6] = 0x20; // options
        r[1] = 0; // stick pushed left
        assert_eq!(sony_buttons(&r, false), Some(B | START | LEFT));
        let mut bt = neutral(78, 0x31, 2);
        bt[9] = 0x80 | 8; // triangle
        bt[10] = 0x02; // R1
        assert_eq!(sony_buttons(&bt, true), Some(Y | RB));
        assert_eq!(sony_buttons(&[0x05, 1, 1], true), None);
    }
    #[cfg(windows)]
    #[test]
    fn reads_xinput() {
        let mut s = [0u8; 20];
        s[4..6].copy_from_slice(&(0x1000u16 | 0x0400).to_le_bytes()); // A + guide
        s[10..12].copy_from_slice(&32767i16.to_le_bytes()); // stick up
        assert_eq!(xinput_buttons(&s), A | HOME | UP);
    }
}
