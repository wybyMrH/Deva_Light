//! Windows taskbar overlay. Keep Explorer and the webview on separate threads.
use crate::ipc::get_ui_config;
use deva_light::{
    aggregator::StateAggregator,
    config::{edit_ui, load_app_config},
};
use std::{
    sync::{mpsc, Arc, OnceLock},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, Monitor};
use windows::{
    core::w,
    Win32::{
        Foundation::{HWND, POINT, RECT},
        System::Com::{
            CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
        },
        UI::{
            Accessibility::{CUIAutomation, IUIAutomation, TreeScope_Descendants},
            Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON},
            WindowsAndMessaging::*,
        },
    },
};

enum Command {
    Size(f64, f64, f64),
    Drag(f64),
    Restore,
}
static WORKER: OnceLock<mpsc::Sender<Command>> = OnceLock::new();

fn send(app: &AppHandle, command: Command) -> Result<(), String> {
    WORKER
        .get_or_init(|| {
            let (tx, rx) = mpsc::channel();
            let handle = app.clone();
            thread::spawn(move || run(handle, rx));
            tx
        })
        .send(command)
        .map_err(|e| e.to_string())
}

pub fn restore(app: &AppHandle) -> Result<(), String> {
    send(app, Command::Restore)
}

pub fn action(
    app: &AppHandle,
    action: &str,
    width: f64,
    height: f64,
    ratio: f64,
) -> Result<bool, String> {
    let ratio = ratio.clamp(0.5, 8.);
    match action {
        "size" => send(
            app,
            Command::Size(width.clamp(162., 600.), height.clamp(34., 800.), ratio),
        )?,
        "drag" if load_app_config().taskbar_snap_enabled => send(app, Command::Drag(ratio))?,
        "detach" => {
            edit_ui(|c| c.taskbar_docked = false).map_err(|e| e.to_string())?;
            restore(app)?;
            app.emit("config-changed", get_ui_config())
                .map_err(|e| e.to_string())?;
        }
        _ => return Ok(false),
    }
    Ok(true)
}

fn rect(hwnd: HWND) -> Option<RECT> {
    let mut r = RECT::default();
    unsafe {
        GetWindowRect(hwnd, &mut r).ok()?;
    }
    Some(r)
}

fn taskbar(m: &Monitor) -> Option<(HWND, RECT)> {
    let pos = m.position();
    for class in [w!("Shell_TrayWnd"), w!("Shell_SecondaryTrayWnd")] {
        let mut previous = None;
        while let Ok(h) = unsafe { FindWindowExW(None, previous, class, None) } {
            previous = Some(h);
            let Some(r) = rect(h) else { continue };
            if (r.left - pos.x).abs() < 4
                && r.right - r.left >= m.size().width as i32 - 4
                && r.top > pos.y + m.size().height as i32 / 2
                && r.top <= pos.y + m.size().height as i32
            {
                return Some((h, r));
            }
        }
    }
    None
}

// Ignore full-width layout containers. Count even unfamiliar widgets as occupied.
// Missing accessibility data forces placement above the work area edge.
fn available(h: HWND, bar: RECT) -> windows::core::Result<i32> {
    unsafe {
        let api: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
        let root = api.ElementFromHandle(h)?;
        let items = root.FindAll(TreeScope_Descendants, &api.CreateTrueCondition()?)?;
        let mut left = None;
        for i in 0..items.Length()? {
            let item = items.GetElement(i)?;
            let r = item.CurrentBoundingRectangle()?;
            if r.right > bar.left
                && r.bottom > bar.top
                && r.top < bar.bottom
                && r.right > r.left
                && r.right - r.left < bar.right - bar.left - 4
                && !item.CurrentIsOffscreen()?.as_bool()
            {
                // Win11 reports the input surface in logical coordinates on mixed DPI.
                if r.left <= bar.left
                    && item.CurrentClassName()? == "Windows.UI.Input.InputSite.WindowClass"
                {
                    continue;
                }
                left = Some(left.unwrap_or(bar.right).min(r.left));
            }
        }
        Ok(left.unwrap_or(bar.left) - bar.left)
    }
}

fn fullscreen(m: &Monitor, own: HWND) -> bool {
    unsafe {
        let h = GetForegroundWindow();
        if h == own || h == GetShellWindow() || h == GetDesktopWindow() {
            return false;
        }
        let mut class = [0u16; 64];
        let n = GetClassNameW(h, &mut class);
        if matches!(
            String::from_utf16_lossy(&class[..n as usize]).as_str(),
            "WorkerW" | "Progman"
        ) {
            return false;
        }
        rect(h).is_some_and(|r| {
            r.left <= m.position().x
                && r.top <= m.position().y
                && r.right >= m.position().x + m.size().width as i32
                && r.bottom >= m.position().y + m.size().height as i32
        })
    }
}
fn place(h: HWND, x: i32, y: i32, width: i32, height: i32, top: bool) {
    let flags = SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS;
    unsafe {
        let _ = SetWindowPos(
            h,
            Some(HWND_TOPMOST),
            x,
            y,
            width,
            height,
            if top { flags } else { flags | SWP_NOZORDER },
        );
    }
}

