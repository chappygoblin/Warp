//! Token storage in the OS credential store (Windows Credential Manager).
//! Entries appear as "MultiStream / <key>" in Credential Manager.

const SERVICE: &str = "MultiStream";

pub fn load(key: &str) -> Option<String> {
    let entry = keyring::Entry::new(SERVICE, key).ok()?;
    match entry.get_password() {
        Ok(v) => Some(v),
        Err(keyring::Error::NoEntry) => None,
        Err(e) => {
            tracing::warn!("credential read failed for {key}: {e}");
            None
        }
    }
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
