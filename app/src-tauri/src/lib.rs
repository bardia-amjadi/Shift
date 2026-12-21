use serde::Serialize;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{Manager, RunEvent};

const CORE_URL: &str = "http://127.0.0.1:47821";

/// State for the Core Engine this app launched (if any) plus the per-launch session token it requires.
struct CoreState {
    child: Mutex<Option<Child>>,
    token: Option<String>,
}

#[derive(Serialize)]
struct CoreConnection {
    url: String,
    token: Option<String>,
}

/// Lets the UI discover how to reach the engine. The token never leaves this process except to the UI window.
#[tauri::command]
fn core_connection(state: tauri::State<CoreState>) -> CoreConnection {
    CoreConnection { url: CORE_URL.to_string(), token: state.token.clone() }
}

/// True when the installer started Shift with `--setup`, so the window opens on the setup wizard.
#[tauri::command]
fn setup_mode() -> bool {
    std::env::args().any(|a| a == "--setup")
}

fn generate_token() -> String {
    let mut buf = [0u8; 32];
    getrandom::getrandom(&mut buf).expect("operating system random source unavailable");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn external_core() -> bool {
    std::env::var_os("SHIFT_CORE_EXTERNAL").is_some()
}

/// Start the bundled Core Engine sidecar. Tauri places `externalBin` binaries next to the app executable
/// (without the target-triple suffix). Set SHIFT_CORE_EXTERNAL=1 to skip this and run the engine yourself,
/// e.g. `dotnet run --project core/src/Shift.Core.Host` during development (optionally with the same
/// SHIFT_CORE_TOKEN in both environments to exercise authentication).
fn spawn_core(token: &str) -> Option<Child> {
    let exe = std::env::current_exe().ok()?;
    let name = if cfg!(windows) { "shift-core.exe" } else { "shift-core" };
    let path = exe.parent()?.join(name);
    if !path.exists() {
        eprintln!("shift: bundled engine not found at {}", path.display());
        return None;
    }

    let mut cmd = Command::new(&path);
    cmd.stdin(Stdio::null()).env("SHIFT_CORE_TOKEN", token);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    match cmd.spawn() {
        Ok(child) => Some(child),
        Err(err) => {
            eprintln!("shift: failed to start engine: {err}");
            None
        }
    }
}

pub fn run() {
    let token = if external_core() {
        std::env::var("SHIFT_CORE_TOKEN").ok().filter(|t| !t.is_empty())
    } else {
        Some(generate_token())
    };

    let app = tauri::Builder::default()
        .manage(CoreState { child: Mutex::new(None), token: token.clone() })
        .invoke_handler(tauri::generate_handler![core_connection, setup_mode])
        .setup(move |app| {
            if !external_core() {
                if let Some(t) = &token {
                    *app.state::<CoreState>().child.lock().unwrap() = spawn_core(t);
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Shift");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            let child = handle.state::<CoreState>().child.lock().unwrap().take();
            if let Some(mut child) = child {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    });
}