struct Drag {
    start: POINT,
    original: RECT,
    preview: bool,
}
fn run(app: AppHandle, rx: mpsc::Receiver<Command>) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let Ok(h) = win.hwnd() else { return };
    let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    let mut drag: Option<Drag> = None;
    let mut size = (162., 34., 1.);
    let mut hidden = false;
    let mut cache = None;
    let mut checked = Instant::now();
    let mut parked = false;
    loop {
        let delay = if drag.is_some() { 12 } else { 500 };
        let command = if parked {
            rx.recv().map_err(|_| mpsc::RecvTimeoutError::Disconnected)
        } else {
            rx.recv_timeout(Duration::from_millis(delay))
        };
        parked = false;
        let cfg = load_app_config();
        let mut cursor = POINT::default();
        if drag.is_some() || matches!(command, Ok(Command::Drag(_))) {
            let _ = unsafe { GetCursorPos(&mut cursor) };
        }
        match command {
            Ok(Command::Drag(ratio)) => {
                let Some(original) = rect(h) else {
                    let _ = app.emit("dock-end", get_ui_config());
                    continue;
                };
                drag = Some(Drag {
                    start: cursor,
                    original,
                    preview: false,
                });
                size = (162., 34., ratio);
            }
            Ok(Command::Size(w, height, ratio)) => size = (w, height, ratio),
            Ok(Command::Restore) => {
                drag = None;
                let _ = win.set_position(tauri::PhysicalPosition::new(cfg.window_x, cfg.window_y));
                let _ = win.set_always_on_top(
                    cfg.always_on_top && app.state::<Arc<StateAggregator>>().has_active_lights(),
                );
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            _ => {}
        }
        if hidden && !cfg.taskbar_docked {
            unsafe {
                let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
            }
            hidden = false;
        }
        if !cfg.taskbar_docked && drag.is_none() {
            parked = true;
            continue;
        }
        let monitors = win.available_monitors().unwrap_or_default();
        let monitor = monitors
            .into_iter()
            .find(|m| {
                if drag.is_some() {
                    let p = m.position();
                    cursor.x >= p.x
                        && cursor.y >= p.y
                        && cursor.x < p.x + m.size().width as i32
                        && cursor.y < p.y + m.size().height as i32
                } else {
                    m.name() == cfg.taskbar_monitor.as_ref()
                }
            })
            .or_else(|| win.primary_monitor().ok().flatten());
        let Some(m) = monitor else {
            if drag.take().is_some() {
                let _ = app.emit("dock-end", get_ui_config());
            }
            continue;
        };
        let scale = m.scale_factor();
        let px = |v: f64| (v * size.2).ceil() as i32;
        let gap = (8. * scale).round() as i32;
        let x = m.position().x + gap;
        let bottom = m.position().y + m.size().height as i32;
        let bar = taskbar(&m);
        let area = m.work_area();
        let edge = area.position.y + area.size.height as i32;
        let top = bar.map_or(edge, |(_, r)| r.top);
        let near = cursor.x >= m.position().x
            && cursor.x <= x + px(162.) + 3 * gap
            && cursor.y >= top - 3 * gap;
        let hide = drag.is_none()
            && (fullscreen(&m, h)
                || bar.is_some_and(|(b, r)| {
                    r.top >= bottom - 3 || !unsafe { IsWindowVisible(b) }.as_bool()
                }));
        if hidden != hide {
            unsafe {
                let _ = ShowWindow(h, if hide { SW_HIDE } else { SW_SHOWNOACTIVATE });
            }
            hidden = hide;
        }
        if hidden {
            continue;
        }
        let mut y = top - gap - px(34.);
        if let Some((handle, r)) = bar.filter(|_| drag.is_none() || near) {
            if checked.elapsed() > Duration::from_secs(2)
                || !matches!(cache,Some((a,b,_)) if a==handle && b==r)
            {
                cache = Some((handle, r, available(handle, r).unwrap_or_default()));
                checked = Instant::now();
            }
            if cache.is_some_and(|(_, _, free)| free >= px(size.0) + 2 * gap)
                && bottom - top >= px(34.)
            {
                y = top + (bottom - top - px(34.)) / 2;
            }
        }
        if let Some(d) = drag.as_mut() {
            let dx = cursor.x - d.start.x;
            let dy = cursor.y - d.start.y;
            let keep = cfg.taskbar_docked && dx.abs().max(dy.abs()) < 4 * gap;
            let preview = cfg.taskbar_snap_enabled && if cfg.taskbar_docked { keep } else { near };
            if d.preview != preview {
                d.preview = preview;
                let _ = app.emit("dock-preview", preview);
            }
            let r = d.original;
            if preview {
                place(h, x, y, px(162.), px(34.), true)
            } else {
                place(
                    h,
                    r.left + dx,
                    r.top + dy,
                    r.right - r.left,
                    r.bottom - r.top,
                    false,
                )
            }
            if unsafe { GetAsyncKeyState(VK_LBUTTON.0.into()) } >= 0 {
                let result = edit_ui(|c| {
                    c.taskbar_docked = preview && c.taskbar_snap_enabled;
                    if c.taskbar_docked {
                        c.taskbar_monitor = m.name().cloned();
                    } else if !cfg.taskbar_docked {
                        c.window_x = r.left + dx;
                        c.window_y = r.top + dy;
                    }
                });
                drag = None;
                if result.is_err() || !preview && cfg.taskbar_docked {
                    let _ =
                        win.set_position(tauri::PhysicalPosition::new(cfg.window_x, cfg.window_y));
                }
                if !load_app_config().taskbar_docked {
                    let _ = win.set_always_on_top(
                        cfg.always_on_top
                            && app.state::<Arc<StateAggregator>>().has_active_lights(),
                    );
                }
                let _ = app.emit("dock-end", get_ui_config());
                let _ = app.emit("config-changed", get_ui_config());
            }
        } else {
            place(h, x, y + px(34.) - px(size.1), px(size.0), px(size.1), true);
        }
    }
}
