//! What the helper asks of Linux: who is on the other end of its socket, and
//! the mouse buttons. There is no signature to check here and no switch in the
//! system's settings: any program of this user can already send input to an X
//! display. What the helper keeps is the approval for each app.

#![cfg(target_os = "linux")]

use std::os::raw::c_int;

use x11rb::connection::Connection;
use x11rb::protocol::xproto::{ConnectionExt as _, KeyButMask, BUTTON_RELEASE_EVENT};
use x11rb::protocol::xtest::ConnectionExt as _;

use crate::stop::{Button, Mouse};

/// The peer's pid on a connected Unix socket, when it is this user's.
pub fn peer_pid(fd: c_int) -> Option<i32> {
    let mut peer = libc::ucred {
        pid: 0,
        uid: 0,
        gid: 0,
    };
    let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    // SAFETY: `peer` and `len` are ours and as large as the call is told.
    let ok = unsafe {
        libc::getsockopt(
            fd,
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&mut peer as *mut libc::ucred).cast(),
            &mut len,
        ) == 0
    };
    (ok && peer.pid > 0 && peer.uid == unsafe { libc::getuid() }).then_some(peer.pid)
}

/// Whether a process is still there.
pub fn process_alive(pid: i32) -> bool {
    // SAFETY: signal 0 only looks.
    unsafe { libc::kill(pid, 0) == 0 }
}

pub struct SystemMouse;

/// The button's number in X, and its bit in the pointer's state.
fn x_button(button: Button) -> (u8, KeyButMask) {
    match button {
        Button::Left => (1, KeyButMask::BUTTON1),
        Button::Right => (3, KeyButMask::BUTTON3),
        Button::Other => (2, KeyButMask::BUTTON2),
    }
}

impl Mouse for SystemMouse {
    fn held(&self, button: Button) -> Option<bool> {
        let (x, screen) = x11rb::connect(None).ok()?;
        let root = x.setup().roots.get(screen)?.root;
        let state = x.query_pointer(root).ok()?.reply().ok()?.mask;
        Some(state.contains(x_button(button).1))
    }

    fn release(&self, button: Button) -> bool {
        let send = || -> Option<()> {
            let (x, screen) = x11rb::connect(None).ok()?;
            let root = x.setup().roots.get(screen)?.root;
            let sent = x
                .xtest_fake_input(BUTTON_RELEASE_EVENT, x_button(button).0, 0, root, 0, 0, 0)
                .ok()?;
            sent.check().ok()
        };
        send().is_some()
    }
}
