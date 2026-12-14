use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
};

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, Wry,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// Kích thước cửa sổ (đơn vị logic) khi mở tờ giấy và khi thu nhỏ thành tab.
const FULL_SIZE: (f64, f64) = (330.0, 420.0);
const PEEK_SIZE: (f64, f64) = (210.0, 64.0);
/// Khoảng cách từ mép phải màn hình.
const RIGHT_MARGIN: f64 = 6.0;

#[derive(Default)]
struct AppState {
    click_through: Mutex<bool>,
    collapsed: Mutex<bool>,
    tray_through: Mutex<Option<CheckMenuItem<Wry>>>,
    tray_autostart: Mutex<Option<CheckMenuItem<Wry>>>,
    /// Đang tự đổi kích thước/vị trí (thu nhỏ, mở lại): không coi là người dùng kéo.
    adjusting: AtomicBool,
    /// Đếm số lần di chuyển, để chỉ ghi vị trí khi người dùng đã thả tay.
    move_gen: AtomicU64,
}

fn data_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("note"))
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

/// Đọc dữ liệu ghi chú đã lưu (chuỗi JSON do giao diện tự định nghĩa).
#[tauri::command]
fn load_data(app: AppHandle) -> Option<String> {
    let dir = data_dir(&app);
    let valid = |name: &str| {
        fs::read_to_string(dir.join(name))
            .ok()
            .filter(|s| serde_json::from_str::<serde_json::Value>(s).is_ok())
    };
    // File chính hỏng (ví dụ mất điện khi đang ghi) thì dùng bản sao lưu.
    valid("notes.json").or_else(|| valid("notes.bak.json"))
}

/// Lưu dữ liệu: ghi ra file tạm rồi đổi tên, để không bao giờ mất dữ liệu nếu tắt máy giữa chừng.
#[tauri::command]
fn save_data(app: AppHandle, data: String) -> Result<(), String> {
    let dir = data_dir(&app);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join("notes.json");
    let tmp = dir.join("notes.json.tmp");
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    // Giữ lại bản trước đó để phòng khi file chính bị hỏng.
    if file.exists() {
        let _ = fs::copy(&file, dir.join("notes.bak.json"));
    }
    fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_click_through(app: AppHandle, on: bool) {
    apply_click_through(&app, on);
}

#[tauri::command]
fn get_click_through(app: AppHandle) -> bool {
    *app.state::<AppState>().click_through.lock().unwrap()
}

/// Thu nhỏ thành tab hoặc mở lại tờ giấy, giữ nguyên góc phải dưới của cửa sổ.
#[tauri::command]
fn set_collapsed(app: AppHandle, collapsed: bool) {
    *app.state::<AppState>().collapsed.lock().unwrap() = collapsed;
    if let Some(w) = main_window(&app) {
        let size = if collapsed { PEEK_SIZE } else { FULL_SIZE };
        with_adjusting(&w, || resize_keep_bottom_right(&w, size));
        save_anchor(&w);
    }
}

#[tauri::command]
fn hide_window(app: AppHandle) {
    if let Some(w) = main_window(&app) {
        let _ = w.hide();
    }
}

fn apply_click_through(app: &AppHandle, on: bool) {
    let state = app.state::<AppState>();
    *state.click_through.lock().unwrap() = on;
    if let Some(w) = main_window(app) {
        let _ = w.set_ignore_cursor_events(on);
    }
    if let Some(item) = state.tray_through.lock().unwrap().as_ref() {
        let _ = item.set_checked(on);
    }
    let _ = app.emit("click-through", on);
}

fn toggle_click_through(app: &AppHandle) {
    let on = *app.state::<AppState>().click_through.lock().unwrap();
    apply_click_through(app, !on);
}

fn resize_keep_bottom_right(w: &WebviewWindow, size: (f64, f64)) {
    let scale = w.scale_factor().unwrap_or(1.0);
    let (Ok(pos), Ok(old)) = (w.outer_position(), w.outer_size()) else {
        return;
    };
    let new = PhysicalSize::new((size.0 * scale).round() as u32, (size.1 * scale).round() as u32);
    let bottom = pos.y + old.height as i32;
    let right = pos.x + old.width as i32;
    // Cửa sổ để "resizable" nhưng khoá cứng bằng min = max, vì một số hệ thống bỏ qua
    // set_size khi cửa sổ khoá kích thước. Người dùng vẫn không kéo giãn được.
    let _ = w.set_min_size(None::<PhysicalSize<u32>>);
    let _ = w.set_max_size(None::<PhysicalSize<u32>>);
    let _ = w.set_size(new);
    let _ = w.set_min_size(Some(new));
    let _ = w.set_max_size(Some(new));
    let (x, y) = clamp_to_screen(w, right - new.width as i32, bottom - new.height as i32, new);
    let _ = w.set_position(PhysicalPosition::new(x, y));
}

/// Giữ cửa sổ nằm trọn trong vùng làm việc của màn hình đang chứa nó.
fn clamp_to_screen(w: &WebviewWindow, x: i32, y: i32, size: PhysicalSize<u32>) -> (i32, i32) {
    let Some(area) = work_area_at(w, x + size.width as i32 / 2, y + size.height as i32 / 2) else {
        return (x, y);
    };
    let (ax, ay) = (area.position.x, area.position.y);
    let (aw, ah) = (area.size.width as i32, area.size.height as i32);
    let cx = x.min(ax + aw - size.width as i32).max(ax);
    let cy = y.min(ay + ah - size.height as i32).max(ay);
    (cx, cy)
}

/// Vùng làm việc của màn hình chứa điểm (x, y); không có thì màn hình gần nhất / màn hình chính.
fn work_area_at(w: &WebviewWindow, x: i32, y: i32) -> Option<tauri::PhysicalRect<i32, u32>> {
    let monitors = w.available_monitors().ok()?;
    let inside = monitors.iter().find(|m| {
        let a = m.work_area();
        x >= a.position.x
            && y >= a.position.y
            && x < a.position.x + a.size.width as i32
            && y < a.position.y + a.size.height as i32
    });
    let m = match inside {
        Some(m) => m.clone(),
        None => w.primary_monitor().ok().flatten().or_else(|| monitors.first().cloned())?,
    };
    Some(*m.work_area())
}

fn with_adjusting(w: &WebviewWindow, f: impl FnOnce()) {
    let state = w.app_handle().state::<AppState>();
    state.adjusting.store(true, Ordering::SeqCst);
    f();
    // Sự kiện "Moved" có thể đến trễ một chút sau khi đặt vị trí.
    let app = w.app_handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        app.state::<AppState>().adjusting.store(false, Ordering::SeqCst);
    });
}

