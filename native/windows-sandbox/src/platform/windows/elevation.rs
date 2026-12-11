use super::handle::OwnedHandle;
use super::wide::{quote_windows_argument, to_wide};
use crate::protocol::{SandboxError, SandboxErrorCode};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use windows_sys::Win32::Foundation::{
    GetLastError, ERROR_CANCELLED, INVALID_HANDLE_VALUE, WAIT_FAILED,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_FLAG_FIRST_PIPE_INSTANCE, PIPE_ACCESS_INBOUND, SECURITY_ANONYMOUS, SECURITY_SQOS_PRESENT,
};
use windows_sys::Win32::System::Pipes::{
    CreateNamedPipeW, SetNamedPipeHandleState, PIPE_NOWAIT, PIPE_REJECT_REMOTE_CLIENTS,
};
use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE};
use windows_sys::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

const MAX_ERROR_BYTES: usize = 16 * 1024;

pub fn run_elevated(command: &str, arguments: &[&str]) -> Result<(), SandboxError> {
    let executable = std::env::current_exe().map_err(|error| {
        SandboxError::with_source(
            SandboxErrorCode::Internal,
            "cannot resolve sandbox sidecar executable",
            error,
        )
    })?;
    let mut parameters = vec![quote_windows_argument(command)];
    parameters.extend(
        arguments
            .iter()
            .map(|argument| quote_windows_argument(argument)),
    );
    let error_pipe = create_error_pipe();
    if let Some((id, _)) = &error_pipe {
        parameters.push("--error-pipe-id".to_string());
        parameters.push(id.to_string());
    }
    let parameters = parameters.join(" ");
    let verb_wide = to_wide("runas");
    let executable_wide = to_wide(executable.as_os_str());
    let parameters_wide = to_wide(parameters);
    let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask = SEE_MASK_NOCLOSEPROCESS;
    info.lpVerb = verb_wide.as_ptr();
    info.lpFile = executable_wide.as_ptr();
    info.lpParameters = parameters_wide.as_ptr();
    info.nShow = SW_HIDE;
    let launched = unsafe { ShellExecuteExW(&mut info) };
    if launched == 0 {
        let error = unsafe { GetLastError() };
        return Err(SandboxError::new(
            if error == ERROR_CANCELLED {
                SandboxErrorCode::ElevationCancelled
            } else {
                SandboxErrorCode::SetupFailed
            },
            format!("elevated sandbox command was not started: {error}"),
        ));
    }
    let process = OwnedHandle::new(info.hProcess).map_err(|error| {
        SandboxError::with_source(
            SandboxErrorCode::SetupFailed,
            "ShellExecuteExW returned no process handle",
            error,
        )
    })?;
    if unsafe { WaitForSingleObject(process.raw(), INFINITE) } == WAIT_FAILED {
        return Err(SandboxError::with_source(
            SandboxErrorCode::SetupFailed,
            "WaitForSingleObject failed for elevated sandbox command",
            std::io::Error::last_os_error(),
        ));
    }
    let mut exit_code = 0_u32;
    if unsafe { GetExitCodeProcess(process.raw(), &mut exit_code) } == 0 {
        return Err(SandboxError::with_source(
            SandboxErrorCode::SetupFailed,
            "GetExitCodeProcess failed for elevated sandbox command",
            std::io::Error::last_os_error(),
        ));
    }
    if exit_code != 0 {
        let message = error_pipe.and_then(|(_, mut reader)| {
            let mut bytes = [0; MAX_ERROR_BYTES];
            let count = reader.read(&mut bytes).ok()?;
            (count > 0).then(|| String::from_utf8_lossy(&bytes[..count]).into_owned())
        });
        return Err(SandboxError::new(
            SandboxErrorCode::SetupFailed,
            message.unwrap_or_else(|| {
                format!("elevated sandbox command {command} exited with code {exit_code}")
            }),
        ));
    }
    Ok(())
}

fn pipe_name(id: u128) -> String {
    format!(r"\\.\pipe\setsuna-sandbox-setup-{id:032x}")
}

// ShellExecuteEx(runas) does not return the child's stdout. Only diagnostics
// travel over this pipe; the process exit code decides whether setup succeeded.
fn create_error_pipe() -> Option<(u128, File)> {
    let id = rand::random();
    let handle = unsafe {
        CreateNamedPipeW(
            to_wide(pipe_name(id)).as_ptr(),
            PIPE_ACCESS_INBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_NOWAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            0,
            MAX_ERROR_BYTES as u32,
            0,
            std::ptr::null(),
        )
    };
    (handle != INVALID_HANDLE_VALUE).then(|| (id, unsafe { File::from_raw_handle(handle as _) }))
}

pub fn report_elevated_error(id: u128, error: &SandboxError) {
    // The unelevated caller supplies only a nonce. Use a local pipe and
    // anonymous impersonation level so its server cannot act as administrator.
    let Ok(mut writer) = OpenOptions::new()
        .write(true)
        .share_mode(0)
        .security_qos_flags(SECURITY_SQOS_PRESENT | SECURITY_ANONYMOUS)
        .open(pipe_name(id))
    else {
        return;
    };
    // A closed or stalled caller must never block the elevated process.
    let nonblocking = unsafe {
        SetNamedPipeHandleState(
            writer.as_raw_handle() as _,
            &PIPE_NOWAIT,
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if nonblocking != 0 {
        let message = error.detailed_message();
        let _ = writer.write(&message.as_bytes()[..message.len().min(MAX_ERROR_BYTES)]);
    }
}
