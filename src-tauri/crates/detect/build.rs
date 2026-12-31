use std::{env, process::Command};

/// ONNX Runtime for macOS needs a small library that comes with Apple's compiler, and that Rust leaves out.
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let folder = Command::new("clang")
        .arg("--print-runtime-dir")
        .output()
        .expect("clang comes with Xcode's command line tools");
    println!(
        "cargo:rustc-link-search=native={}",
        String::from_utf8_lossy(&folder.stdout).trim()
    );
    println!("cargo:rustc-link-lib=static=clang_rt.osx");
}
