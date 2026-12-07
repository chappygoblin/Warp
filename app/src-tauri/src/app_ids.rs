pub const TWITCH_CLIENT_ID: &str = "uzzifvk1k0c2uomilkn6wwd0g3bvs8";

pub fn twitch_client_id(override_id: &str) -> String {
    let id = override_id.trim();
    if id.is_empty() { TWITCH_CLIENT_ID.to_string() } else { id.to_string() }
}
