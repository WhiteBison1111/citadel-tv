use std::mem::size_of;
use std::ptr::{null, null_mut};
use std::sync::Mutex;

use windows_sys::Win32::Foundation::{CloseHandle, HWND, POINT, RECT};
use windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute;
use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, GetClientRect, GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos,
    GWL_STYLE, SWP_NOACTIVATE, SWP_NOZORDER, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
    WS_VISIBLE,
};

const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;

static JOB_HANDLE: Mutex<isize> = Mutex::new(0);

pub fn enable_dark_titlebar(hwnd: isize) {
    let use_dark: i32 = 1;
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd as HWND,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &use_dark as *const i32 as *const _,
            size_of::<i32>() as u32,
        );
    }
}

pub fn create_mpv_child_hwnd(host_hwnd: isize) -> isize {
    unsafe {
        let style = GetWindowLongPtrW(host_hwnd as HWND, GWL_STYLE);
        let _ = SetWindowLongPtrW(
            host_hwnd as HWND,
            GWL_STYLE,
            style | (WS_CLIPCHILDREN as isize),
        );

        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        let _ = GetClientRect(host_hwnd as HWND, &mut rect);
        let width = (rect.right - rect.left).max(1);
        let height = (rect.bottom - rect.top).max(1);

        let class_name: Vec<u16> = "STATIC\0".encode_utf16().collect();
        const SS_BLACKRECT: u32 = 0x0000_0004;
        let child = CreateWindowExW(
            0,
            class_name.as_ptr(),
            null(),
            WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | SS_BLACKRECT,
            0,
            0,
            width,
            height,
            host_hwnd as HWND,
            null_mut(),
            null_mut(),
            null(),
        );
        if child.is_null() {
            host_hwnd
        } else {
            child as isize
        }
    }
}

pub fn sync_child_to_host(host_hwnd: isize, child_hwnd: isize) {
    if child_hwnd == 0 || child_hwnd == host_hwnd {
        return;
    }
    unsafe {
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetClientRect(host_hwnd as HWND, &mut rect) == 0 {
            return;
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if width <= 0 || height <= 0 {
            return;
        }
        let _ = SetWindowPos(
            child_hwnd as HWND,
            null_mut(),
            0,
            0,
            width,
            height,
            SWP_NOZORDER | SWP_NOACTIVATE,
        );
    }
}

pub fn sync_overlay_to_host(host_hwnd: isize, overlay_hwnd: isize) {
    unsafe {
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetClientRect(host_hwnd as HWND, &mut rect) == 0 {
            return;
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if width <= 0 || height <= 0 {
            return;
        }
        let mut top_left = POINT { x: 0, y: 0 };
        if ClientToScreen(host_hwnd as HWND, &mut top_left) == 0 {
            return;
        }
        let _ = SetWindowPos(
            overlay_hwnd as HWND,
            null_mut(),
            top_left.x,
            top_left.y,
            width,
            height,
            SWP_NOZORDER | SWP_NOACTIVATE,
        );
    }
}

/// Ensures child processes (mpv.exe, ffmpeg.exe) are automatically terminated
/// by Windows whenever Citadel TV exits or crashes.
pub fn attach_pid_to_kill_job(pid: u32) {
    let Ok(mut job_guard) = JOB_HANDLE.lock() else {
        return;
    };
    unsafe {
        if *job_guard == 0 {
            let job = CreateJobObjectW(null(), null());
            if !job.is_null() {
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const _,
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                *job_guard = job as isize;
            }
        }
        if *job_guard != 0 {
            let proc_handle = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
            if !proc_handle.is_null() {
                let _ = AssignProcessToJobObject(*job_guard as _, proc_handle);
                let _ = CloseHandle(proc_handle);
            }
        }
    }
}
