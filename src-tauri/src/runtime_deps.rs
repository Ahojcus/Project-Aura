//! Startup check for what Aura needs from Windows at run time.
//!
//! - Windows 10 version 1809 (build 17763) or newer
//! - Microsoft Edge WebView2 Runtime (every Tauri window is rendered in it)
//!
//! Only minimum versions are checked. A newer Windows build or a newer WebView2
//! version is accepted, so an update never blocks the app.
//! If WebView2 is missing, the user gets a warning and can install it from here.

use std::os::windows::process::CommandExt;
use std::process::Command;
use std::time::Duration;

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Registry::{
    RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
};
use windows::Win32::UI::WindowsAndMessaging::{
    MessageBoxW, IDYES, MB_ICONWARNING, MB_OK, MB_SETFOREGROUND, MB_YESNO, MESSAGEBOX_RESULT,
    MESSAGEBOX_STYLE,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Windows 10 version 1809. Older builds do not support the WebView2 runtime.
const MIN_WINDOWS_BUILD: u32 = 17763;

/// Run the startup check. Returns only when the app can start.
pub fn ensure() {
    check_windows_version();
    if webview2_version().is_some() {
        return;
    }

    let answer = message_box(
        w!("Aura needs the Microsoft Edge WebView2 Runtime. It is not installed.\n\nInstall it now? (about 2 MB, needs internet)"),
        MB_YESNO | MB_ICONWARNING | MB_SETFOREGROUND,
    );
    if answer != IDYES {
        std::process::exit(1);
    }
    if install_webview2() {
        return;
    }
    message_box(
        w!("The WebView2 install did not finish.\n\nInstall the Microsoft Edge WebView2 Runtime from https://developer.microsoft.com/microsoft-edge/webview2/ and start Aura again."),
        MB_OK | MB_ICONWARNING | MB_SETFOREGROUND,
    );
    std::process::exit(1);
}

/// Warn on Windows versions older than Windows 10 1809. The app still starts.
fn check_windows_version() {
    let build = reg_string(
        HKEY_LOCAL_MACHINE,
        w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"),
        w!("CurrentBuildNumber"),
    )
    .and_then(|text| text.trim().parse::<u32>().ok());
    if let Some(build) = build {
        if build < MIN_WINDOWS_BUILD {
            message_box(
                w!("Aura needs Windows 10 version 1809 (build 17763) or newer.\n\nSome features may not work on this Windows version."),
                MB_OK | MB_ICONWARNING | MB_SETFOREGROUND,
            );
        }
    }
}

/// Return the installed WebView2 Runtime version, or None when it is missing.
fn webview2_version() -> Option<String> {
    let keys = [
        (
            HKEY_LOCAL_MACHINE,
            w!("SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"),
        ),
        (
            HKEY_LOCAL_MACHINE,
            w!("SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"),
        ),
        (
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"),
        ),
    ];
    for (hive, subkey) in keys {
        if let Some(version) = reg_string(hive, subkey, w!("pv")) {
            let version = version.trim();
            // "0.0.0.0" is what EdgeUpdate writes when no runtime is installed.
            if !version.is_empty() && version != "0.0.0.0" {
                return Some(version.to_string());
            }
        }
    }
    None
}

/// Download the official Evergreen Bootstrapper and run it in silent mode.
fn install_webview2() -> bool {
    let setup = std::env::temp_dir().join("MicrosoftEdgeWebview2Setup.exe");
    let _ = std::fs::remove_file(&setup);
    let escaped = setup.display().to_string().replace('\'', "''");
    let script = format!(
        "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile '{escaped}'"
    );
    let downloaded = Command::new("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    if !downloaded || !setup.exists() {
        return false;
    }

    let installed = Command::new(&setup)
        .args(["/silent", "/install"])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map(|status| status.success())
        .unwrap_or(false);
    let _ = std::fs::remove_file(&setup);
    if !installed {
        return false;
    }

    // The registry can take a moment to show the new install.
    for _ in 0..10 {
        if webview2_version().is_some() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(1000));
    }
    false
}

fn reg_string(hive: HKEY, subkey: PCWSTR, value: PCWSTR) -> Option<String> {
    let mut buf = [0u16; 256];
    let mut size = (buf.len() * std::mem::size_of::<u16>()) as u32;
    let status = unsafe {
        RegGetValueW(
            hive,
            subkey,
            value,
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    if status.0 != 0 {
        return None;
    }
    let len = ((size as usize) / 2).min(buf.len());
    let end = buf[..len].iter().position(|&c| c == 0).unwrap_or(len);
    Some(String::from_utf16_lossy(&buf[..end]))
}

fn message_box(text: PCWSTR, style: MESSAGEBOX_STYLE) -> MESSAGEBOX_RESULT {
    unsafe { MessageBoxW(HWND::default(), text, w!("Aura"), style) }
}
