#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(res) = prismline_lib::service_host::try_handle_service_cli(&args) {
        if let Err(err) = res {
            eprintln!("[PrismlineService] {}", err);
            std::process::exit(1);
        }
        return;
    }
    prismline_lib::run()
}
