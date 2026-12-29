#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
fn main() -> std::io::Result<()> {
    linux::run()
}
#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("Run this collector inside WSL.")
}