/// Lưu góc phải dưới của cửa sổ (toạ độ màn hình) để lần sau mở đúng chỗ cũ.
fn save_anchor(w: &WebviewWindow) {
    let (Ok(pos), Ok(size)) = (w.outer_position(), w.outer_size()) else { return };
    if size.width == 0 || size.height == 0 {
        return;
    }
    let anchor = serde_json::json!({
        "right": pos.x + size.width as i32,
        "bottom": pos.y + size.height as i32,
        "collapsed": *w.app_handle().state::<AppState>().collapsed.lock().unwrap(),
    });
    let dir = data_dir(w.app_handle());
    let _ = fs::create_dir_all(&dir);
    let _ = fs::write(dir.join("position.json"), anchor.to_string());
}

/// Đặt cửa sổ về vị trí đã lưu. Trả về false nếu chưa lưu hoặc vị trí cũ không còn trên màn hình nào.
fn restore_anchor(w: &WebviewWindow) -> bool {
    let Ok(text) = fs::read_to_string(data_dir(w.app_handle()).join("position.json")) else { return false };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return false };
    let (Some(right), Some(bottom)) = (v["right"].as_i64(), v["bottom"].as_i64()) else { return false };
    let (right, bottom) = (right as i32, bottom as i32);
    // Góc phải dưới (lùi vào một chút) phải nằm trên một màn hình đang cắm.
    let Ok(monitors) = w.available_monitors() else { return false };
    let on_screen = monitors.iter().any(|m| {
        let a = m.work_area();
        let (px, py) = (right - 20, bottom - 20);
        px >= a.position.x
            && py >= a.position.y
            && px < a.position.x + a.size.width as i32
            && py < a.position.y + a.size.height as i32
    });
    if !on_screen {
        return false;
    }
    let scale = w.scale_factor().unwrap_or(1.0);
    // Đặt theo đúng kích thước lúc tắt (tab hay tờ giấy), để góc phải dưới khớp chỗ cũ.
    let collapsed = v["collapsed"].as_bool().unwrap_or(false);
    let logical = if collapsed { PEEK_SIZE } else { FULL_SIZE };
    let size = PhysicalSize::new((logical.0 * scale).round() as u32, (logical.1 * scale).round() as u32);
    if collapsed {
        *w.app_handle().state::<AppState>().collapsed.lock().unwrap() = true;
        let _ = w.set_min_size(None::<PhysicalSize<u32>>);
        let _ = w.set_max_size(None::<PhysicalSize<u32>>);
        let _ = w.set_size(size);
        let _ = w.set_min_size(Some(size));
        let _ = w.set_max_size(Some(size));
    }
    let (x, y) = clamp_to_screen(w, right - size.width as i32, bottom - size.height as i32, size);
    let _ = w.set_position(PhysicalPosition::new(x, y));
    true
}

/// Đặt cửa sổ vào góc phải dưới của vùng làm việc (phía trên thanh taskbar).
fn place_bottom_right(w: &WebviewWindow) {
    let monitor = w
        .primary_monitor()
        .ok()
        .flatten()
        .or_else(|| w.current_monitor().ok().flatten());
    let Some(m) = monitor else { return };
    let scale = m.scale_factor();
    let area = m.work_area();
    // Không dựa vào outer_size(): trước khi cửa sổ hiện lần đầu, một số hệ thống trả về 0.
    let collapsed = *w.app_handle().state::<AppState>().collapsed.lock().unwrap();
    let logical = if collapsed { PEEK_SIZE } else { FULL_SIZE };
    let width = (logical.0 * scale).round() as i32;
    let height = (logical.1 * scale).round() as i32;
    let x = area.position.x + area.size.width as i32 - width - (RIGHT_MARGIN * scale) as i32;
    let y = area.position.y + area.size.height as i32 - height;
    let _ = w.set_position(PhysicalPosition::new(x, y));
}

