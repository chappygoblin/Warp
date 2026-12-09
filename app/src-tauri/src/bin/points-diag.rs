fn main() {
    if let Err(e) = warp_lib::diag::points_probe() {
        eprintln!("points-diag: {e:#}");
        std::process::exit(1);
    }
}
