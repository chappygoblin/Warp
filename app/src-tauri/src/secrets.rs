//! Token storage in the OS credential store (Windows Credential Manager).
//! Entries appear as "Warp / <key>" in Credential Manager.

const SERVICE: &str = "Warp";
/// Name used before the rename. Read once, moved to `SERVICE`, then deleted.
const LEGACY_SERVICE: &str = "MultiStream";

fn read(service: &str, key: &str) -> Option<String> {
    let entry = keyring::Entry::new(service, key).ok()?;
    match entry.get_password() {
        Ok(v) => Some(v),
        Err(keyring::Error::NoEntry) => None,
        Err(e) => {
            tracing::warn!("credential read failed for {service}/{key}: {e}");
            None
        }
    }
}

pub fn load(key: &str) -> Option<String> {
    if let Some(v) = read(SERVICE, key) {
        return Some(v);
    }
    // Sign-ins saved by MultiStream: move them across so nobody has to log in again.
    let v = read(LEGACY_SERVICE, key)?;
    match store(key, &v) {
        Ok(()) => {
            if let Ok(old) = keyring::Entry::new(LEGACY_SERVICE, key) {
                let _ = old.delete_credential();
            }
            tracing::info!("moved credential {key} from {LEGACY_SERVICE} to {SERVICE}");
        }
        Err(e) => tracing::warn!("could not move credential {key}: {e}"),
    }
    Some(v)
}

pub fn store(key: &str, value: &str) -> anyhow::Result<()> {
    keyring::Entry::new(SERVICE, key)?.set_password(value)?;
    Ok(())
}

pub fn delete(key: &str) {
    if let Ok(entry) = keyring::Entry::new(SERVICE, key) {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => tracing::warn!("credential delete failed for {key}: {e}"),
        }
    }
}
