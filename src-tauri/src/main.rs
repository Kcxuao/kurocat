#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    if std::env::args().nth(1).as_deref() == Some("--codex-hook") {
        kuro_cat_pet_lib::codex_work::codex_hook();
        return;
    }
    if std::env::args().any(|a| a == "--mcp") {
        kuro_cat_pet_lib::run_mcp_stdio();
        return;
    }
    kuro_cat_pet_lib::run();
}