fn show_window(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.show();
        let _ = w.set_always_on_top(true);
        let _ = w.set_focus();
    }
}

fn toggle_window(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        } else {
            show_window(app);
        }
    }
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let autostart_on = app.autolaunch().is_enabled().unwrap_or(false);
    let show = MenuItem::with_id(app, "toggle", "Hiện / ẩn tờ giấy", true, Some("Ctrl+Alt+N"))?;
    let through = CheckMenuItem::with_id(app, "through", "Thao tác xuyên qua", true, false, Some("Ctrl+Alt+X"))?;
    let corner = MenuItem::with_id(app, "corner", "Về góc phải dưới", true, None::<&str>)?;
    let autostart = CheckMenuItem::with_id(app, "autostart", "Khởi động cùng Windows", true, autostart_on, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Thoát Note", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &through, &corner, &sep1, &autostart, &sep2, &quit])?;

    let state = app.state::<AppState>();
    *state.tray_through.lock().unwrap() = Some(through);
    *state.tray_autostart.lock().unwrap() = Some(autostart);

    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("Note – giấy nháp")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle" => toggle_window(app),
            "through" => toggle_click_through(app),
            "corner" => {
                if let Some(w) = main_window(app) {
                    with_adjusting(&w, || place_bottom_right(&w));
                    save_anchor(&w);
                }
                show_window(app);
            }
            "autostart" => {
                let launcher = app.autolaunch();
                let on = launcher.is_enabled().unwrap_or(false);
                let _ = if on { launcher.disable() } else { launcher.enable() };
                let now = launcher.is_enabled().unwrap_or(!on);
                if let Some(item) = app.state::<AppState>().tray_autostart.lock().unwrap().as_ref() {
                    let _ = item.set_checked(now);
                }
            }
            "quit" => {
                // Cho giao diện kịp lưu nốt những gì vừa gõ rồi mới thoát.
                let _ = app.emit("before-quit", ());
                let app = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(400));
                    app.exit(0);
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let toggle_through = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyX);
    let toggle_note = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyN);

    tauri::Builder::default()
        // Mở app lần thứ hai thì chỉ hiện lại tờ giấy đang chạy.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &toggle_through {
                        toggle_click_through(app);
                    } else if shortcut == &toggle_note {
                        let visible = main_window(app)
                            .map(|w| w.is_visible().unwrap_or(false))
                            .unwrap_or(false);
                        if visible {
                            let _ = app.emit("toggle-collapse", ());
                        } else {
                            show_window(app);
                        }
                    }
                })
                .build(),
        )
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            load_data,
            save_data,
            set_click_through,
            get_click_through,
            set_collapsed,
            hide_window
        ])
        .setup(move |app| {
            let handle = app.handle().clone();

            // Lần chạy đầu tiên: tự bật khởi động cùng Windows.
            let marker = data_dir(&handle).join(".first-run-done");
            if !marker.exists() {
                let _ = app.autolaunch().enable();
                let _ = fs::create_dir_all(data_dir(&handle));
                let _ = fs::write(&marker, "1");
            }

            for sc in [toggle_through, toggle_note] {
                if let Err(e) = app.global_shortcut().register(sc) {
                    eprintln!("Không đăng ký được phím tắt: {e}");
                }
            }

            setup_tray(&handle)?;

            if let Some(w) = main_window(&handle) {
                let scale = w.scale_factor().unwrap_or(1.0);
                let full = PhysicalSize::new((FULL_SIZE.0 * scale).round() as u32, (FULL_SIZE.1 * scale).round() as u32);
                let _ = w.set_min_size(Some(full));
                let _ = w.set_max_size(Some(full));
                with_adjusting(&w, || {
                    if !restore_anchor(&w) {
                        place_bottom_right(&w);
                    }
                });
                let _ = w.show();
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Alt+F4 chỉ ẩn tờ giấy, không thoát app. Thoát bằng icon ở khay hệ thống.
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = window.hide();
                }
                // Người dùng kéo tờ giấy đi chỗ khác: nhớ vị trí, ghi file khi đã thả tay.
                tauri::WindowEvent::Moved(_) => {
                    let app = window.app_handle().clone();
                    let state = app.state::<AppState>();
                    if state.adjusting.load(Ordering::SeqCst) {
                        return;
                    }
                    let gen = state.move_gen.fetch_add(1, Ordering::SeqCst) + 1;
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(500));
                        if app.state::<AppState>().move_gen.load(Ordering::SeqCst) == gen {
                            if let Some(w) = main_window(&app) {
                                save_anchor(&w);
                            }
                        }
                    });
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!())
        .expect("không khởi động được Note");
}
