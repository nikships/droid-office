//! Local protocol probe for tests/dashboard-server.test.ts. Never bundled.
#[path = "../src/quick_send/delivery.rs"]
mod delivery;

fn main() {
    let mut args = std::env::args().skip(1);
    let port: u16 = args.next().unwrap().parse().unwrap();
    assert!(!matches!(port, 0 | 4600));
    let prompt = args.next().unwrap();
    let images = args
        .map(|p| delivery::Image::from(std::fs::read(p).unwrap()))
        .collect::<Vec<_>>();
    if let Err(error) = delivery::send(port, &prompt, &images) {
        println!("{error}");
    }
}
